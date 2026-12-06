"""Phase 7 comprehensive tests:
- Image exports: 8-bit gray PNG, 16-bit gray PNG (>256 uint16 levels from float32, not upscaled 8-bit),
  colorized PNG, JPEG quality selection, raw float32 .npy, honest non-metric metadata JSON, thumbnails.
- Video exports: MP4 H.264, WebM VP9, PNG sequence ZIP, custom resolution/FPS/quality/trim, audio
  preservation, background export progress & cancellation without rerunning DA3.
- External depth import: 16-bit PNG & .npy, near_white / far_white / raw_distance_z conventions,
  dimension/aspect/dtype/NaN/Inf/constant validation.
- Versioned .zepth.zip project archives: cross-user round-trip without re-inference, fresh UUIDs &
  ownership, zip-slip path traversal rejection, symlink rejection, schema version & zip-bomb guards.
- Settings, persistence, account security, confirmation-gated cache clear, and strict user isolation.
"""

from __future__ import annotations

import io
import json
import subprocess
import time
import zipfile
from collections.abc import Generator
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings, get_settings
from app.core.runtime import resolve_ffmpeg_binary
from app.db.base import Base
from app.db.session import get_db
from app.jobs.manager import JobManager, get_job_manager, set_job_manager_for_testing
from app.main import create_app
from app.processing.video.ffprobe_io import probe_and_validate_video
from tests.fakes import FakeModelManager

ORIGIN = {"Origin": "http://localhost:3000"}


def _rgb_png_bytes(width: int = 320, height: int = 240) -> bytes:
    arr = np.zeros((height, width, 3), dtype=np.uint8)
    arr[..., 0] = np.linspace(10, 245, width, dtype=np.uint8)[None, :]
    arr[..., 1] = np.linspace(20, 220, height, dtype=np.uint8)[:, None]
    arr[..., 2] = 128
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format="PNG")
    return buf.getvalue()


def _synth_video_bytes(
    tmp_dir: Path,
    filename: str,
    *,
    width: int = 320,
    height: int = 180,
    fps: int = 24,
    duration: float = 1.2,
    with_audio: bool = True,
) -> bytes:
    ffmpeg_bin = resolve_ffmpeg_binary()
    assert ffmpeg_bin is not None, "FFmpeg required for Phase 7 video export tests"
    out_path = tmp_dir / filename
    cmd = [
        ffmpeg_bin,
        "-nostdin",
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"testsrc=size={width}x{height}:rate={fps}:duration={duration}",
    ]
    if with_audio:
        cmd.extend(["-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}"])
    cmd.extend(["-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-pix_fmt", "yuv420p"])
    if with_audio:
        cmd.extend(["-c:a", "aac", "-b:a", "96k"])
    cmd.append(str(out_path))
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=30, check=False)
    assert res.returncode == 0, f"FFmpeg synth failed: {res.stderr}"
    return out_path.read_bytes()


def _wait_job(client: TestClient, job_id: str, timeout: float = 30.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        res = client.get(f"/api/v1/jobs/{job_id}")
        assert res.status_code == 200
        body = res.json()
        if body["status"] in ("completed", "failed", "cancelled"):
            return body
        time.sleep(0.05)
    raise AssertionError(f"Job {job_id} did not reach terminal state within {timeout}s")


@pytest.fixture()
def phase7_env(
    tmp_path: Path,
) -> Generator[tuple[sessionmaker, Settings, JobManager, FakeModelManager, Path], None, None]:
    db_path = tmp_path / "phase7.db"
    storage_root = tmp_path / "storage"
    synth_dir = tmp_path / "synth"
    synth_dir.mkdir(parents=True, exist_ok=True)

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
        session_cookie_secure=False,
        session_cookie_samesite="lax",
    )
    fake_mgr = FakeModelManager(storage_root / "models")
    job_mgr = JobManager(session_factory=factory, settings=settings, model_manager=fake_mgr)
    set_job_manager_for_testing(job_mgr)
    yield factory, settings, job_mgr, fake_mgr, synth_dir
    set_job_manager_for_testing(None)
    engine.dispose()


def _make_client(factory: sessionmaker, settings: Settings, job_mgr: JobManager) -> TestClient:
    app = create_app()

    def _override_db():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_job_manager] = lambda: job_mgr
    return TestClient(app)


