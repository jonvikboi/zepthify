"""Phase 6 tests: FFprobe MP4/WebM/MOV validation, 60s limit, temporal stabilizer, video jobs, cancellation & exports."""

from __future__ import annotations

import io
import subprocess
import threading
import time
import zipfile
from collections.abc import Generator
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session as OrmSession
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings, get_settings
from app.core.runtime import resolve_ffmpeg_binary
from app.db.base import Base
from app.db.session import get_db
from app.jobs.manager import JobManager, get_job_manager, set_job_manager_for_testing
from app.main import create_app
from app.processing.video.ffprobe_io import probe_and_validate_video
from app.processing.video.stabilizer import (
    TemporalDepthStabilizer,
    TemporalStabilizationConfig,
)
from tests.fakes import FakeModelManager

ORIGIN = {"Origin": "http://localhost:3000"}


def _synth_video_bytes(
    tmp_dir: Path,
    filename: str,
    *,
    width: int = 320,
    height: int = 180,
    fps: int = 24,
    duration: float = 1.0,
    with_audio: bool = False,
    vcodec: str = "libx264",
) -> bytes:
    ffmpeg_bin = resolve_ffmpeg_binary()
    assert ffmpeg_bin is not None, "FFmpeg required for video test synthesis"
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
    if vcodec == "libvpx-vp9":
        cmd.extend(
            [
                "-c:v",
                "libvpx-vp9",
                "-b:v",
                "250k",
                "-deadline",
                "realtime",
                "-cpu-used",
                "6",
                "-pix_fmt",
                "yuv420p",
            ]
        )
        if with_audio:
            cmd.extend(["-c:a", "libopus", "-b:a", "64k"])
    else:
        cmd.extend(["-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-pix_fmt", "yuv420p"])
        if with_audio:
            cmd.extend(["-c:a", "aac", "-b:a", "96k"])
    cmd.append(str(out_path))
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=30, check=False)
    assert res.returncode == 0, f"FFmpeg synth failed: {res.stderr}"
    return out_path.read_bytes()


# ---------------------------------------------------------------------------
# Unit tests: TemporalDepthStabilizer (scene cuts, scale jitter, motion gate)
# ---------------------------------------------------------------------------


def test_stabilizer_dampens_scale_flicker_and_resets_on_scene_cut() -> None:
    stab = TemporalDepthStabilizer(
        TemporalStabilizationConfig(
            enabled=True,
            scene_cut_threshold=0.25,
            temporal_smoothing=0.35,
        )
    )
    base_grad = np.tile(np.linspace(1.0, 5.0, 64, dtype=np.float32), (36, 1))
    luma_shot1 = np.full((36, 64), 0.25, dtype=np.float32)
    multipliers = [1.0, 1.35, 0.78, 1.28, 0.82, 1.22]

    stab_means: list[float] = []
    for m in multipliers:
        # Inject synthetic scale + offset drift on identical static scene
        noisy_inv_z = base_grad * m + (0.4 if m > 1.0 else -0.2)
        _raw, s_out, info = stab.process_frame(luma_shot1, noisy_inv_z)
        stab_means.append(float(s_out[:, 32].mean()))
        if m == multipliers[0]:
            assert info.scene_cut is True
        else:
            assert info.scene_cut is False

    # Stabilized mid-column brightness stays tightly bounded across synthetic scale swings
    assert max(stab_means) - min(stab_means) < 0.12

    # Hard scene cut (bright frame vs dark frame) triggers immediate state reset
    luma_shot2 = np.full((36, 64), 0.88, dtype=np.float32)
    flipped_depth = np.tile(np.linspace(5.0, 1.0, 64, dtype=np.float32), (36, 1))
    raw_cut, stab_cut, cut_info = stab.process_frame(luma_shot2, flipped_depth)
    assert cut_info.scene_cut is True
    # Right after a scene cut, stabilized output matches the new shot without ghosting old shot
    assert np.allclose(stab_cut, raw_cut, atol=1e-4)


