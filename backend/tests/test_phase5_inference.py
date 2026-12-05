"""Phase 5 tests: depth normalization math, shared LUTs, job lifecycle, cache, OOM consent, export, authz."""

from __future__ import annotations

import io
import time
from collections.abc import Generator
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session as OrmSession
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings, get_settings
from app.db.base import Base
from app.db.session import get_db
from app.inference.registry import suggest_reduced_retry
from app.jobs.manager import JobManager, get_job_manager, set_job_manager_for_testing
from app.main import create_app
from app.processing.image.luts import (
    DepthAdjustmentParams,
    apply_depth_adjustments_pre_lut,
    get_depth_lut_rgb,
    render_adjusted_grayscale_16bit,
)
from app.processing.image.pipeline import (
    compute_inference_cache_signature,
    raw_depth_to_base_proximity,
    sanitize_predicted_depth,
)
from tests.fakes import FakeModelManager

ORIGIN = {"Origin": "http://localhost:3000"}


# ---------------------------------------------------------------------------
# Pure unit tests
# ---------------------------------------------------------------------------


def test_sanitize_replaces_non_finite_values() -> None:
    raw = np.array([[1.0, np.nan], [np.inf, -np.inf]], dtype=np.float32)
    clean, min_z, max_z = sanitize_predicted_depth(raw)
    assert np.all(np.isfinite(clean))
    assert np.all(clean > 0)
    assert min_z == pytest.approx(1.0)
    assert max_z >= min_z


def test_near_white_far_black_convention_and_original_dimensions() -> None:
    # Positive distance Z: smaller = nearer. Left column nearest, right column farthest.
    z = np.tile(np.linspace(1.0, 10.0, 28, dtype=np.float32), (14, 1))
    prox = raw_depth_to_base_proximity(z, target_width=300, target_height=150)
    assert prox.shape == (150, 300)
    assert prox[:, 0].mean() > 0.95  # near -> white
    assert prox[:, -1].mean() < 0.05  # far -> black


def test_sky_mask_is_pushed_to_far_black() -> None:
    z = np.full((14, 14), 2.0, dtype=np.float32)
    z[:, 7:] = 4.0
    sky = np.zeros_like(z, dtype=bool)
    sky[:3, :] = True
    z[:3, :] = 0.5  # sky with a bogus "near" value must still render farthest
    prox = raw_depth_to_base_proximity(z, sky_mask=sky, target_width=14, target_height=14)
    assert prox[:3, :].max() <= prox[3:, :].min() + 1e-6


def test_luts_and_adjustment_order() -> None:
    gray = get_depth_lut_rgb("grayscale")
    assert gray.shape == (256, 3)
    assert tuple(gray[0]) == (0, 0, 0) and tuple(gray[255]) == (255, 255, 255)
    inverted = get_depth_lut_rgb("grayscale", invert=True)
    assert tuple(inverted[0]) == (255, 255, 255)
    inferno = get_depth_lut_rgb("inferno")
    assert tuple(inferno[0]) == (0, 0, 4) and tuple(inferno[255]) == (252, 255, 164)

    ramp = np.tile(np.linspace(0, 1, 64, dtype=np.float32), (8, 1))
    identity = apply_depth_adjustments_pre_lut(
        ramp, DepthAdjustmentParams(percentile_norm=False)
    )
    assert np.allclose(identity, ramp, atol=1e-6)

    clipped = apply_depth_adjustments_pre_lut(
        ramp, DepthAdjustmentParams(percentile_norm=False, near_clip=0.25, far_clip=0.75)
    )
    assert clipped[:, 0].max() == 0.0 and clipped[:, -1].min() == 1.0

    u16 = render_adjusted_grayscale_16bit(
        ramp, DepthAdjustmentParams(percentile_norm=False, invert=True)
    )
    assert u16.dtype == np.uint16
    assert u16[0, 0] == 65535 and u16[0, -1] == 0


def test_cache_signature_depends_on_inference_params_only() -> None:
    base = dict(file_sha256="abc", model_id="depth-anything/DA3-BASE", process_res=504, device_type="cuda")
    assert compute_inference_cache_signature(**base) == compute_inference_cache_signature(**base)
    assert compute_inference_cache_signature(**base) != compute_inference_cache_signature(
        **{**base, "process_res": 644}
    )
    assert compute_inference_cache_signature(**base) != compute_inference_cache_signature(
        **{**base, "model_id": "depth-anything/DA3-SMALL"}
    )