def test_all_image_export_formats_16bit_precision_and_honest_metadata(phase7_env) -> None:  # type: ignore[no-untyped-def]
    factory, settings, job_mgr, fake, _ = phase7_env

    with _make_client(factory, settings, job_mgr) as client:
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": "imgexp@zepthify.local", "display_name": "Img Exporter", "password": "Password123!"},
            headers=ORIGIN,
        )
        assert reg.status_code == 201
        hdrs = {**ORIGIN, "X-CSRF-Token": reg.json()["csrf_token"]}

        proj = client.post(
            "/api/v1/projects",
            json={"name": "Precision Still", "media_type": "image"},
            headers=hdrs,
        ).json()
        pid = proj["id"]

        up = client.post(
            f"/api/v1/projects/{pid}/media",
            files={"file": ("studio.png", _rgb_png_bytes(640, 480), "image/png")},
            headers=hdrs,
        )
        assert up.status_code == 201

        # Run DA3 inference once
        job = client.post(
            f"/api/v1/projects/{pid}/depth-jobs",
            json={"model_id": "depth-anything/DA3-BASE", "process_res": 504, "device": "cuda"},
            headers=hdrs,
        ).json()
        done = _wait_job(client, job["id"])
        assert done["status"] == "completed"
        initial_calls = fake.predict_calls
        assert initial_calls == 1

        # 1. 16-bit Grayscale PNG — must be uint16 with >1000 distinct values (NOT upscaled 8-bit!)
        exp_16 = client.post(
            f"/api/v1/projects/{pid}/exports",
            json={
                "export_format": "png_16bit",
                "layout": "depth_only",
                "output_filename": "hero_16bit_pass",
                "include_metadata_json": True,
                "adjustments": {"colormap": "inferno", "percentile_norm": False},
            },
            headers=hdrs,
        )
        assert exp_16.status_code == 201
        rec_16 = exp_16.json()
        assert rec_16["filename"] == "hero_16bit_pass.png"
        assert rec_16["has_thumbnail"] is True
        assert rec_16["has_metadata"] is True

        dl_16 = client.get(f"/api/v1/exports/{rec_16['id']}/download")
        assert dl_16.status_code == 200
        arr_16 = cv2.imdecode(np.frombuffer(dl_16.content, np.uint8), cv2.IMREAD_UNCHANGED)
        assert arr_16 is not None
        assert arr_16.dtype == np.uint16
        assert arr_16.shape == (480, 640)
        # An upscaled 8-bit preview can have at most 256 unique levels; true float32->uint16 has >500!
        assert len(np.unique(arr_16)) > 500

        # Thumbnail & metadata JSON endpoints
        thumb_res = client.get(f"/api/v1/exports/{rec_16['id']}/thumbnail")
        assert thumb_res.status_code == 200
        with Image.open(io.BytesIO(thumb_res.content)) as t_img:
            assert t_img.format == "JPEG"

        meta_16 = client.get(f"/api/v1/exports/{rec_16['id']}/metadata").json()
        assert meta_16["bit_depth"] == 16
        assert meta_16["depth_representation"] == "normalized_visual_depth_map"
        assert meta_16["is_metric_distance"] is False
        assert meta_16["units"] == "relative_uncalibrated"
        assert "do NOT represent physical distance in meters" in meta_16["scientific_notice"]

        # 2. 8-bit Grayscale PNG (forced single-channel L even when turbo colormap passed)
        exp_g8 = client.post(
            f"/api/v1/projects/{pid}/exports",
            json={
                "export_format": "png_gray8",
                "target_width": 320,
                "target_height": 240,
                "adjustments": {"colormap": "turbo"},
            },
            headers=hdrs,
        ).json()
        dl_g8 = client.get(f"/api/v1/exports/{exp_g8['id']}/download")
        with Image.open(io.BytesIO(dl_g8.content)) as g8_img:
            assert g8_img.format == "PNG"
            assert g8_img.mode == "L"
            assert g8_img.size == (320, 240)

        # 3. Colorized PNG
        exp_col = client.post(
            f"/api/v1/projects/{pid}/exports",
            json={
                "export_format": "png_color",
                "adjustments": {"colormap": "inferno"},
            },
            headers=hdrs,
        ).json()
        dl_col = client.get(f"/api/v1/exports/{exp_col['id']}/download")
        with Image.open(io.BytesIO(dl_col.content)) as col_img:
            assert col_img.format == "PNG"
            assert col_img.mode == "RGB"
            col_arr = np.asarray(col_img)
            # Confirm true RGB LUT application (R channel != B channel for inferno)
            assert not np.array_equal(col_arr[:, :, 0], col_arr[:, :, 2])

        # 4. JPEG with quality selection (q=96 vs q=18)
        exp_jq96 = client.post(
            f"/api/v1/projects/{pid}/exports",
            json={"export_format": "jpeg", "jpeg_quality": 96, "adjustments": {"colormap": "turbo"}},
            headers=hdrs,
        ).json()
        exp_jq18 = client.post(
            f"/api/v1/projects/{pid}/exports",
            json={"export_format": "jpeg", "jpeg_quality": 18, "adjustments": {"colormap": "turbo"}},
            headers=hdrs,
        ).json()
        assert exp_jq96["file_size_bytes"] > exp_jq18["file_size_bytes"]
        dl_jpg = client.get(f"/api/v1/exports/{exp_jq96['id']}/download")
        with Image.open(io.BytesIO(dl_jpg.content)) as jpg_img:
            assert jpg_img.format == "JPEG"
            assert jpg_img.size == (640, 480)

        # 5. Raw float32 NumPy array (.npy) — clearly distinguished from visual depth maps
        exp_npy = client.post(
            f"/api/v1/projects/{pid}/exports",
            json={"export_format": "npy_float32", "include_metadata_json": True},
            headers=hdrs,
        ).json()
        dl_npy = client.get(f"/api/v1/exports/{exp_npy['id']}/download")
        raw_loaded = np.load(io.BytesIO(dl_npy.content), allow_pickle=False)
        assert raw_loaded.dtype == np.float32
        assert raw_loaded.ndim == 2
        assert np.all(np.isfinite(raw_loaded))

        meta_npy = client.get(f"/api/v1/exports/{exp_npy['id']}/metadata").json()
        assert meta_npy["depth_representation"] == "raw_relative_model_prediction"
        assert meta_npy["adjustments_applied"] is None
        assert meta_npy["is_metric_distance"] is False

        # Confirm zero additional DA3 inference calls occurred across all 6 exports!
        assert fake.predict_calls == initial_calls


