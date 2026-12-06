"""Domain 7 — Deterministic Video Depth Exporter (MP4 H.264, WebM VP9, PNG Sequence ZIP).

Reads cached 16-bit intermediate inverse-depth frames (`<depth_id>_frames/`) and applies:
- Either `stabilized` (scene-aware scale-shift + motion-gated EMA) OR `raw` (unstabilized)
  temporal normalization,
- Custom or original output resolution (even-aligned), FPS selection, quality / CRF controls,
  optional sub-trim range within the cached sequence, and optional original audio passthrough,
- The shared 7-step visual grading + 256-stop LUT colormap (`luts.py`),
- Determinate frame-level progress callbacks and cooperative cancellation (terminating FFmpeg
  subprocesses and deleting partial export files cleanly),
without rerunning Depth Anything 3 inference.
"""

from __future__ import annotations

import json
import subprocess
import uuid
import zipfile
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import cv2
import numpy as np
from PIL import Image

from app.core.runtime import resolve_ffmpeg_binary
from app.exports.image_exporter import (
    RELATIVE_DEPTH_SCIENTIFIC_NOTICE,
    _slugify_name,
    sanitize_output_filename,
)
from app.processing.image.luts import DepthAdjustmentParams, render_adjusted_rgb_8bit
from app.processing.video.pipeline import (
    VideoPipelineError,
    compute_scaled_even_dims,
    terminate_ffmpeg_process,
)
from app.processing.video.stabilizer import (
    TemporalDepthStabilizer,
    TemporalStabilizationConfig,
)

VideoExportFormat = Literal["mp4_h264", "webm_vp9", "png_sequence_zip"]
VideoExportLayout = Literal["depth_only", "side_by_side"]
VideoOutputMode = Literal["stabilized", "raw"]
VideoQualityPreset = Literal["high", "balanced", "compact"]

ALL_VIDEO_EXPORT_FORMATS: set[str] = {"mp4_h264", "webm_vp9", "png_sequence_zip"}

H264_CRF_BY_QUALITY: dict[str, int] = {
    "high": 16,
    "balanced": 20,
    "compact": 26,
}
VP9_CRF_BY_QUALITY: dict[str, int] = {
    "high": 22,
    "balanced": 28,
    "compact": 35,
}


class VideoExportCancelledError(Exception):
    """Raised when a running video export job is cooperatively cancelled by the user."""


@dataclass(frozen=True)
class RenderedVideoExport:
    export_id: str
    storage_key: str
    filename: str
    mime_type: str
    file_size_bytes: int
    width: int
    height: int
    frame_count: int
    fps: float
    duration_seconds: float
    thumbnail_key: str | None
    metadata_key: str | None
    metadata_dict: dict[str, Any]


def _make_even(value: int, minimum: int = 2) -> int:
    v = max(minimum, int(value))
    return v - (v % 2) if v > minimum else minimum