def test_retry_suggestions_never_auto_apply() -> None:
    lower = suggest_reduced_retry("depth-anything/DA3-BASE", 644, "cuda")
    assert lower["requires_user_consent"] is True
    assert lower["process_res"] == 504 and lower["model_id"] == "depth-anything/DA3-BASE"
    smaller = suggest_reduced_retry("depth-anything/DA3MONO-LARGE", 378, "cuda")
    assert smaller["model_id"] == "depth-anything/DA3-BASE"
    cpu = suggest_reduced_retry("depth-anything/DA3-BASE", 504, "cuda", reason="cuda_unavailable")
    assert cpu["device"] == "cpu" and cpu["requires_user_consent"] is True


# ---------------------------------------------------------------------------
# Integration: full image inference job lifecycle over HTTP
# ---------------------------------------------------------------------------


def _png_bytes(width: int, height: int) -> bytes:
    buf = io.BytesIO()
    arr = np.zeros((height, width, 3), dtype=np.uint8)
    arr[..., 0] = np.linspace(0, 255, width, dtype=np.uint8)[None, :]
    Image.fromarray(arr).save(buf, format="PNG")
    return buf.getvalue()


def _wait_for_terminal(client: TestClient, job_id: str, timeout: float = 15.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        res = client.get(f"/api/v1/jobs/{job_id}")
        assert res.status_code == 200
        data = res.json()
        if data["status"] in ("completed", "failed", "cancelled"):
            return data
        time.sleep(0.05)
    raise AssertionError(f"Job {job_id} did not finish in {timeout}s")


@pytest.fixture()
def phase5_env(tmp_path: Path) -> Generator[tuple[sessionmaker, Settings, JobManager, FakeModelManager], None, None]:
    db_path = tmp_path / "phase5.db"
    storage_root = tmp_path / "storage"
    engine = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": False},
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _pragmas(dbapi_connection, _record):  # type: ignore[no-untyped-def]
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON;")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    settings = Settings(
        database_url=f"sqlite:///{db_path.as_posix()}",
        storage_root=storage_root,
        uploads_dir=storage_root / "uploads",
        thumbnails_dir=storage_root / "thumbnails",
        depth_cache_dir=storage_root / "cache" / "depth",
        exports_dir=storage_root / "exports",
        models_cache_dir=storage_root / "models",
        temp_dir=storage_root / "temp",
    )
    fake = FakeModelManager(storage_root / "models")
    manager = JobManager(session_factory=factory, settings=settings, model_manager=fake)
    set_job_manager_for_testing(manager)
    yield factory, settings, manager, fake
    set_job_manager_for_testing(None)
    engine.dispose()


def _client(factory: sessionmaker, settings: Settings, manager: JobManager) -> TestClient:
    app = create_app()

    def _override_db() -> Generator[OrmSession, None, None]:
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_job_manager] = lambda: manager
    return TestClient(app)


def _register(client: TestClient, email: str) -> dict[str, str]:
    res = client.post(
        "/api/v1/auth/register",
        json={"email": email, "display_name": "Tester", "password": "Password123!"},
        headers=ORIGIN,
    )
    assert res.status_code == 201
    return {**ORIGIN, "X-CSRF-Token": res.json()["csrf_token"]}