def test_stabilizer_motion_gate_prevents_ghost_lag_on_moving_object() -> None:
    stab = TemporalDepthStabilizer(
        TemporalStabilizationConfig(enabled=True, temporal_smoothing=0.65)
    )
    bg_luma = np.full((36, 64), 0.2, dtype=np.float32)
    bg_depth = np.tile(np.linspace(1.0, 2.0, 64, dtype=np.float32), (36, 1))
    stab.process_frame(bg_luma, bg_depth)

    # Frame 2: bright foreground object appears in center with high proximity (near)
    fg_luma = bg_luma.copy()
    fg_luma[12:24, 24:40] = 0.85
    fg_depth = bg_depth.copy()
    fg_depth[12:24, 24:40] = 8.0

    raw_f2, stab_f2, info_f2 = stab.process_frame(fg_luma, fg_depth)
    assert info_f2.scene_cut is False  # small object != full scene cut
    # Motion gate lets moving foreground snap near-white instead of lagging behind at 0.35
    assert float(stab_f2[14:22, 26:38].mean()) > 0.85 * float(raw_f2[14:22, 26:38].mean())


# ---------------------------------------------------------------------------
# Integration tests: MP4/WebM/MOV, 60s limit, multi-FPS/aspect jobs, cancel & exports
# ---------------------------------------------------------------------------


@pytest.fixture()
def video_env(
    tmp_path: Path,
) -> Generator[tuple[sessionmaker, Settings, JobManager, FakeModelManager, Path], None, None]:
    db_path = tmp_path / "phase6.db"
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
        cur = dbapi_connection.cursor()
        cur.execute("PRAGMA foreign_keys=ON;")
        cur.close()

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
        max_video_duration_seconds=60,
    )
    fake = FakeModelManager(storage_root / "models")
    manager = JobManager(session_factory=factory, settings=settings, model_manager=fake)
    set_job_manager_for_testing(manager)
    yield factory, settings, manager, fake, synth_dir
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