def _write_video_export_thumbnail(
    thumbnails_dir: Path | None,
    export_id: str,
    poster_rgb: np.ndarray | None,
    max_edge: int = 480,
) -> str | None:
    if thumbnails_dir is None or poster_rgb is None:
        return None
    try:
        h, w = poster_rgb.shape[:2]
        scale = min(1.0, float(max_edge) / float(max(w, h)))
        if scale < 1.0:
            resized = cv2.resize(
                poster_rgb,
                (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                interpolation=cv2.INTER_AREA,
            )
        else:
            resized = poster_rgb
        rel_key = f"exports/{export_id}.jpg"
        dest = (thumbnails_dir / rel_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(resized).convert("RGB").save(dest, format="JPEG", quality=85, optimize=True)
        return rel_key
    except Exception:
        return None


def resolve_video_export_plan(
    *,
    manifest: dict[str, Any],
    layout: VideoExportLayout = "depth_only",
    target_width: int | None = None,
    target_height: int | None = None,
    target_fps: float | None = None,
    export_trim_start: float | None = None,
    export_trim_end: float | None = None,
) -> dict[str, Any]:
    """Compute exact output dimensions, FPS, trim window, and cached-frame index schedule."""
    cached_frame_count = max(1, int(manifest["frame_count"]))
    cached_fps = max(1.0, float(manifest["effective_fps"]))
    orig_w = int(manifest["orig_width"])
    orig_h = int(manifest["orig_height"])
    cache_t0 = float(manifest.get("trim_start", 0.0))
    raw_cache_t1 = float(manifest.get("trim_end", 0.0))
    cache_dur = (
        max(0.05, raw_cache_t1 - cache_t0)
        if raw_cache_t1 > cache_t0
        else (cached_frame_count / cached_fps)
    )
    cache_t1 = cache_t0 + cache_dur

    req_t0 = cache_t0 if export_trim_start is None else max(cache_t0, float(export_trim_start))
    req_t1 = (
        cache_t1
        if (export_trim_end is None or export_trim_end <= 0)
        else min(cache_t1, float(export_trim_end))
    )
    if req_t1 <= req_t0 + 0.02:
        raise VideoPipelineError(
            "VALIDATION_ERROR",
            f"Export trim range ({req_t0:.2f}s–{req_t1:.2f}s) does not overlap cached depth range ({cache_t0:.2f}s–{cache_t1:.2f}s).",
        )

    rel_t0 = max(0.0, req_t0 - cache_t0)
    rel_t1 = min(cache_dur, req_t1 - cache_t0)
    export_dur = max(1.0 / cached_fps, rel_t1 - rel_t0)

    out_fps = (
        min(cached_fps, max(1.0, float(target_fps)))
        if (target_fps is not None and target_fps > 0)
        else cached_fps
    )

    if target_width and target_height and target_width > 0 and target_height > 0:
        if target_width > 4096 or target_height > 4096:
            raise VideoPipelineError(
                "VALIDATION_ERROR",
                "Custom video export resolution cannot exceed 4096px.",
            )
        out_single_w = _make_even(target_width)
        out_single_h = _make_even(target_height)
    elif target_width and target_width > 0:
        scale = float(target_width) / float(max(1, orig_w))
        out_single_w = _make_even(target_width)
        out_single_h = _make_even(int(round(orig_h * scale)))
    elif target_height and target_height > 0:
        scale = float(target_height) / float(max(1, orig_h))
        out_single_w = _make_even(int(round(orig_w * scale)))
        out_single_h = _make_even(target_height)
    else:
        out_single_w, out_single_h = compute_scaled_even_dims(orig_w, orig_h, max(orig_w, orig_h))

    final_w = out_single_w * 2 if layout == "side_by_side" else out_single_w
    final_h = out_single_h

    # Map each output frame index `k` to a monotonic cached frame index `0 .. cached_frame_count - 1`
    if abs(out_fps - cached_fps) < 1e-3 and rel_t0 <= 1e-3 and abs(rel_t1 - cache_dur) <= (1.5 / cached_fps):
        frame_schedule = list(range(cached_frame_count))
    else:
        out_count = max(1, int(round(export_dur * out_fps)))
        frame_schedule = []
        for k in range(out_count):
            t_rel = rel_t0 + (k / out_fps)
            c_idx = int(round(t_rel * cached_fps))
            c_idx = max(0, min(cached_frame_count - 1, c_idx))
            frame_schedule.append(c_idx)

    return {
        "orig_w": orig_w,
        "orig_h": orig_h,
        "out_single_w": out_single_w,
        "out_single_h": out_single_h,
        "final_w": final_w,
        "final_h": final_h,
        "cached_fps": cached_fps,
        "out_fps": round(out_fps, 4),
        "abs_trim_start": req_t0,
        "abs_trim_end": req_t1,
        "export_dur": round(len(frame_schedule) / out_fps, 4),
        "frame_schedule": frame_schedule,
        "out_frame_count": len(frame_schedule),
        "has_audio": bool(manifest.get("has_audio", False)),
    }


def render_video_export_file(
    *,
    exports_dir: Path,
    depth_cache_dir: Path,
    thumbnails_dir: Path | None = None,
    project_id: str,
    project_name: str,
    source_video_path: Path,
    frames_dir_key: str,
    adjustments: DepthAdjustmentParams,
    export_format: VideoExportFormat = "mp4_h264",
    layout: VideoExportLayout = "depth_only",
    output_mode: VideoOutputMode = "stabilized",
    temporal_smoothing: float = 0.25,
    preserve_audio: bool = True,
    quality_preset: VideoQualityPreset = "balanced",
    crf: int | None = None,
    target_width: int | None = None,
    target_height: int | None = None,
    target_fps: float | None = None,
    export_trim_start: float | None = None,
    export_trim_end: float | None = None,
    output_filename: str | None = None,
    include_metadata_json: bool = False,
    model_metadata: dict[str, Any] | None = None,
    on_frame_progress: Callable[[int, int], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> RenderedVideoExport:
    """Render full-resolution or custom-spec depth video / PNG ZIP without rerunning DA3."""
    if export_format not in ALL_VIDEO_EXPORT_FORMATS:
        raise VideoPipelineError(
            "VALIDATION_ERROR",
            f"Unsupported video export format '{export_format}'.",
        )

    ffmpeg_bin = resolve_ffmpeg_binary()
    if not ffmpeg_bin and export_format != "png_sequence_zip":
        raise VideoPipelineError(
            "FFMPEG_UNAVAILABLE",
            "FFmpeg is required to encode MP4/WebM video exports.",
        )

    frames_dir = (depth_cache_dir / frames_dir_key).resolve()
    manifest_path = frames_dir / "manifest.json"
    luma_path = frames_dir / "luma_thumbs.npy"
    if not manifest_path.is_file():
        raise VideoPipelineError(
            "DEPTH_RESULT_NOT_FOUND",
            "Cached intermediate video depth frames are missing. Run video depth inference first.",
        )

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    cached_frame_count = int(manifest["frame_count"])
    inv_z_ranges: list[list[float]] = manifest["frame_inv_z_ranges"]
    scene_thresh = float(manifest.get("scene_cut_threshold", 0.28))

    plan = resolve_video_export_plan(
        manifest=manifest,
        layout=layout,
        target_width=target_width,
        target_height=target_height,
        target_fps=target_fps,
        export_trim_start=export_trim_start,
        export_trim_end=export_trim_end,
    )
    out_single_w: int = plan["out_single_w"]
    out_single_h: int = plan["out_single_h"]
    final_w: int = plan["final_w"]
    final_h: int = plan["final_h"]
    out_fps: float = plan["out_fps"]
    abs_trim_start: float = plan["abs_trim_start"]
    export_dur: float = plan["export_dur"]
    frame_schedule: list[int] = plan["frame_schedule"]
    out_frame_count: int = plan["out_frame_count"]
    has_audio: bool = plan["has_audio"]

    luma_thumbs = (
        np.load(luma_path).astype(np.float32) / 255.0
        if luma_path.is_file()
        else np.zeros((cached_frame_count, 36, 64), dtype=np.float32)
    )

    stabilizer = TemporalDepthStabilizer(
        TemporalStabilizationConfig(
            enabled=(output_mode == "stabilized"),
            percentile_low=adjustments.percentile_low,
            percentile_high=adjustments.percentile_high,
            scene_cut_threshold=scene_thresh,
            enable_scale_shift=(output_mode == "stabilized"),
            temporal_smoothing=(temporal_smoothing if output_mode == "stabilized" else 0.0),
        )
    )
    post_adj = DepthAdjustmentParams(
        colormap=adjustments.colormap,
        invert=adjustments.invert,
        near_clip=adjustments.near_clip,
        far_clip=adjustments.far_clip,
        gamma=adjustments.gamma,
        contrast=adjustments.contrast,
        brightness=adjustments.brightness,
        percentile_norm=False,
        gaussian_smoothing=adjustments.gaussian_smoothing,
        edge_refinement=adjustments.edge_refinement,
    )

    export_id = str(uuid.uuid4())
    slug = _slugify_name(project_name)
    mode_tag = "raw" if output_mode == "raw" else "stab"
    created_iso = datetime.now(timezone.utc).isoformat()

    resolved_crf: int | None = None
    if export_format == "mp4_h264":
        resolved_crf = (
            max(10, min(40, int(crf)))
            if crf is not None
            else H264_CRF_BY_QUALITY.get(quality_preset, 20)
        )
    elif export_format == "webm_vp9":
        resolved_crf = (
            max(15, min(50, int(crf)))
            if crf is not None
            else VP9_CRF_BY_QUALITY.get(quality_preset, 28)
        )

    metadata_dict: dict[str, Any] = {
        "schema": "zepthify-export-metadata/1.0",
        "export_id": export_id,
        "project_id": project_id,
        "project_name": project_name,
        "export_format": export_format,
        "layout": layout,
        "output_mode": output_mode,
        "quality_preset": quality_preset,
        "crf": resolved_crf,
        "depth_representation": "normalized_visual_depth_video",
        "is_metric_distance": False,
        "units": "relative_uncalibrated",
        "scientific_notice": RELATIVE_DEPTH_SCIENTIFIC_NOTICE,
        "dimensions": {
            "width": final_w,
            "height": final_h,
            "single_pane_width": out_single_w,
            "single_pane_height": out_single_h,
            "source_width": plan["orig_w"],
            "source_height": plan["orig_h"],
        },
        "timing": {
            "fps": out_fps,
            "cached_fps": plan["cached_fps"],
            "frame_count": out_frame_count,
            "duration_seconds": round(out_frame_count / out_fps, 3),
            "trim_start": round(abs_trim_start, 3),
            "trim_end": round(plan["abs_trim_end"], 3),
        },
        "preserve_audio": bool(preserve_audio and has_audio),
        "temporal_smoothing": temporal_smoothing if output_mode == "stabilized" else 0.0,
        "model": model_metadata or {},
        "adjustments_applied": asdict(post_adj),
        "created_at": created_iso,
    }

    src_decoder: subprocess.Popen[bytes] | None = None
    encoder_proc: subprocess.Popen[bytes] | None = None
    dest_path: Path | None = None
    poster_rgb: np.ndarray | None = None
    mid_out_idx = out_frame_count // 2

    # Sequential cache state so stepping/subsampling advances TemporalDepthStabilizer deterministically
    last_stabilized_idx = -1
    last_chosen_01: np.ndarray | None = None

    def _get_depth_01_for_cached_idx(target_c_idx: int) -> np.ndarray:
        nonlocal last_stabilized_idx, last_chosen_01
        if target_c_idx == last_stabilized_idx and last_chosen_01 is not None:
            return last_chosen_01
        start_step = max(0, last_stabilized_idx + 1)
        if last_stabilized_idx < 0 and target_c_idx > 0:
            # Start cleanly from the beginning of the trim window
            start_step = target_c_idx
        chosen: np.ndarray | None = None
        for step_idx in range(start_step, target_c_idx + 1):
            frame_png = frames_dir / f"frame_{step_idx:05d}.png"
            raw_u16 = cv2.imread(str(frame_png), cv2.IMREAD_UNCHANGED)
            if raw_u16 is None:
                raise VideoPipelineError(
                    "DEPTH_RESULT_NOT_FOUND",
                    f"Missing intermediate depth frame {frame_png.name}.",
                )
            f_min, f_max = inv_z_ranges[step_idx]
            inv_z = (raw_u16.astype(np.float32) / 65535.0) * (f_max - f_min) + f_min
            luma_t = (
                luma_thumbs[step_idx]
                if step_idx < luma_thumbs.shape[0]
                else np.zeros((36, 64), dtype=np.float32)
            )
            raw_01, stab_01, _ = stabilizer.process_frame(luma_t, inv_z)
            chosen = raw_01 if output_mode == "raw" else stab_01
            last_stabilized_idx = step_idx
        assert chosen is not None
        last_chosen_01 = chosen
        return chosen

    try:
        if is_cancelled and is_cancelled():
            raise VideoExportCancelledError()

        if layout == "side_by_side":
            if not ffmpeg_bin or not source_video_path.is_file():
                raise VideoPipelineError(
                    "MEDIA_NOT_FOUND",
                    "Original source video is required for side-by-side export.",
                )
            src_decoder = subprocess.Popen(
                [
                    ffmpeg_bin,
                    "-nostdin",
                    "-v",
                    "error",
                    "-ss",
                    f"{abs_trim_start:.4f}",
                    "-t",
                    f"{export_dur:.4f}",
                    "-i",
                    str(source_video_path),
                    "-map",
                    "0:v:0",
                    "-vf",
                    f"fps={out_fps:.4f},scale={out_single_w}:{out_single_h}:flags=bicubic,format=rgb24",
                    "-fps_mode",
                    "cfr",
                    "-f",
                    "rawvideo",
                    "pipe:1",
                ],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            )

        if export_format == "png_sequence_zip":
            storage_key = f"{project_id}/{export_id}.zip"
            dest_path = (exports_dir / storage_key).resolve()
            dest_path.parent.mkdir(parents=True, exist_ok=True)
            default_stem = f"{slug}-depth-{mode_tag}-frames"
            filename = sanitize_output_filename(
                output_filename, default_stem=default_stem, expected_ext=".zip"
            )
            mime = "application/zip"
            metadata_dict["filename"] = filename
            metadata_dict["mime_type"] = mime

            with zipfile.ZipFile(dest_path, mode="w", compression=zipfile.ZIP_STORED) as zf:
                for out_k, cached_idx in enumerate(frame_schedule):
                    if is_cancelled and is_cancelled():
                        raise VideoExportCancelledError()
                    chosen_01 = _get_depth_01_for_cached_idx(cached_idx)
                    rgb_out = _compose_export_frame(
                        chosen_01=chosen_01,
                        post_adj=post_adj,
                        out_single_w=out_single_w,
                        out_single_h=out_single_h,
                        src_decoder=src_decoder,
                    )
                    if out_k == mid_out_idx or poster_rgb is None:
                        poster_rgb = rgb_out
                    is_gray_only = (
                        layout == "depth_only"
                        and post_adj.colormap in ("grayscale", "grayscale-inverted")
                    )
                    to_encode = (
                        rgb_out[:, :, 0]
                        if is_gray_only
                        else cv2.cvtColor(rgb_out, cv2.COLOR_RGB2BGR)
                    )
                    ok, png_bytes = cv2.imencode(".png", to_encode)
                    if not ok:
                        raise VideoPipelineError("EXPORT_ENCODE_FAILED", "PNG frame encode failed.")
                    zf.writestr(f"frame_{out_k + 1:05d}.png", png_bytes.tobytes())
                    if on_frame_progress:
                        on_frame_progress(out_k + 1, out_frame_count)

                zf.writestr("metadata.json", json.dumps(metadata_dict, indent=2))
        else:
            assert ffmpeg_bin is not None
            ext = ".webm" if export_format == "webm_vp9" else ".mp4"
            mime = "video/webm" if ext == ".webm" else "video/mp4"
            storage_key = f"{project_id}/{export_id}{ext}"
            dest_path = (exports_dir / storage_key).resolve()
            dest_path.parent.mkdir(parents=True, exist_ok=True)
            sbs_tag = "-sbs" if layout == "side_by_side" else ""
            default_stem = f"{slug}-depth-{mode_tag}-{adjustments.colormap}{sbs_tag}"
            filename = sanitize_output_filename(
                output_filename, default_stem=default_stem, expected_ext=ext
            )
            metadata_dict["filename"] = filename
            metadata_dict["mime_type"] = mime

            include_audio = preserve_audio and has_audio and source_video_path.is_file()
            cmd: list[str] = [
                ffmpeg_bin,
                "-nostdin",
                "-y",
                "-v",
                "error",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "-s",
                f"{final_w}x{final_h}",
                "-r",
                f"{out_fps:.4f}",
                "-i",
                "pipe:0",
            ]
            if include_audio:
                cmd.extend(
                    [
                        "-ss",
                        f"{abs_trim_start:.4f}",
                        "-t",
                        f"{export_dur:.4f}",
                        "-i",
                        str(source_video_path),
                        "-map",
                        "0:v:0",
                        "-map",
                        "1:a:0?",
                    ]
                )
            if export_format == "webm_vp9":
                cmd.extend(
                    [
                        "-c:v",
                        "libvpx-vp9",
                        "-crf",
                        str(resolved_crf or 28),
                        "-b:v",
                        "0",
                        "-deadline",
                        "realtime",
                        "-cpu-used",
                        "5",
                        "-pix_fmt",
                        "yuv420p",
                    ]
                )
                if include_audio:
                    cmd.extend(["-c:a", "libopus", "-b:a", "128k", "-shortest"])
            else:
                h264_preset = "medium" if quality_preset == "high" else "fast"
                cmd.extend(
                    [
                        "-c:v",
                        "libx264",
                        "-preset",
                        h264_preset,
                        "-crf",
                        str(resolved_crf or 20),
                        "-pix_fmt",
                        "yuv420p",
                        "-movflags",
                        "+faststart",
                    ]
                )
                if include_audio:
                    cmd.extend(["-c:a", "aac", "-b:a", "160k", "-shortest"])

            cmd.append(str(dest_path))
            encoder_proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
            )
            assert encoder_proc.stdin is not None

            for out_k, cached_idx in enumerate(frame_schedule):
                if is_cancelled and is_cancelled():
                    raise VideoExportCancelledError()
                chosen_01 = _get_depth_01_for_cached_idx(cached_idx)
                rgb_out = _compose_export_frame(
                    chosen_01=chosen_01,
                    post_adj=post_adj,
                    out_single_w=out_single_w,
                    out_single_h=out_single_h,
                    src_decoder=src_decoder,
                )
                if out_k == mid_out_idx or poster_rgb is None:
                    poster_rgb = rgb_out
                try:
                    encoder_proc.stdin.write(rgb_out.tobytes())
                except BrokenPipeError as pipe_exc:
                    err_msg = (
                        encoder_proc.stderr.read().decode("utf-8", errors="replace")[:240]
                        if encoder_proc.stderr
                        else str(pipe_exc)
                    )
                    raise VideoPipelineError(
                        "VIDEO_ENCODE_FAILED",
                        f"FFmpeg encoder pipe closed unexpectedly: {err_msg}",
                    ) from pipe_exc
                if on_frame_progress:
                    on_frame_progress(out_k + 1, out_frame_count)

            encoder_proc.stdin.flush()
            encoder_proc.stdin.close()
            encoder_proc.stdin = None
            err_bytes = encoder_proc.stderr.read() if encoder_proc.stderr else b""
            if encoder_proc.stderr:
                encoder_proc.stderr.close()
                encoder_proc.stderr = None
            rc = encoder_proc.wait(timeout=90)
            encoder_proc = None
            if rc != 0:
                detail = err_bytes.decode("utf-8", errors="replace").strip()[:240]
                raise VideoPipelineError(
                    "VIDEO_ENCODE_FAILED",
                    f"FFmpeg export muxing failed: {detail}",
                )

        thumb_key = _write_video_export_thumbnail(thumbnails_dir, export_id, poster_rgb)
        metadata_key: str | None = None
        if include_metadata_json:
            metadata_key = f"{project_id}/{export_id}.metadata.json"
            meta_path = (exports_dir / metadata_key).resolve()
            meta_path.parent.mkdir(parents=True, exist_ok=True)
            meta_path.write_text(json.dumps(metadata_dict, indent=2), encoding="utf-8")

        return RenderedVideoExport(
            export_id=export_id,
            storage_key=storage_key,
            filename=filename,
            mime_type=mime,
            file_size_bytes=dest_path.stat().st_size,
            width=final_w,
            height=final_h,
            frame_count=out_frame_count,
            fps=out_fps,
            duration_seconds=round(out_frame_count / out_fps, 3),
            thumbnail_key=thumb_key,
            metadata_key=metadata_key,
            metadata_dict=metadata_dict,
        )
    except VideoExportCancelledError:
        terminate_ffmpeg_process(src_decoder)
        terminate_ffmpeg_process(encoder_proc)
        src_decoder = None
        encoder_proc = None
        if dest_path is not None:
            dest_path.unlink(missing_ok=True)
        raise
    except Exception:
        terminate_ffmpeg_process(src_decoder)
        terminate_ffmpeg_process(encoder_proc)
        src_decoder = None
        encoder_proc = None
        if dest_path is not None:
            dest_path.unlink(missing_ok=True)
        raise
    finally:
        terminate_ffmpeg_process(src_decoder)
        terminate_ffmpeg_process(encoder_proc)


def _compose_export_frame(
    *,
    chosen_01: np.ndarray,
    post_adj: DepthAdjustmentParams,
    out_single_w: int,
    out_single_h: int,
    src_decoder: subprocess.Popen[bytes] | None,
) -> np.ndarray:
    if chosen_01.shape[1] != out_single_w or chosen_01.shape[0] != out_single_h:
        resized_01 = cv2.resize(
            chosen_01, (out_single_w, out_single_h), interpolation=cv2.INTER_CUBIC
        )
    else:
        resized_01 = chosen_01

    depth_rgb = render_adjusted_rgb_8bit(resized_01, post_adj)

    if src_decoder is not None and src_decoder.stdout is not None:
        byte_len = out_single_w * out_single_h * 3
        src_buf = src_decoder.stdout.read(byte_len)
        if src_buf and len(src_buf) == byte_len:
            src_rgb = np.frombuffer(src_buf, dtype=np.uint8).reshape(
                (out_single_h, out_single_w, 3)
            )
        else:
            src_rgb = np.zeros_like(depth_rgb)
        return np.ascontiguousarray(np.concatenate([src_rgb, depth_rgb], axis=1))

    return np.ascontiguousarray(depth_rgb)
