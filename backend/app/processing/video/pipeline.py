"""Domain 6 — Incremental FFmpeg Streaming Video Depth Pipeline.

Architecture & Resource Guarantees:
- Default model/resolution: `depth-anything/DA3-SMALL` at `504px`, sequential `batch_size = 1`.
- Incremental frame decoding: Reads one RGB24 frame at a time from an FFmpeg stdout pipe
  (never buffers an entire video in RAM or VRAM).
- Supports `original` FPS and reduced FPS modes (`24fps`, `15fps`, `12fps`).
- Explicit VFR -> CFR conversion: Uses FFmpeg `-fps_mode cfr -vf fps=<effective_fps>` so
  frame `k` maps deterministically to `trim_start + k / effective_fps`, preserving wall-clock
  duration and synchronization.
- Bounded intermediate storage (`<project_id>/<depth_id>_frames/`): Saves per-frame 16-bit
  grayscale inverse-depth PNGs + downsampled luma thumbnails + `manifest.json` so recoloring,
  switching between `stabilized` and `raw` output, and exporting never rerun DA3.
- Encodes lightweight grayscale H.264 preview videos (`_preview_stab.mp4` and `_preview_raw.mp4`)
  for responsive 60 FPS browser timeline scrubbing and live 2D Canvas LUT grading.
"""

from __future__ import annotations

import gc
import json
import shutil
import subprocess
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

from app.core.runtime import resolve_ffmpeg_binary
from app.inference.manager import (
    InferenceCancelledError,
    InferenceError,
    ModelManager,
)
from app.inference.registry import DEFAULT_VIDEO_MODEL_ID
from app.processing.image.pipeline import sanitize_predicted_depth, write_png_uint16
from app.processing.video.ffprobe_io import probe_and_validate_video
from app.processing.video.stabilizer import (
    TemporalDepthStabilizer,
    TemporalStabilizationConfig,
    compute_luma_thumb,
)

SUPPORTED_FPS_MODES = frozenset({"original", "24", "15", "12"})
MAX_PREVIEW_DIM = 720
MAX_INTERMEDIATE_DIM = 896


class VideoPipelineError(Exception):
    """Structured video depth processing failure."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class ProcessedVideoDepthArtifacts:
    frames_dir_key: str
    manifest_key: str
    preview_stab_video_key: str
    preview_raw_video_key: str
    poster_gray8_key: str
    strip_key: str | None
    orig_width: int
    orig_height: int
    frame_count: int
    effective_fps: float
    duration_seconds: float
    trim_start: float
    trim_end: float
    was_vfr_converted: bool
    scene_cut_frames: list[int]
    total_inference_ms: int
    vram_peak_mb: int | None


def _even_dim(val: int, minimum: int = 2) -> int:
    v = max(minimum, int(round(val)))
    return v - (v % 2) if v % 2 != 0 else v


def compute_scaled_even_dims(width: int, height: int, max_dim: int) -> tuple[int, int]:
    """Scale `(width, height)` down to `<= max_dim` preserving aspect ratio with even dims."""
    longest = max(width, height)
    if longest <= max_dim:
        return _even_dim(width), _even_dim(height)
    scale = max_dim / float(longest)
    return _even_dim(int(round(width * scale))), _even_dim(int(round(height * scale)))


def resolve_effective_fps(source_fps: float, fps_mode: str) -> float:
    """Resolve target processing CFR frame rate without upsampling lower-FPS sources."""
    clean_src = max(1.0, min(60.0, float(source_fps)))
    mode = fps_mode.lower().replace("fps", "").strip()
    if mode == "24":
        return round(min(clean_src, 24.0), 3)
    if mode == "15":
        return round(min(clean_src, 15.0), 3)
    if mode == "12":
        return round(min(clean_src, 12.0), 3)
    return round(clean_src, 3)


def terminate_ffmpeg_process(proc: subprocess.Popen[bytes] | None) -> None:
    """Safely close pipes and terminate/kill an FFmpeg child process."""
    if proc is None:
        return
    for stream in (proc.stdin, proc.stdout, proc.stderr):
        if stream is not None:
            try:
                stream.close()
            except Exception:
                pass
    if proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=2.0)
        except Exception:
            try:
                proc.kill()
                proc.wait(timeout=1.0)
            except Exception:
                pass


def _open_h264_gray_preview_writer(
    ffmpeg_bin: str,
    out_path: Path,
    width: int,
    height: int,
    fps: float,
) -> subprocess.Popen[bytes]:
    """Open an FFmpeg stdin pipe encoding single-channel gray8 frames to fast-scrub H.264 MP4."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    gop = max(2, min(12, int(round(fps / 2.0))))
    cmd = [
        ffmpeg_bin,
        "-nostdin",
        "-y",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "-s",
        f"{width}x{height}",
        "-r",
        f"{fps:.4f}",
        "-i",
        "pipe:0",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "19",
        "-g",
        str(gop),
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(out_path),
    ]
    return subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )


def _close_h264_writer_cleanly(proc: subprocess.Popen[bytes] | None, label: str) -> None:
    if proc is None:
        return
    if proc.stdin is not None:
        try:
            proc.stdin.flush()
            proc.stdin.close()
        except Exception:
            pass
        proc.stdin = None
    stderr_bytes = b""
    if proc.stderr is not None:
        try:
            stderr_bytes = proc.stderr.read()
            proc.stderr.close()
        except Exception:
            pass
        proc.stderr = None
    rc = proc.wait(timeout=20)
    if rc != 0:
        detail = stderr_bytes.decode("utf-8", errors="replace").strip()[:240]
        raise VideoPipelineError(
            "VIDEO_ENCODE_FAILED",
            f"FFmpeg failed while finalizing {label}: {detail}",
        )


def run_streaming_video_depth_pipeline(
    *,
    source_video_path: Path,
    depth_cache_dir: Path,
    temp_dir: Path,
    project_id: str,
    depth_id: str,
    job_id: str,
    model_manager: ModelManager,
    model_id: str = DEFAULT_VIDEO_MODEL_ID,
    process_res: int = 504,
    requested_device: str = "cuda",
    fps_mode: str = "original",
    stabilization_mode: str = "stabilized",
    temporal_smoothing: float = 0.25,
    percentile_low: float = 1.0,
    percentile_high: float = 99.0,
    scene_cut_threshold: float = 0.28,
    trim_start: float = 0.0,
    trim_end: float | None = None,
    max_duration_seconds: float = 60.0,
    on_stage: Callable[[str], None] | None = None,
    on_frame_progress: Callable[[int, int], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> ProcessedVideoDepthArtifacts:
    """Stream video frames sequentially (batch_size=1), stabilize, and store intermediate cache."""
    ffmpeg_bin = resolve_ffmpeg_binary()
    if not ffmpeg_bin:
        raise VideoPipelineError(
            "FFMPEG_UNAVAILABLE",
            "FFmpeg binary is required for video depth processing.",
        )

    if on_stage:
        on_stage("validating_input")

    meta = probe_and_validate_video(
        source_video_path,
        max_duration_seconds=max_duration_seconds,
    )

    safe_trim_start = max(0.0, float(trim_start))
    safe_trim_end = (
        min(meta.duration_seconds, float(trim_end))
        if (trim_end is not None and trim_end > 0.0)
        else meta.duration_seconds
    )
    if safe_trim_end - safe_trim_start < 0.08:
        raise VideoPipelineError(
            "VALIDATION_ERROR",
            "Selected trim range is too short (< 0.08s).",
        )
    clip_duration = safe_trim_end - safe_trim_start
    if clip_duration > max_duration_seconds + 0.05:
        raise VideoPipelineError(
            "VIDEO_TOO_LONG",
            f"Video segment ({clip_duration:.1f}s) exceeds {int(max_duration_seconds)}s maximum.",
        )

    effective_fps = resolve_effective_fps(meta.fps, fps_mode)
    expected_frames = max(1, int(round(clip_duration * effective_fps)))

    # Decode dimensions: cap high-res 4K inputs cleanly while exceeding process_res
    decode_max = max(960, min(1440, process_res * 2))
    dec_w, dec_h = compute_scaled_even_dims(meta.width, meta.height, decode_max)
    inter_w, inter_h = compute_scaled_even_dims(meta.width, meta.height, MAX_INTERMEDIATE_DIM)
    prev_w, prev_h = compute_scaled_even_dims(meta.width, meta.height, MAX_PREVIEW_DIM)

    was_vfr_converted = bool(meta.is_vfr or abs(effective_fps - meta.fps) > 0.05)

    job_temp_dir = (temp_dir / job_id).resolve()
    proj_cache_dir = (depth_cache_dir / project_id).resolve()
    frames_rel_key = f"{project_id}/{depth_id}_frames"
    frames_dir = (depth_cache_dir / frames_rel_key).resolve()

    preview_stab_rel = f"{project_id}/{depth_id}_preview_stab.mp4"
    preview_raw_rel = f"{project_id}/{depth_id}_preview_raw.mp4"
    poster_rel = f"{project_id}/{depth_id}_gray8.png"
    strip_rel = f"{project_id}/{depth_id}_strip.jpg"
    manifest_rel = f"{frames_rel_key}/manifest.json"

    decoder_proc: subprocess.Popen[bytes] | None = None
    stab_writer: subprocess.Popen[bytes] | None = None
    raw_writer: subprocess.Popen[bytes] | None = None

    def _cleanup_incomplete() -> None:
        shutil.rmtree(job_temp_dir, ignore_errors=True)
        shutil.rmtree(frames_dir, ignore_errors=True)
        for p in proj_cache_dir.glob(f"{depth_id}*"):
            if p.is_dir():
                shutil.rmtree(p, ignore_errors=True)
            else:
                p.unlink(missing_ok=True)

    try:
        job_temp_dir.mkdir(parents=True, exist_ok=True)
        frames_dir.mkdir(parents=True, exist_ok=True)

        if is_cancelled and is_cancelled():
            raise InferenceCancelledError()

        # Pre-validate model/device & warm checkpoint before opening long FFmpeg pipes
        model_manager.validate_inference_params(
            model_id=model_id,
            process_res=process_res,
            requested_device=requested_device,
        )

        # Launch incremental CFR RGB24 FFmpeg decoder pipe
        decode_cmd = [
            ffmpeg_bin,
            "-nostdin",
            "-v",
            "error",
            "-ss",
            f"{safe_trim_start:.4f}",
            "-t",
            f"{clip_duration:.4f}",
            "-i",
            str(source_video_path),
            "-map",
            "0:v:0",
            "-vf",
            f"fps={effective_fps:.4f},scale={dec_w}:{dec_h}:flags=bicubic,format=rgb24",
            "-fps_mode",
            "cfr",
            "-f",
            "rawvideo",
            "pipe:1",
        ]
        decoder_proc = subprocess.Popen(
            decode_cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

        stab_writer = _open_h264_gray_preview_writer(
            ffmpeg_bin, depth_cache_dir / preview_stab_rel, prev_w, prev_h, effective_fps
        )
        raw_writer = _open_h264_gray_preview_writer(
            ffmpeg_bin, depth_cache_dir / preview_raw_rel, prev_w, prev_h, effective_fps
        )

        stabilizer = TemporalDepthStabilizer(
            TemporalStabilizationConfig(
                enabled=True,
                percentile_low=percentile_low,
                percentile_high=percentile_high,
                scene_cut_threshold=scene_cut_threshold,
                enable_scale_shift=True,
                temporal_smoothing=temporal_smoothing,
            )
        )

        frame_byte_len = dec_w * dec_h * 3
        processed_count = 0
        total_infer_ms = 0
        vram_peak_mb: int | None = None
        frame_ranges: list[list[float]] = []
        luma_thumbs: list[np.ndarray] = []
        scene_cuts: list[int] = []
        strip_samples: list[np.ndarray] = []
        poster_saved = False

        assert decoder_proc.stdout is not None
        assert stab_writer.stdin is not None
        assert raw_writer.stdin is not None

        while True:
            if is_cancelled and is_cancelled():
                raise InferenceCancelledError()

            buf = decoder_proc.stdout.read(frame_byte_len)
            if not buf or len(buf) < frame_byte_len:
                break

            rgb_frame = np.frombuffer(buf, dtype=np.uint8).reshape((dec_h, dec_w, 3)).copy()
            luma_thumb = compute_luma_thumb(rgb_frame)

            pred = model_manager.predict_image(
                rgb_frame,
                model_id=model_id,
                process_res=process_res,
                requested_device=requested_device,
                on_stage=(
                    (lambda stg: on_stage(stg))
                    if (on_stage and processed_count == 0)
                    else None
                ),
                is_cancelled=is_cancelled,
            )

            if processed_count == 0 and on_stage:
                on_stage("inferring_frames")

            total_infer_ms += pred.inference_ms
            if pred.vram_allocated_peak_mb is not None:
                vram_peak_mb = max(vram_peak_mb or 0, pred.vram_allocated_peak_mb)

            sanitized_z, _, _ = sanitize_predicted_depth(pred.depth_f32)
            inv_z = 1.0 / np.maximum(sanitized_z, 1e-6)
            if pred.sky_mask is not None and pred.sky_mask.shape == inv_z.shape:
                non_sky = ~pred.sky_mask
                if np.any(pred.sky_mask) and np.any(non_sky):
                    inv_z[pred.sky_mask] = float(np.min(inv_z[non_sky]))

            if inv_z.shape[1] != inter_w or inv_z.shape[0] != inter_h:
                inv_z_inter = cv2.resize(
                    inv_z.astype(np.float32, copy=False),
                    (inter_w, inter_h),
                    interpolation=cv2.INTER_CUBIC,
                )
            else:
                inv_z_inter = inv_z.astype(np.float32, copy=False)

            # Persist lossless 16-bit raw inverse-depth frame + min/max scale factors for recoloring/export
            f_min = float(np.min(inv_z_inter))
            f_max = float(np.max(inv_z_inter))
            f_span = max(f_max - f_min, 1e-8)
            u16_raw = np.round(np.clip((inv_z_inter - f_min) / f_span, 0.0, 1.0) * 65535.0).astype(
                np.uint16
            )
            write_png_uint16(frames_dir / f"frame_{processed_count:05d}.png", u16_raw)
            frame_ranges.append([round(f_min, 7), round(f_max, 7)])
            luma_thumbs.append(np.round(luma_thumb * 255.0).astype(np.uint8))

            raw_norm_01, stab_norm_01, stab_info = stabilizer.process_frame(
                luma_thumb, inv_z_inter
            )
            if stab_info.scene_cut:
                scene_cuts.append(processed_count)

            # Write preview frames (stabilized & raw) to FFmpeg H.264 pipes
            stab_prev = (
                cv2.resize(stab_norm_01, (prev_w, prev_h), interpolation=cv2.INTER_AREA)
                if (inter_w != prev_w or inter_h != prev_h)
                else stab_norm_01
            )
            raw_prev = (
                cv2.resize(raw_norm_01, (prev_w, prev_h), interpolation=cv2.INTER_AREA)
                if (inter_w != prev_w or inter_h != prev_h)
                else raw_norm_01
            )
            stab_u8 = np.round(np.clip(stab_prev, 0.0, 1.0) * 255.0).astype(np.uint8)
            raw_u8 = np.round(np.clip(raw_prev, 0.0, 1.0) * 255.0).astype(np.uint8)

            stab_writer.stdin.write(stab_u8.tobytes())
            raw_writer.stdin.write(raw_u8.tobytes())

            active_u8 = raw_u8 if stabilization_mode == "raw" else stab_u8
            if not poster_saved:
                Image.fromarray(active_u8).save(depth_cache_dir / poster_rel, format="PNG")
                poster_saved = True

            # Collect up to 24 evenly spaced candidates for the D1 Depth filmstrip
            strip_stride = max(1, expected_frames // 12)
            if processed_count % strip_stride == 0 and len(strip_samples) < 14:
                tile_h = 84
                tile_w = max(24, int(round(tile_h * (prev_w / max(1, prev_h)))))
                strip_samples.append(
                    cv2.resize(active_u8, (tile_w, tile_h), interpolation=cv2.INTER_AREA)
                )

            processed_count += 1
            if on_frame_progress:
                on_frame_progress(processed_count, max(processed_count, expected_frames))

            # Release frame locals & prevent cross-frame Python/CUDA reference retention
            del rgb_frame, pred, sanitized_z, inv_z, inv_z_inter, u16_raw
            if processed_count % 25 == 0:
                gc.collect()

        # Check decoder exit status
        dec_stderr = b""
        if decoder_proc.stderr is not None:
            dec_stderr = decoder_proc.stderr.read()
        dec_rc = decoder_proc.wait(timeout=10)
        decoder_proc = None

        if processed_count == 0:
            detail = dec_stderr.decode("utf-8", errors="replace").strip()[:200]
            raise VideoPipelineError(
                "VALIDATION_ERROR",
                f"No video frames could be decoded from source clip. {detail}",
            )
        if dec_rc != 0 and processed_count < max(1, expected_frames // 2):
            detail = dec_stderr.decode("utf-8", errors="replace").strip()[:200]
            raise VideoPipelineError(
                "VIDEO_DECODE_FAILED",
                f"FFmpeg decode stream interrupted: {detail}",
            )

        if on_stage:
            on_stage("encoding_preview")

        _close_h264_writer_cleanly(stab_writer, "stabilized depth preview")
        stab_writer = None
        _close_h264_writer_cleanly(raw_writer, "raw depth preview")
        raw_writer = None

        # Write timeline depth thumbnail strip
        final_strip_key: str | None = None
        if strip_samples:
            chosen = strip_samples[:10]
            strip_arr = np.concatenate(chosen, axis=1)
            Image.fromarray(strip_arr).save(
                depth_cache_dir / strip_rel, format="JPEG", quality=85
            )
            final_strip_key = strip_rel

        # Save downsampled luma thumbnails + manifest for instant re-export without DA3
        np.save(frames_dir / "luma_thumbs.npy", np.stack(luma_thumbs, axis=0))
        actual_duration = round(processed_count / effective_fps, 3)

        manifest_data: dict[str, Any] = {
            "version": 1,
            "project_id": project_id,
            "depth_id": depth_id,
            "model_id": model_id,
            "process_res": process_res,
            "orig_width": meta.width,
            "orig_height": meta.height,
            "intermediate_width": inter_w,
            "intermediate_height": inter_h,
            "preview_width": prev_w,
            "preview_height": prev_h,
            "frame_count": processed_count,
            "source_fps": meta.fps,
            "effective_fps": effective_fps,
            "fps_mode": fps_mode,
            "duration_seconds": actual_duration,
            "trim_start": round(safe_trim_start, 4),
            "trim_end": round(safe_trim_end, 4),
            "source_is_vfr": meta.is_vfr,
            "was_vfr_converted": was_vfr_converted,
            "has_audio": meta.has_audio,
            "stabilization_mode_default": stabilization_mode,
            "temporal_smoothing_default": temporal_smoothing,
            "percentile_low": percentile_low,
            "percentile_high": percentile_high,
            "scene_cut_threshold": scene_cut_threshold,
            "scene_cut_frames": scene_cuts,
            "frame_inv_z_ranges": frame_ranges,
        }
        (depth_cache_dir / manifest_rel).write_text(
            json.dumps(manifest_data, indent=2), encoding="utf-8"
        )

        shutil.rmtree(job_temp_dir, ignore_errors=True)

        return ProcessedVideoDepthArtifacts(
            frames_dir_key=frames_rel_key,
            manifest_key=manifest_rel,
            preview_stab_video_key=preview_stab_rel,
            preview_raw_video_key=preview_raw_rel,
            poster_gray8_key=poster_rel,
            strip_key=final_strip_key,
            orig_width=meta.width,
            orig_height=meta.height,
            frame_count=processed_count,
            effective_fps=effective_fps,
            duration_seconds=actual_duration,
            trim_start=round(safe_trim_start, 4),
            trim_end=round(safe_trim_end, 4),
            was_vfr_converted=was_vfr_converted,
            scene_cut_frames=scene_cuts,
            total_inference_ms=total_infer_ms,
            vram_peak_mb=vram_peak_mb,
        )

    except (InferenceCancelledError, InferenceError, VideoPipelineError):
        terminate_ffmpeg_process(decoder_proc)
        terminate_ffmpeg_process(stab_writer)
        terminate_ffmpeg_process(raw_writer)
        _cleanup_incomplete()
        raise
    except Exception as exc:
        terminate_ffmpeg_process(decoder_proc)
        terminate_ffmpeg_process(stab_writer)
        terminate_ffmpeg_process(raw_writer)
        _cleanup_incomplete()
        raise VideoPipelineError(
            "INTERNAL_ERROR",
            f"Unexpected video depth pipeline error: {exc}",
        ) from exc
    finally:
        terminate_ffmpeg_process(decoder_proc)
        terminate_ffmpeg_process(stab_writer)
        terminate_ffmpeg_process(raw_writer)
