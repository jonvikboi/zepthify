"""Zepthify Phase 6 RTX 4050 Video Depth Benchmark & Multi-FPS/Aspect Verifier.

Tests short videos across multiple containers, frame rates, and aspect ratios on the real GPU:
1. 16:9 Landscape MP4 (`1280x720 @ 24fps`, `2.0s` = 48 frames, H.264 + AAC audio, mid-clip scene cut)
2. 9:16 Portrait WebM (`720x1280 @ 30fps`, `1.5s` = 45 frames, VP9)
3. 4:3 Classic MOV (`640x480 @ 15fps`, `2.0s` = 30 frames, QuickTime H.264)
4. Reduced-FPS mode check (`1280x720 @ 30fps -> 15fps` reduced processing mode)

Verifies & records:
- Sequential batch-1 GPU throughput (`ms/frame`, effective `FPS`)
- Peak allocated & reserved CUDA memory + start-vs-end allocated bytes (proving zero tensor accumulation)
- Output preview & exported MP4 duration match (`ffprobe`), audio stream preservation, and scene-cut detection
- Clean temporary directory removal after completion

Usage (from repo root):
    .\\backend\\.venv\\Scripts\\python.exe scripts\\benchmark_video_gpu.py
"""

from __future__ import annotations

import json
import os
import platform
import subprocess
import sys
import tempfile
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_ROOT = REPO_ROOT / "backend"
sys.path.insert(0, str(BACKEND_ROOT))

MODELS_DIR = REPO_ROOT / "storage" / "models"
os.environ.setdefault("HF_HOME", str(MODELS_DIR))
os.environ.setdefault("HUGGINGFACE_HUB_CACHE", str(MODELS_DIR / "hub"))
os.environ.setdefault("MPLCONFIGDIR", str(REPO_ROOT / "storage" / "temp" / "matplotlib"))

import torch  # noqa: E402

from app.core.runtime import resolve_ffmpeg_binary  # noqa: E402
from app.exports.video_exporter import render_video_export_file  # noqa: E402
from app.inference.manager import ModelManager  # noqa: E402
from app.processing.image.luts import DepthAdjustmentParams  # noqa: E402
from app.processing.video.ffprobe_io import probe_and_validate_video  # noqa: E402
from app.processing.video.pipeline import run_streaming_video_depth_pipeline  # noqa: E402