def test_image_depth_job_cache_export_and_authz(phase5_env) -> None:  # type: ignore[no-untyped-def]
    factory, settings, manager, fake = phase5_env

    with _client(factory, settings, manager) as client_a, _client(factory, settings, manager) as client_b:
        hdrs_a = _register(client_a, "p5_a@zepthify.local")
        hdrs_b = _register(client_b, "p5_b@zepthify.local")

        proj = client_a.post(
            "/api/v1/projects", json={"name": "P5 Portrait", "media_type": "image"}, headers=hdrs_a
        )
        assert proj.status_code == 201
        project_id = proj.json()["id"]

        # New image projects default to DA3-BASE
        detail = client_a.get(f"/api/v1/projects/{project_id}").json()
        assert detail["editor_settings"]["selected_model_id"] == "depth-anything/DA3-BASE"

        # Starting a job without media fails cleanly
        no_media = client_a.post(
            f"/api/v1/projects/{project_id}/depth-jobs",
            json={"model_id": "depth-anything/DA3-BASE", "process_res": 504, "device": "cpu"},
            headers=hdrs_a,
        )
        assert no_media.status_code == 422

        up = client_a.post(
            f"/api/v1/projects/{project_id}/media",
            files={"file": ("portrait.png", _png_bytes(90, 160), "image/png")},
            headers=hdrs_a,
        )
        assert up.status_code == 201

        # Resolution must be a multiple of 14
        bad_res = client_a.post(
            f"/api/v1/projects/{project_id}/depth-jobs",
            json={"model_id": "depth-anything/DA3-BASE", "process_res": 500, "device": "cpu"},
            headers=hdrs_a,
        )
        assert bad_res.status_code == 422

        # Other users cannot start inference on this project
        forbidden = client_b.post(
            f"/api/v1/projects/{project_id}/depth-jobs",
            json={"model_id": "depth-anything/DA3-BASE", "process_res": 504, "device": "cpu"},
            headers=hdrs_b,
        )
        assert forbidden.status_code == 403

        # Run a real job through the worker
        started = client_a.post(
            f"/api/v1/projects/{project_id}/depth-jobs",
            json={"model_id": "depth-anything/DA3-BASE", "process_res": 504, "device": "cpu"},
            headers=hdrs_a,
        )
        assert started.status_code == 202
        job = started.json()
        assert job["progress_mode"] == "indeterminate"
        assert client_b.get(f"/api/v1/jobs/{job['id']}").status_code == 403

        done = _wait_for_terminal(client_a, job["id"])
        assert done["status"] == "completed", done
        assert done["cache_hit"] is False
        depth_id = done["result_depth_id"]
        assert depth_id
        assert fake.predict_calls == 1

        meta = client_a.get(f"/api/v1/depth-results/{depth_id}").json()
        assert meta["width"] == 90 and meta["height"] == 160
        assert meta["model_id"] == "depth-anything/DA3-BASE"
        assert client_b.get(f"/api/v1/depth-results/{depth_id}").status_code == 403

        # Raw prediction persisted untouched + previews at original dims
        raw_files = list((settings.depth_cache_dir / project_id).glob(f"{depth_id}_raw.npy"))
        assert len(raw_files) == 1
        assert np.load(raw_files[0]).dtype == np.float32
        for variant in ("base", "gray8", "norm16"):
            prev = client_a.get(f"/api/v1/depth-results/{depth_id}/preview?variant={variant}")
            assert prev.status_code == 200
            img = Image.open(io.BytesIO(prev.content))
            assert img.size == (90, 160)

        # Same inputs -> cache hit, no extra GPU call
        again = client_a.post(
            f"/api/v1/projects/{project_id}/depth-jobs",
            json={"model_id": "depth-anything/DA3-BASE", "process_res": 504, "device": "cpu"},
            headers=hdrs_a,
        )
        cached = _wait_for_terminal(client_a, again.json()["id"])
        assert cached["status"] == "completed" and cached["cache_hit"] is True
        assert cached["result_depth_id"] == depth_id
        assert fake.predict_calls == 1

        # Changing visual settings never triggers inference; exports render at original dims
        exp16 = client_a.post(
            f"/api/v1/projects/{project_id}/exports",
            json={
                "depth_result_id": depth_id,
                "export_format": "png_16bit",
                "layout": "depth_only",
                "adjustments": {"colormap": "grayscale", "gamma": 1.4, "invert": False},
            },
            headers=hdrs_a,
        )
        assert exp16.status_code == 201, exp16.text
        dl = client_a.get(f"/api/v1/exports/{exp16.json()['id']}/download")
        assert dl.status_code == 200
        img16 = Image.open(io.BytesIO(dl.content))
        assert img16.size == (90, 160)
        assert np.asarray(img16).dtype in (np.uint16, np.int32)
        # Near (left) must be brighter than far (right)
        arr16 = np.asarray(img16).astype(np.float64)
        assert arr16[:, :10].mean() > arr16[:, -10:].mean()

        sbs = client_a.post(
            f"/api/v1/projects/{project_id}/exports",
            json={"depth_result_id": depth_id, "export_format": "png_8bit", "layout": "side_by_side",
                  "adjustments": {"colormap": "turbo"}},
            headers=hdrs_a,
        )
        assert sbs.status_code == 201
        sbs_img = Image.open(io.BytesIO(client_a.get(f"/api/v1/exports/{sbs.json()['id']}/download").content))
        assert sbs_img.size == (180, 160)

        tiff = client_a.post(
            f"/api/v1/projects/{project_id}/exports",
            json={"depth_result_id": depth_id, "export_format": "tiff_16bit", "layout": "depth_only"},
            headers=hdrs_a,
        )
        assert tiff.status_code == 201
        assert tiff.json()["filename"].endswith(".tiff")

        assert client_b.get(f"/api/v1/exports/{exp16.json()['id']}/download").status_code == 403
        assert fake.predict_calls == 1

        # Simulated OOM -> failed job with consent-required retry suggestion
        oom = client_a.post(
            f"/api/v1/projects/{project_id}/depth-jobs",
            json={"model_id": "depth-anything/DA3-BASE", "process_res": 1008, "device": "cpu"},
            headers=hdrs_a,
        )
        failed = _wait_for_terminal(client_a, oom.json()["id"])
        assert failed["status"] == "failed"
        assert failed["error_code"] == "VRAM_EXHAUSTED"
        assert failed["suggested_retry"]["requires_user_consent"] is True
        assert failed["suggested_retry"]["process_res"] < 1008
        # Settings were NOT silently changed
        settings_after = client_a.get(f"/api/v1/projects/{project_id}").json()["editor_settings"]
        assert settings_after["process_res"] == 504