def _wait_job(client: TestClient, job_id: str, timeout: float = 30.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        res = client.get(f"/api/v1/jobs/{job_id}")
        assert res.status_code == 200
        body = res.json()
        if body["status"] in ("completed", "failed", "cancelled"):
            return body
        time.sleep(0.05)
    raise AssertionError(f"Job {job_id} timed out")


def test_mp4_webm_mov_probe_60s_guard_video_inference_and_exports(video_env) -> None:  # type: ignore[no-untyped-def]
    factory, settings, manager, fake, synth_dir = video_env

    mp4_landscape = _synth_video_bytes(
        synth_dir, "land_24fps.mp4", width=320, height=180, fps=24, duration=1.0, with_audio=True
    )
    webm_portrait = _synth_video_bytes(
        synth_dir,
        "port_30fps.webm",
        width=180,
        height=320,
        fps=30,
        duration=0.8,
        with_audio=False,
        vcodec="libvpx-vp9",
    )
    mov_square = _synth_video_bytes(
        synth_dir, "sq_15fps.mov", width=240, height=240, fps=15, duration=1.0, with_audio=False
    )
    too_long_mp4 = _synth_video_bytes(
        synth_dir, "over_60s.mp4", width=160, height=120, fps=5, duration=62.0, with_audio=False
    )

    with _client(factory, settings, manager) as client_a, _client(factory, settings, manager) as client_b:
        reg_a = client_a.post(
            "/api/v1/auth/register",
            json={"email": "vid_a@zepthify.local", "display_name": "Vid A", "password": "Password123!"},
            headers=ORIGIN,
        )
        hdrs_a = {**ORIGIN, "X-CSRF-Token": reg_a.json()["csrf_token"]}

        reg_b = client_b.post(
            "/api/v1/auth/register",
            json={"email": "vid_b@zepthify.local", "display_name": "Vid B", "password": "Password123!"},
            headers=ORIGIN,
        )
        _ = reg_b

        # 1. Create video project -> defaults to DA3-SMALL @ 504px
        p_mp4 = client_a.post(
            "/api/v1/projects", json={"name": "Landscape MP4", "media_type": "video"}, headers=hdrs_a
        ).json()["id"]
        detail0 = client_a.get(f"/api/v1/projects/{p_mp4}").json()
        assert detail0["editor_settings"]["selected_model_id"] == "depth-anything/DA3-SMALL"
        assert detail0["editor_settings"]["process_res"] == 504

        # 2. Reject >60s video upload cleanly
        over = client_a.post(
            f"/api/v1/projects/{p_mp4}/media",
            files={"file": ("over_60s.mp4", too_long_mp4, "video/mp4")},
            headers=hdrs_a,
        )
        assert over.status_code == 422
        assert over.json()["error"]["code"] == "VIDEO_TOO_LONG"

        # 3. Upload MP4 (16:9, 24fps, with audio) -> verify metadata + filmstrip
        up_mp4 = client_a.post(
            f"/api/v1/projects/{p_mp4}/media",
            files={"file": ("land_24fps.mp4", mp4_landscape, "video/mp4")},
            headers=hdrs_a,
        )
        assert up_mp4.status_code == 201, up_mp4.text
        m_mp4 = up_mp4.json()
        assert m_mp4["width"] == 320 and m_mp4["height"] == 180
        assert m_mp4["fps"] == pytest.approx(24.0, abs=0.5)
        assert m_mp4["duration_seconds"] == pytest.approx(1.0, abs=0.1)
        assert m_mp4["video_codec"] == "h264"
        assert m_mp4["has_audio"] is True
        assert m_mp4["has_strip"] is True
        assert client_a.get(f"/api/v1/media/{m_mp4['id']}/strip").status_code == 200
        assert client_b.get(f"/api/v1/media/{m_mp4['id']}/strip").status_code == 403

        # 4. Upload WebM (9:16 portrait, 30fps) & MOV (1:1 square, 15fps) in separate projects
        p_webm = client_a.post(
            "/api/v1/projects", json={"name": "Portrait WebM", "media_type": "video"}, headers=hdrs_a
        ).json()["id"]
        up_webm = client_a.post(
            f"/api/v1/projects/{p_webm}/media",
            files={"file": ("port_30fps.webm", webm_portrait, "video/webm")},
            headers=hdrs_a,
        )
        assert up_webm.status_code == 201, up_webm.text
        assert up_webm.json()["width"] == 180 and up_webm.json()["height"] == 320
        assert up_webm.json()["has_audio"] is False

        p_mov = client_a.post(
            "/api/v1/projects", json={"name": "Square MOV", "media_type": "video"}, headers=hdrs_a
        ).json()["id"]
        up_mov = client_a.post(
            f"/api/v1/projects/{p_mov}/media",
            files={"file": ("sq_15fps.mov", mov_square, "video/quicktime")},
            headers=hdrs_a,
        )
        assert up_mov.status_code == 201, up_mov.text
        assert up_mov.json()["width"] == 240 and up_mov.json()["fps"] == pytest.approx(15.0, abs=0.5)

        # 5. Run full-FPS video depth on MP4 (24 frames)
        j1 = client_a.post(
            f"/api/v1/projects/{p_mp4}/depth-jobs",
            json={
                "model_id": "depth-anything/DA3-SMALL",
                "process_res": 504,
                "device": "cpu",
                "fps_mode": "original",
                "stabilization_mode": "stabilized",
            },
            headers=hdrs_a,
        )
        assert j1.status_code == 202
        assert j1.json()["progress_mode"] == "determinate"
        done1 = _wait_job(client_a, j1.json()["id"])
        assert done1["status"] == "completed", done1
        assert done1["processed_frames"] == 24
        depth_mp4_id = done1["result_depth_id"]
        calls_after_mp4 = fake.predict_calls
        assert calls_after_mp4 == 24
        assert not (settings.temp_dir / j1.json()["id"]).exists()

        # Verify both stabilized and raw video previews stream cleanly & match duration
        for mode in ("stabilized", "raw"):
            pv = client_a.get(f"/api/v1/depth-results/{depth_mp4_id}/video-preview?mode={mode}")
            assert pv.status_code == 200
            pv_file = synth_dir / f"check_{mode}.mp4"
            pv_file.write_bytes(pv.content)
            pv_meta = probe_and_validate_video(pv_file)
            assert pv_meta.duration_seconds == pytest.approx(1.0, abs=0.12)
        assert client_a.get(f"/api/v1/depth-results/{depth_mp4_id}/strip").status_code == 200
        assert client_b.get(f"/api/v1/depth-results/{depth_mp4_id}/video-preview").status_code == 403

        # 6. Run reduced-FPS (15fps) depth on 30fps Portrait WebM (0.8s * 15fps = 12 frames)
        j_webm = client_a.post(
            f"/api/v1/projects/{p_webm}/depth-jobs",
            json={"process_res": 504, "device": "cpu", "fps_mode": "15"},
            headers=hdrs_a,
        ).json()
        done_webm = _wait_job(client_a, j_webm["id"])
        assert done_webm["status"] == "completed"
        assert done_webm["processed_frames"] == 12
        calls_before_exports = fake.predict_calls

        # 7. Export MP4 (with audio!), Side-by-Side Raw MP4, and PNG Sequence ZIP WITHOUT rerunning DA3
        exp_mp4 = client_a.post(
            f"/api/v1/projects/{p_mp4}/exports",
            json={
                "depth_result_id": depth_mp4_id,
                "export_format": "mp4_h264",
                "layout": "depth_only",
                "output_mode": "stabilized",
                "preserve_audio": True,
                "adjustments": {"colormap": "inferno", "contrast": 1.15},
            },
            headers=hdrs_a,
        )
        assert exp_mp4.status_code == 201, exp_mp4.text
        dl_mp4 = client_a.get(f"/api/v1/exports/{exp_mp4.json()['id']}/download")
        assert dl_mp4.status_code == 200
        exported_mp4_path = synth_dir / "exported_inferno.mp4"
        exported_mp4_path.write_bytes(dl_mp4.content)
        exp_meta = probe_and_validate_video(exported_mp4_path)
        assert exp_meta.width == 320 and exp_meta.height == 180
        assert exp_meta.duration_seconds == pytest.approx(1.0, abs=0.12)
        assert exp_meta.has_audio is True

        exp_sbs = client_a.post(
            f"/api/v1/projects/{p_mp4}/exports",
            json={
                "depth_result_id": depth_mp4_id,
                "export_format": "mp4_h264",
                "layout": "side_by_side",
                "output_mode": "raw",
                "preserve_audio": False,
                "adjustments": {"colormap": "viridis"},
            },
            headers=hdrs_a,
        )
        assert exp_sbs.status_code == 201
        sbs_path = synth_dir / "exported_sbs.mp4"
        sbs_path.write_bytes(client_a.get(f"/api/v1/exports/{exp_sbs.json()['id']}/download").content)
        sbs_meta = probe_and_validate_video(sbs_path)
        assert sbs_meta.width == 640 and sbs_meta.height == 180
        assert sbs_meta.has_audio is False

        exp_zip = client_a.post(
            f"/api/v1/projects/{p_webm}/exports",
            json={
                "depth_result_id": done_webm["result_depth_id"],
                "export_format": "png_sequence_zip",
                "layout": "depth_only",
                "output_mode": "stabilized",
                "adjustments": {"colormap": "turbo"},
            },
            headers=hdrs_a,
        )
        assert exp_zip.status_code == 201
        zip_bytes = client_a.get(f"/api/v1/exports/{exp_zip.json()['id']}/download").content
        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            png_names = [n for n in zf.namelist() if n.endswith(".png")]
            assert len(png_names) == 12

        # Zero extra DA3 forward passes occurred during all 3 recolored/stabilized/raw exports!
        assert fake.predict_calls == calls_before_exports


def test_video_job_cancellation_terminates_ffmpeg_and_cleans_temp_files(video_env) -> None:  # type: ignore[no-untyped-def]
    factory, settings, manager, fake, synth_dir = video_env
    clip = _synth_video_bytes(synth_dir, "cancel_clip.mp4", width=320, height=180, fps=20, duration=2.0)

    fake.block_event = threading.Event()
    fake.entered_inference.clear()

    with _client(factory, settings, manager) as client:
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": "vcancel@zepthify.local", "display_name": "VC", "password": "Password123!"},
            headers=ORIGIN,
        )
        hdrs = {**ORIGIN, "X-CSRF-Token": reg.json()["csrf_token"]}

        pid = client.post(
            "/api/v1/projects", json={"name": "Cancel Video", "media_type": "video"}, headers=hdrs
        ).json()["id"]
        client.post(
            f"/api/v1/projects/{pid}/media",
            files={"file": ("cancel_clip.mp4", clip, "video/mp4")},
            headers=hdrs,
        )

        job = client.post(
            f"/api/v1/projects/{pid}/depth-jobs",
            json={"process_res": 504, "device": "cpu"},
            headers=hdrs,
        ).json()

        assert fake.entered_inference.wait(timeout=10.0)
        cancel_res = client.post(f"/api/v1/jobs/{job['id']}/cancel", headers=hdrs)
        assert cancel_res.status_code == 200
        fake.block_event.set()

        final = _wait_job(client, job["id"])
        assert final["status"] == "cancelled"

        # Verify zero leftover temporary or partial depth cache files
        assert not (settings.temp_dir / job["id"]).exists()
        proj_cache = settings.depth_cache_dir / pid
        if proj_cache.exists():
            assert list(proj_cache.iterdir()) == []