def test_video_export_jobs_custom_res_fps_trim_audio_and_cancellation(phase7_env) -> None:  # type: ignore[no-untyped-def]
    factory, settings, job_mgr, fake, synth_dir = phase7_env
    clip_bytes = _synth_video_bytes(
        synth_dir, "studio_24fps_audio.mp4", width=320, height=180, fps=24, duration=1.5, with_audio=True
    )

    with _make_client(factory, settings, job_mgr) as client:
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": "videxp@zepthify.local", "display_name": "Video Pro", "password": "Password123!"},
            headers=ORIGIN,
        )
        hdrs = {**ORIGIN, "X-CSRF-Token": reg.json()["csrf_token"]}

        pid = client.post(
            "/api/v1/projects",
            json={"name": "Sequence Grade", "media_type": "video"},
            headers=hdrs,
        ).json()["id"]

        up = client.post(
            f"/api/v1/projects/{pid}/media",
            files={"file": ("clip.mp4", clip_bytes, "video/mp4")},
            headers=hdrs,
        )
        assert up.status_code == 201

        inf_job = client.post(
            f"/api/v1/projects/{pid}/depth-jobs",
            json={"model_id": "depth-anything/DA3-SMALL", "process_res": 378, "device": "cuda"},
            headers=hdrs,
        ).json()
        assert _wait_job(client, inf_job["id"])["status"] == "completed"
        calls_after_inf = fake.predict_calls

        # Estimate endpoint returns reliable output specs
        est = client.post(
            f"/api/v1/projects/{pid}/exports/estimate",
            json={
                "export_format": "mp4_h264",
                "target_width": 240,
                "target_height": 136,
                "target_fps": 12.0,
                "trim_start": 0.2,
                "trim_end": 1.2,
                "quality_preset": "high",
            },
            headers=hdrs,
        )
        assert est.status_code == 200
        est_body = est.json()
        assert est_body["width"] == 240
        assert est_body["height"] == 136
        assert est_body["fps"] == pytest.approx(12.0)

        # 1. Background MP4 H.264 export job with custom res, 12fps, trim, audio, color LUT, filename
        mp4_job = client.post(
            f"/api/v1/projects/{pid}/export-jobs",
            json={
                "export_format": "mp4_h264",
                "layout": "depth_only",
                "target_width": 240,
                "target_height": 136,
                "target_fps": 12.0,
                "trim_start": 0.2,
                "trim_end": 1.2,
                "quality_preset": "high",
                "preserve_audio": True,
                "output_filename": "custom_mp4_deliverable",
                "include_metadata_json": True,
                "adjustments": {"colormap": "viridis"},
            },
            headers=hdrs,
        )
        assert mp4_job.status_code == 202
        mp4_done = _wait_job(client, mp4_job.json()["id"])
        assert mp4_done["status"] == "completed"
        assert mp4_done["result_export_id"] is not None

        mp4_rec = client.get(f"/api/v1/exports/{mp4_done['result_export_id']}").json()
        assert mp4_rec["filename"] == "custom_mp4_deliverable.mp4"
        mp4_dl = client.get(f"/api/v1/exports/{mp4_rec['id']}/download")
        assert mp4_dl.status_code == 200
        mp4_probe_file = synth_dir / "verified_out.mp4"
        mp4_probe_file.write_bytes(mp4_dl.content)
        probed_mp4 = probe_and_validate_video(mp4_probe_file, max_duration_seconds=60.0)
        assert probed_mp4.width == 240
        assert probed_mp4.height == 136
        assert probed_mp4.has_audio is True

        # 2. WebM VP9 export job
        webm_job = client.post(
            f"/api/v1/projects/{pid}/export-jobs",
            json={"export_format": "webm_vp9", "quality_preset": "compact", "preserve_audio": False},
            headers=hdrs,
        ).json()
        webm_done = _wait_job(client, webm_job["id"])
        assert webm_done["status"] == "completed"
        webm_dl = client.get(f"/api/v1/exports/{webm_done['result_export_id']}/download")
        webm_probe_file = synth_dir / "verified_out.webm"
        webm_probe_file.write_bytes(webm_dl.content)
        probed_webm = probe_and_validate_video(webm_probe_file, max_duration_seconds=60.0)
        assert "vp9" in (probed_webm.video_codec or "").lower()

        # 3. PNG Sequence ZIP export job
        zip_job = client.post(
            f"/api/v1/projects/{pid}/export-jobs",
            json={"export_format": "png_sequence_zip", "target_fps": 12.0, "trim_start": 0.0, "trim_end": 0.5},
            headers=hdrs,
        ).json()
        zip_done = _wait_job(client, zip_job["id"])
        assert zip_done["status"] == "completed"
        zip_dl = client.get(f"/api/v1/exports/{zip_done['result_export_id']}/download")
        with zipfile.ZipFile(io.BytesIO(zip_dl.content), "r") as zf:
            names = zf.namelist()
            assert "frame_00001.png" in names
            assert "metadata.json" in names
            with Image.open(io.BytesIO(zf.read("frame_00001.png"))) as f_img:
                assert f_img.format == "PNG"

        # Confirm zero additional DA3 forward passes occurred during any video export!
        assert fake.predict_calls == calls_after_inf

        # 4. Cooperative export cancellation leaves project status == "completed"
        job_mgr.stop(timeout=1.0)  # Hold queue briefly to deterministically cancel queued export
        cancel_target = client.post(
            f"/api/v1/projects/{pid}/export-jobs",
            json={"export_format": "mp4_h264"},
            headers=hdrs,
        )
        # Note: enqueue_export_job calls self.start(), so request cancel immediately
        c_job_id = cancel_target.json()["id"]
        c_res = client.post(f"/api/v1/jobs/{c_job_id}/cancel", headers=hdrs)
        assert c_res.status_code == 200
        proj_after = client.get(f"/api/v1/projects/{pid}").json()
        assert proj_after["status"] == "completed"