def test_running_job_can_be_cancelled(phase5_env) -> None:  # type: ignore[no-untyped-def]
    import threading

    factory, settings, manager, fake = phase5_env
    fake.block_event = threading.Event()

    with _client(factory, settings, manager) as client:
        hdrs = _register(client, "p5_cancel@zepthify.local")
        project_id = client.post(
            "/api/v1/projects", json={"name": "Cancel Me", "media_type": "image"}, headers=hdrs
        ).json()["id"]
        client.post(
            f"/api/v1/projects/{project_id}/media",
            files={"file": ("land.png", _png_bytes(160, 90), "image/png")},
            headers=hdrs,
        )
        job = client.post(
            f"/api/v1/projects/{project_id}/depth-jobs",
            json={"model_id": "depth-anything/DA3-SMALL", "process_res": 504, "device": "cpu"},
            headers=hdrs,
        ).json()

        assert fake.entered_inference.wait(timeout=10.0)
        assert client.get(f"/api/v1/jobs/{job['id']}").json()["stage"] == "running_inference"

        cancel = client.post(f"/api/v1/jobs/{job['id']}/cancel", headers=hdrs)
        assert cancel.status_code == 200
        fake.block_event.set()

        final = _wait_for_terminal(client, job["id"])
        assert final["status"] == "cancelled"
        detail = client.get(f"/api/v1/projects/{project_id}").json()
        assert detail["depth_results"] == []
        assert detail["status"] == "draft"


def test_orphaned_jobs_recovered_on_restart(phase5_env) -> None:  # type: ignore[no-untyped-def]
    from app.db.models import ProcessingJob, Project, User

    factory, _settings, manager, _fake = phase5_env
    with factory() as db:
        user = User(email="orphan@zepthify.local", display_name="O", password_hash="x")
        db.add(user)
        db.flush()
        proj = Project(owner_id=user.id, name="Orphan", media_type="image", status="processing")
        db.add(proj)
        db.flush()
        db.add(ProcessingJob(project_id=proj.id, owner_id=user.id, job_type="image_depth", status="running"))
        db.commit()
        pid = proj.id

    assert manager.recover_orphaned_jobs() == 1
    with factory() as db:
        job = db.query(ProcessingJob).filter_by(project_id=pid).one()
        assert job.status == "failed" and job.error_code == "WORKER_RESTARTED"
        assert db.get(Project, pid).status == "draft"