def _make_test_clip(
    ffmpeg_bin: str,
    out_path: Path,
    *,
    width: int,
    height: int,
    fps: int,
    duration: float,
    with_audio: bool,
    with_scene_cut: bool,
    vcodec: str,
) -> None:
    if with_scene_cut:
        half = duration / 2.0
        vf_src = (
            f"testsrc2=size={width}x{height}:rate={fps}:duration={half}[v0];"
            f"smptebars=size={width}x{height}:rate={fps}:duration={half},negate[v1];"
            f"[v0][v1]concat=n=2:v=1:a=0[vout]"
        )
        cmd = [
            ffmpeg_bin,
            "-nostdin",
            "-y",
            "-v",
            "error",
        ]
        if with_audio:
            cmd.extend(["-f", "lavfi", "-i", f"sine=frequency=520:duration={duration}"])
        cmd.extend(["-filter_complex", vf_src, "-map", "[vout]"])
        if with_audio:
            cmd.extend(["-map", "0:a:0"])
    else:
        cmd = [
            ffmpeg_bin,
            "-nostdin",
            "-y",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"testsrc2=size={width}x{height}:rate={fps}:duration={duration}",
        ]
        if with_audio:
            cmd.extend(["-f", "lavfi", "-i", f"sine=frequency=520:duration={duration}"])

    if vcodec == "libvpx-vp9":
        cmd.extend(
            [
                "-c:v",
                "libvpx-vp9",
                "-b:v",
                "600k",
                "-deadline",
                "realtime",
                "-cpu-used",
                "6",
                "-pix_fmt",
                "yuv420p",
            ]
        )
    else:
        cmd.extend(["-c:v", "libx264", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p"])
        if with_audio:
            cmd.extend(["-c:a", "aac", "-b:a", "128k"])

    cmd.append(str(out_path))
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=45, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"Failed to synthesize {out_path.name}: {res.stderr}")


def main() -> None:
    if not torch.cuda.is_available():
        print("CUDA not available; aborting GPU video benchmark.")
        sys.exit(2)

    ffmpeg_bin = resolve_ffmpeg_binary()
    if not ffmpeg_bin:
        print("FFmpeg not available; aborting.")
        sys.exit(2)

    manager = ModelManager(MODELS_DIR)
    free0, total0 = torch.cuda.mem_get_info(0)
    print(
        f"GPU: {torch.cuda.get_device_name(0)} | Free VRAM: {free0 // (1024*1024)}/{total0 // (1024*1024)} MiB"
    )

    cases = [
        {
            "label": "landscape_16x9_mp4_24fps_cut",
            "filename": "land_1280x720_24fps.mp4",
            "width": 1280,
            "height": 720,
            "fps": 24,
            "duration": 2.0,
            "fps_mode": "original",
            "model_id": "depth-anything/DA3-SMALL",
            "process_res": 504,
            "with_audio": True,
            "with_scene_cut": True,
            "vcodec": "libx264",
        },
        {
            "label": "portrait_9x16_webm_30fps",
            "filename": "port_720x1280_30fps.webm",
            "width": 720,
            "height": 1280,
            "fps": 30,
            "duration": 1.5,
            "fps_mode": "original",
            "model_id": "depth-anything/DA3-SMALL",
            "process_res": 504,
            "with_audio": False,
            "with_scene_cut": False,
            "vcodec": "libvpx-vp9",
        },
        {
            "label": "classic_4x3_mov_15fps",
            "filename": "classic_640x480_15fps.mov",
            "width": 640,
            "height": 480,
            "fps": 15,
            "duration": 2.0,
            "fps_mode": "original",
            "model_id": "depth-anything/DA3-SMALL",
            "process_res": 504,
            "with_audio": False,
            "with_scene_cut": False,
            "vcodec": "libx264",
        },
        {
            "label": "landscape_reduced_30_to_15fps",
            "filename": "land_1280x720_30fps.mp4",
            "width": 1280,
            "height": 720,
            "fps": 30,
            "duration": 2.0,
            "fps_mode": "15",
            "model_id": "depth-anything/DA3-SMALL",
            "process_res": 504,
            "with_audio": True,
            "with_scene_cut": False,
            "vcodec": "libx264",
        },
    ]

    results: list[dict[str, Any]] = []

    with tempfile.TemporaryDirectory() as tmp:
        tmp_root = Path(tmp)
        clips_dir = tmp_root / "clips"
        cache_dir = tmp_root / "depth_cache"
        temp_dir = tmp_root / "temp"
        exports_dir = tmp_root / "exports"
        clips_dir.mkdir(parents=True, exist_ok=True)

        # Warm DA3-SMALL once before timed video runs
        import numpy as np

        manager.predict_image(
            np.zeros((360, 640, 3), dtype=np.uint8),
            model_id="depth-anything/DA3-SMALL",
            process_res=504,
            requested_device="cuda",
        )
        alloc_after_warmup = int(torch.cuda.memory_allocated(0) // (1024 * 1024))

        for case in cases:
            clip_path = clips_dir / case["filename"]
            _make_test_clip(
                ffmpeg_bin,
                clip_path,
                width=case["width"],
                height=case["height"],
                fps=case["fps"],
                duration=case["duration"],
                with_audio=case["with_audio"],
                with_scene_cut=case["with_scene_cut"],
                vcodec=case["vcodec"],
            )
            src_meta = probe_and_validate_video(clip_path)

            torch.cuda.reset_peak_memory_stats(0)
            alloc_before_clip = int(torch.cuda.memory_allocated(0) // (1024 * 1024))
            job_id = str(uuid.uuid4())
            depth_id = str(uuid.uuid4())
            project_id = "bench_proj"

            t0 = time.perf_counter()
            art = run_streaming_video_depth_pipeline(
                source_video_path=clip_path,
                depth_cache_dir=cache_dir,
                temp_dir=temp_dir,
                project_id=project_id,
                depth_id=depth_id,
                job_id=job_id,
                model_manager=manager,
                model_id=case["model_id"],
                process_res=case["process_res"],
                requested_device="cuda",
                fps_mode=case["fps_mode"],
                stabilization_mode="stabilized",
                temporal_smoothing=0.25,
            )
            wall_ms = int(round((time.perf_counter() - t0) * 1000))
            alloc_after_clip = int(torch.cuda.memory_allocated(0) // (1024 * 1024))
            peak_alloc = int(torch.cuda.max_memory_allocated(0) // (1024 * 1024))
            peak_res = int(torch.cuda.max_memory_reserved(0) // (1024 * 1024))
            free_b, _ = torch.cuda.mem_get_info(0)

            # Verify preview & full export duration + audio sync
            stab_prev_meta = probe_and_validate_video(cache_dir / art.preview_stab_video_key)
            exp = render_video_export_file(
                exports_dir=exports_dir,
                depth_cache_dir=cache_dir,
                project_id=project_id,
                project_name=case["label"],
                source_video_path=clip_path,
                frames_dir_key=art.frames_dir_key,
                adjustments=DepthAdjustmentParams(colormap="inferno"),
                export_format="mp4_h264",
                layout="side_by_side",
                output_mode="stabilized",
                preserve_audio=True,
            )
            exp_meta = probe_and_validate_video(exports_dir / exp.storage_key)
            temp_cleaned = not (temp_dir / job_id).exists()

            per_frame_infer_ms = round(art.total_inference_ms / max(1, art.frame_count), 1)
            effective_throughput_fps = round((art.frame_count * 1000.0) / max(1, wall_ms), 2)

            rec = {
                "case": case["label"],
                "container": Path(case["filename"]).suffix.lstrip("."),
                "source_dims": f"{src_meta.width}x{src_meta.height}",
                "source_fps": src_meta.fps,
                "fps_mode": case["fps_mode"],
                "effective_fps": art.effective_fps,
                "frames_processed": art.frame_count,
                "source_duration_s": src_meta.duration_seconds,
                "preview_duration_s": stab_prev_meta.duration_seconds,
                "export_duration_s": exp_meta.duration_seconds,
                "export_dims": f"{exp_meta.width}x{exp_meta.height}",
                "audio_preserved": exp_meta.has_audio == src_meta.has_audio,
                "scene_cuts_detected": art.scene_cut_frames,
                "temp_dir_cleaned": temp_cleaned,
                "wall_total_ms": wall_ms,
                "mean_da3_infer_ms_per_frame": per_frame_infer_ms,
                "pipeline_throughput_fps": effective_throughput_fps,
                "allocated_mb_before": alloc_before_clip,
                "allocated_mb_after": alloc_after_clip,
                "peak_allocated_mb": peak_alloc,
                "peak_reserved_mb": peak_res,
                "free_vram_mb": int(free_b // (1024 * 1024)),
            }
            results.append(rec)
            print(
                f"[{rec['case']}] {rec['source_dims']} @ {rec['effective_fps']}fps ({rec['frames_processed']}f) | "
                f"wall={wall_ms}ms ({effective_throughput_fps} fps, DA3={per_frame_infer_ms}ms/f) | "
                f"dur src={rec['source_duration_s']}s exp={rec['export_duration_s']}s | "
                f"alloc {alloc_before_clip}->{alloc_after_clip} MiB (peak {peak_alloc}/{peak_res} MiB) | "
                f"cuts={art.scene_cut_frames} | audio_ok={rec['audio_preserved']}"
            )

    manager.unload_model()
    free_final, _ = torch.cuda.mem_get_info(0)
    summary = {
        "timestamp_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "gpu": torch.cuda.get_device_name(0),
        "torch": torch.__version__,
        "python": platform.python_version(),
        "resident_model_mb_after_warmup": alloc_after_warmup,
        "free_vram_mb_after_unload": int(free_final // (1024 * 1024)),
        "cases": results,
    }
    out_file = REPO_ROOT / "docs" / "benchmarks" / "video_gpu_benchmark_latest.json"
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"\nWrote video benchmark summary to {out_file}")


if __name__ == "__main__":
    main()