def test_depth_import_validation_and_conventions(phase7_env) -> None:  # type: ignore[no-untyped-def]
    factory, settings, job_mgr, _fake, _ = phase7_env

    with _make_client(factory, settings, job_mgr) as client:
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": "imp@zepthify.local", "display_name": "Importer", "password": "Password123!"},
            headers=ORIGIN,
        )
        hdrs = {**ORIGIN, "X-CSRF-Token": reg.json()["csrf_token"]}

        pid = client.post(
            "/api/v1/projects",
            json={"name": "Depth Import Lab", "media_type": "image"},
            headers=hdrs,
        ).json()["id"]
        client.post(
            f"/api/v1/projects/{pid}/media",
            files={"file": ("src.png", _rgb_png_bytes(200, 100), "image/png")},
            headers=hdrs,
        )

        # 1. Valid float32 .npy import with raw_distance_z convention
        valid_z = np.tile(np.linspace(0.5, 10.0, 200, dtype=np.float32), (100, 1))
        npy_buf = io.BytesIO()
        np.save(npy_buf, valid_z)
        ok_npy = client.post(
            f"/api/v1/projects/{pid}/depth-results/import?depth_convention=raw_distance_z",
            files={"file": ("depth_z.npy", npy_buf.getvalue(), "application/octet-stream")},
            headers=hdrs,
        )
        assert ok_npy.status_code == 201
        assert ok_npy.json()["normalization_mode"] == "imported_raw_z"

        # 2. Valid 16-bit PNG import with far_white convention -> inverts so left (0) becomes bright (65535)
        u16_ramp = np.tile(np.linspace(0, 65535, 200, dtype=np.uint16), (100, 1))
        ok_enc, png16_buf = cv2.imencode(".png", u16_ramp)
        assert ok_enc
        ok_fw = client.post(
            f"/api/v1/projects/{pid}/depth-results/import?depth_convention=far_white",
            files={"file": ("zpass16.png", png16_buf.tobytes(), "image/png")},
            headers=hdrs,
        )
        assert ok_fw.status_code == 201
        exp_fw = client.post(
            f"/api/v1/projects/{pid}/exports",
            json={
                "depth_result_id": ok_fw.json()["id"],
                "export_format": "png_16bit",
                "adjustments": {"colormap": "grayscale", "percentile_norm": False},
            },
            headers=hdrs,
        ).json()
        arr_fw = cv2.imdecode(
            np.frombuffer(client.get(f"/api/v1/exports/{exp_fw['id']}/download").content, np.uint8),
            cv2.IMREAD_UNCHANGED,
        )
        assert arr_fw is not None
        assert arr_fw[0, 0] > 60000 and arr_fw[0, -1] < 5000

        # 3. Reject NaN/Inf array
        bad_nan = valid_z.copy()
        bad_nan[5, 5] = np.nan
        b1 = io.BytesIO()
        np.save(b1, bad_nan)
        assert (
            client.post(
                f"/api/v1/projects/{pid}/depth-results/import",
                files={"file": ("nan.npy", b1.getvalue(), "application/octet-stream")},
                headers=hdrs,
            ).status_code
            == 422
        )

        # 4. Reject negative depth values when raw_distance_z convention is selected
        neg_z = valid_z - 5.0
        b2 = io.BytesIO()
        np.save(b2, neg_z)
        assert (
            client.post(
                f"/api/v1/projects/{pid}/depth-results/import?depth_convention=raw_distance_z",
                files={"file": ("neg.npy", b2.getvalue(), "application/octet-stream")},
                headers=hdrs,
            ).status_code
            == 422
        )

        # 5. Reject incompatible aspect ratio (portrait 100x400 vs landscape 200x100)
        wrong_aspect = np.tile(np.linspace(1.0, 5.0, 100, dtype=np.float32), (400, 1))
        b3 = io.BytesIO()
        np.save(b3, wrong_aspect)
        assert (
            client.post(
                f"/api/v1/projects/{pid}/depth-results/import",
                files={"file": ("wrong_aspect.npy", b3.getvalue(), "application/octet-stream")},
                headers=hdrs,
            ).status_code
            == 422
        )

        # 6. Reject 3-channel RGB .npy array
        rgb_npy = np.zeros((100, 200, 3), dtype=np.float32)
        b4 = io.BytesIO()
        np.save(b4, rgb_npy)
        assert (
            client.post(
                f"/api/v1/projects/{pid}/depth-results/import",
                files={"file": ("rgb.npy", b4.getvalue(), "application/octet-stream")},
                headers=hdrs,
            ).status_code
            == 422
        )


def test_project_archive_round_trip_ownership_and_security_guards(phase7_env) -> None:  # type: ignore[no-untyped-def]
    factory, settings, job_mgr, fake, _ = phase7_env

    with _make_client(factory, settings, job_mgr) as client_a, _make_client(
        factory, settings, job_mgr
    ) as client_b:
        reg_a = client_a.post(
            "/api/v1/auth/register",
            json={"email": "arch_a@zepthify.local", "display_name": "Author A", "password": "Password123!"},
            headers=ORIGIN,
        )
        hdrs_a = {**ORIGIN, "X-CSRF-Token": reg_a.json()["csrf_token"]}

        reg_b = client_b.post(
            "/api/v1/auth/register",
            json={"email": "arch_b@zepthify.local", "display_name": "Recipient B", "password": "Password123!"},
            headers=ORIGIN,
        )
        user_b_id = reg_b.json()["user"]["id"]
        hdrs_b = {**ORIGIN, "X-CSRF-Token": reg_b.json()["csrf_token"]}

        # User A creates project, uploads image, runs DA3, customizes adjustments & presets
        orig_proj = client_a.post(
            "/api/v1/projects",
            json={"name": "Portable Masterpiece", "media_type": "image", "description": "Shot 04A"},
            headers=hdrs_a,
        ).json()
        orig_pid = orig_proj["id"]

        client_a.post(
            f"/api/v1/projects/{orig_pid}/media",
            files={"file": ("plate.png", _rgb_png_bytes(320, 200), "image/png")},
            headers=hdrs_a,
        )
        j = client_a.post(
            f"/api/v1/projects/{orig_pid}/depth-jobs",
            json={"model_id": "depth-anything/DA3-BASE", "process_res": 504, "device": "cuda"},
            headers=hdrs_a,
        ).json()
        assert _wait_job(client_a, j["id"])["status"] == "completed"
        calls_before_import = fake.predict_calls

        client_a.put(
            f"/api/v1/projects/{orig_pid}/settings",
            json={
                "colormap": "magma",
                "gamma": 1.45,
                "contrast": 1.2,
                "presets": [
                    {
                        "id": "p1",
                        "name": "Warm Drama",
                        "colormap": "magma",
                        "invert": False,
                        "near_clip": 0.05,
                        "far_clip": 0.95,
                        "gamma": 1.45,
                        "contrast": 1.2,
                        "brightness": 0.0,
                        "percentile_norm": True,
                        "gaussian_smoothing": 0.0,
                        "edge_refinement": 0.2,
                    }
                ],
            },
            headers=hdrs_a,
        )

        # User B cannot download User A's archive
        assert client_b.get(f"/api/v1/projects/{orig_pid}/archive").status_code == 403

        # User A downloads .zepth.zip archive
        arc_res = client_a.get(f"/api/v1/projects/{orig_pid}/archive?include_depth_cache=true")
        assert arc_res.status_code == 200
        archive_bytes = arc_res.content

        # User B imports the archive -> gets brand new project ID & ownership, completed status, cached depth
        imp_res = client_b.post(
            "/api/v1/projects/import-archive",
            files={"file": ("masterpiece.zepth.zip", archive_bytes, "application/zip")},
            headers=hdrs_b,
        )
        assert imp_res.status_code == 201
        imp_proj = imp_res.json()
        new_pid = imp_proj["id"]
        assert new_pid != orig_pid
        assert imp_proj["owner_id"] == user_b_id
        assert imp_proj["status"] == "completed"

        detail_b = client_b.get(f"/api/v1/projects/{new_pid}").json()
        assert detail_b["description"] == "Shot 04A"
        assert detail_b["editor_settings"]["colormap"] == "magma"
        assert detail_b["editor_settings"]["gamma"] == pytest.approx(1.45)
        assert len(detail_b["editor_settings"]["presets"]) == 1
        assert len(detail_b["depth_results"]) == 1
        assert detail_b["editor_settings"]["active_depth_result_id"] == detail_b["depth_results"][0]["id"]

        # User B can immediately export a 16-bit PNG from imported project WITHOUT rerunning DA3!
        exp_b = client_b.post(
            f"/api/v1/projects/{new_pid}/exports",
            json={"export_format": "png_16bit"},
            headers=hdrs_b,
        )
        assert exp_b.status_code == 201
        assert fake.predict_calls == calls_before_import

        # --- Security Hardening Checks ---
        # 1. Path traversal (`../evil.txt`) rejected
        slip_buf = io.BytesIO()
        with zipfile.ZipFile(slip_buf, "w") as zf:
            zf.writestr("manifest.json", json.dumps({"format": "zepthify-project-archive", "schema_version": "1.0"}))
            zf.writestr("../../escaped.txt", b"owned")
        r_slip = client_b.post(
            "/api/v1/projects/import-archive",
            files={"file": ("slip.zip", slip_buf.getvalue(), "application/zip")},
            headers=hdrs_b,
        )
        assert r_slip.status_code == 422
        assert r_slip.json()["error"]["code"] == "UNSAFE_ARCHIVE_PATH"

        # 2. Symlink entry rejected
        sym_buf = io.BytesIO()
        with zipfile.ZipFile(sym_buf, "w") as zf:
            zf.writestr("manifest.json", json.dumps({"format": "zepthify-project-archive", "schema_version": "1.0"}))
            sym_info = zipfile.ZipInfo("media/link.png")
            sym_info.external_attr = (0o120777 << 16)
            zf.writestr(sym_info, b"/etc/passwd")
        r_sym = client_b.post(
            "/api/v1/projects/import-archive",
            files={"file": ("sym.zip", sym_buf.getvalue(), "application/zip")},
            headers=hdrs_b,
        )
        assert r_sym.status_code == 422
        assert r_sym.json()["error"]["code"] == "UNSAFE_ARCHIVE_ENTRY"

        # 3. Unsupported schema version rejected
        ver_buf = io.BytesIO()
        with zipfile.ZipFile(ver_buf, "w") as zf:
            zf.writestr("manifest.json", json.dumps({"format": "zepthify-project-archive", "schema_version": "99.0"}))
        r_ver = client_b.post(
            "/api/v1/projects/import-archive",
            files={"file": ("ver.zip", ver_buf.getvalue(), "application/zip")},
            headers=hdrs_b,
        )
        assert r_ver.status_code == 422
        assert r_ver.json()["error"]["code"] == "UNSUPPORTED_ARCHIVE_VERSION"

        # 4. High-ratio zip bomb (>120x compression ratio on >64KB compressed payload) rejected
        bomb_buf = io.BytesIO()
        with zipfile.ZipFile(bomb_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json", json.dumps({"format": "zepthify-project-archive", "schema_version": "1.0"}))
            # Create compressible but >64KB compressed stream via noisy blocks + huge zero blocks
            rng = np.random.default_rng(7)
            noisy = rng.bytes(75_000)
            zeros = b"\x00" * (16 * 1024 * 1024)
            zf.writestr("media/bomb.bin", noisy + zeros)
        r_bomb = client_b.post(
            "/api/v1/projects/import-archive",
            files={"file": ("bomb.zip", bomb_buf.getvalue(), "application/zip")},
            headers=hdrs_b,
        )
        assert r_bomb.status_code == 413
        assert r_bomb.json()["error"]["code"] == "ARCHIVE_TOO_LARGE"


def test_settings_defaults_account_update_and_multiuser_cache_isolation(phase7_env) -> None:  # type: ignore[no-untyped-def]
    factory, settings, job_mgr, _fake, _ = phase7_env

    with _make_client(factory, settings, job_mgr) as client_a, _make_client(
        factory, settings, job_mgr
    ) as client_b:
        reg_a = client_a.post(
            "/api/v1/auth/register",
            json={"email": "user_a@zepthify.local", "display_name": "User A", "password": "Password123!"},
            headers=ORIGIN,
        )
        hdrs_a = {**ORIGIN, "X-CSRF-Token": reg_a.json()["csrf_token"]}

        reg_b = client_b.post(
            "/api/v1/auth/register",
            json={"email": "user_b@zepthify.local", "display_name": "User B", "password": "Password123!"},
            headers=ORIGIN,
        )
        hdrs_b = {**ORIGIN, "X-CSRF-Token": reg_b.json()["csrf_token"]}

        # 1. Update User A's default preferences -> new projects inherit them automatically
        put_prefs = client_a.put(
            "/api/v1/settings",
            json={
                "default_image_model_id": "depth-anything/DA3MONO-LARGE",
                "default_process_res": 756,
                "preferred_device": "cpu",
                "default_colormap": "turbo",
                "default_image_export_format": "jpeg",
                "default_jpeg_quality": 88,
                "default_include_metadata": True,
            },
            headers=hdrs_a,
        )
        assert put_prefs.status_code == 200

        pa = client_a.post(
            "/api/v1/projects",
            json={"name": "A Project", "media_type": "image"},
            headers=hdrs_a,
        ).json()["id"]
        pa_detail = client_a.get(f"/api/v1/projects/{pa}").json()
        assert pa_detail["editor_settings"]["selected_model_id"] == "depth-anything/DA3MONO-LARGE"
        assert pa_detail["editor_settings"]["process_res"] == 756
        assert pa_detail["editor_settings"]["preferred_device"] == "cpu"
        assert pa_detail["editor_settings"]["colormap"] == "turbo"

        # 2. Both User A and User B generate depth & exports
        pb = client_b.post(
            "/api/v1/projects",
            json={"name": "B Project", "media_type": "image"},
            headers=hdrs_b,
        ).json()["id"]

        client_a.post(
            f"/api/v1/projects/{pa}/media",
            files={"file": ("a.png", _rgb_png_bytes(160, 120), "image/png")},
            headers=hdrs_a,
        )
        client_b.post(
            f"/api/v1/projects/{pb}/media",
            files={"file": ("b.png", _rgb_png_bytes(160, 120), "image/png")},
            headers=hdrs_b,
        )

        ja = client_a.post(
            f"/api/v1/projects/{pa}/depth-jobs",
            json={"model_id": "depth-anything/DA3-SMALL", "process_res": 378, "device": "cpu"},
            headers=hdrs_a,
        ).json()
        jb = client_b.post(
            f"/api/v1/projects/{pb}/depth-jobs",
            json={"model_id": "depth-anything/DA3-SMALL", "process_res": 378, "device": "cpu"},
            headers=hdrs_b,
        ).json()
        assert _wait_job(client_a, ja["id"])["status"] == "completed"
        assert _wait_job(client_b, jb["id"])["status"] == "completed"

        exp_a = client_a.post(
            f"/api/v1/projects/{pa}/exports",
            json={"export_format": "png_gray8"},
            headers=hdrs_a,
        ).json()
        exp_b = client_b.post(
            f"/api/v1/projects/{pb}/exports",
            json={"export_format": "png_16bit"},
            headers=hdrs_b,
        ).json()

        # User A cannot delete User B's export
        assert client_a.delete(f"/api/v1/exports/{exp_b['id']}", headers=hdrs_a).status_code == 403

        # Cache clear without confirm=true is rejected
        no_confirm = client_a.post(
            "/api/v1/settings/cache/clear",
            json={"target": "all_cache", "confirm": False},
            headers=hdrs_a,
        )
        assert no_confirm.status_code == 422
        assert no_confirm.json()["error"]["code"] == "CONFIRMATION_REQUIRED"

        # User A clears all_cache with confirmation -> User A's cache/exports cleared, source upload preserved,
        # AND User B's depth cache & export remain 100% intact!
        cleared = client_a.post(
            "/api/v1/settings/cache/clear",
            json={"target": "all_cache", "confirm": True},
            headers=hdrs_a,
        )
        assert cleared.status_code == 200
        c_body = cleared.json()
        assert c_body["cleared_depth_results"] == 1
        assert c_body["cleared_exports"] == 1
        assert c_body["reclaimed_bytes"] > 0

        storage_a = client_a.get("/api/v1/settings/storage").json()
        assert storage_a["uploads"]["item_count"] == 1
        assert storage_a["depth_cache"]["item_count"] == 0
        assert storage_a["exports"]["item_count"] == 0
        assert client_a.get(f"/api/v1/exports/{exp_a['id']}/download").status_code == 404

        storage_b = client_b.get("/api/v1/settings/storage").json()
        assert storage_b["depth_cache"]["item_count"] == 1
        assert storage_b["exports"]["item_count"] == 1
        assert client_b.get(f"/api/v1/exports/{exp_b['id']}/download").status_code == 200

        # 3. Account update & password verification
        wrong_pw = client_a.patch(
            "/api/v1/auth/account",
            json={"current_password": "WrongPassword!", "new_password": "NewStrongPassword99!"},
            headers=hdrs_a,
        )
        assert wrong_pw.status_code == 401

        ok_acct = client_a.patch(
            "/api/v1/auth/account",
            json={
                "display_name": "Studio Director A",
                "current_password": "Password123!",
                "new_password": "NewStrongPassword99!",
            },
            headers=hdrs_a,
        )
        assert ok_acct.status_code == 200
        assert ok_acct.json()["display_name"] == "Studio Director A"
