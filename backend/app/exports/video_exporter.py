"""Domain 7 — Deterministic Video Depth Exporter (MP4 H.264, WebM VP9, PNG Sequence ZIP).

Reads cached 16-bit intermediate inverse-depth frames (`<depth_id>_frames/`) and applies:
- Either `stabilized` (scene-aware scale-shift + motion-gated EMA) OR `raw` (unstabilized)
  temporal normalization, and
- The shared 7-step visual grading + 256-stop LUT colormap (`luts.py`),
without rerunning Depth Anything 3 inference.
"""

from __future__ import annotations

import json
import re
import subprocess
import uuid
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import cv2
import numpy as np
from PIL import Image

from app.core.runtime import resolve_ffmpeg_binary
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


def _slugify(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-").lower()
    return cleaned[:64] or "zepthify-video"


def render_video_export_file(
    *,
    exports_dir: Path,
    depth_cache_dir: Path,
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
) -> RenderedVideoExport:
    """Render full-resolution (even-aligned) depth video or PNG sequence ZIP without rerunning DA3."""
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
    frame_count = int(manifest["frame_count"])
    fps = float(manifest["effective_fps"])
    orig_w = int(manifest["orig_width"])
    orig_h = int(manifest["orig_height"])
    trim_start = float(manifest.get("trim_start", 0.0))
    trim_end = float(manifest.get("trim_end", 0.0))
    clip_dur = max(0.05, trim_end - trim_start) if trim_end > trim_start else (frame_count / fps)
    has_audio = bool(manifest.get("has_audio", False))
    inv_z_ranges: list[list[float]] = manifest["frame_inv_z_ranges"]
    scene_thresh = float(manifest.get("scene_cut_threshold", 0.28))

    luma_thumbs = (
        np.load(luma_path).astype(np.float32) / 255.0
        if luma_path.is_file()
        else np.zeros((frame_count, 36, 64), dtype=np.float32)
    )

    out_single_w, out_single_h = compute_scaled_even_dims(orig_w, orig_h, max(orig_w, orig_h))
    final_w = out_single_w * 2 if layout == "side_by_side" else out_single_w
    final_h = out_single_h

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
    # Normalization already handled per-frame by stabilizer / raw normalizer; avoid double percentile clip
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
    slug = _slugify(project_name)
    mode_tag = "raw" if output_mode == "raw" else "stab"

    src_decoder: subprocess.Popen[bytes] | None = None
    encoder_proc: subprocess.Popen[bytes] | None = None

    try:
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
                    f"{trim_start:.4f}",
                    "-t",
                    f"{clip_dur:.4f}",
                    "-i",
                    str(source_video_path),
                    "-map",
                    "0:v:0",
                    "-vf",
                    f"fps={fps:.4f},scale={out_single_w}:{out_single_h}:flags=bicubic,format=rgb24",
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
            filename = f"{slug}-depth-{mode_tag}-frames.zip"
            mime = "application/zip"

            with zipfile.ZipFile(dest_path, mode="w", compression=zipfile.ZIP_STORED) as zf:
                for idx in range(frame_count):
                    rgb_out = _render_single_export_frame(
                        idx=idx,
                        frames_dir=frames_dir,
                        inv_z_ranges=inv_z_ranges,
                        luma_thumbs=luma_thumbs,
                        stabilizer=stabilizer,
                        output_mode=output_mode,
                        post_adj=post_adj,
                        out_single_w=out_single_w,
                        out_single_h=out_single_h,
                        src_decoder=src_decoder,
                    )
                    ok, png_bytes = cv2.imencode(
                        ".png", cv2.cvtColor(rgb_out, cv2.COLOR_RGB2BGR)
                    )
                    if not ok:
                        raise VideoPipelineError("EXPORT_ENCODE_FAILED", "PNG frame encode failed.")
                    zf.writestr(f"frame_{idx + 1:05d}.png", png_bytes.tobytes())
                zf.writestr(
                    "metadata.json",
                    json.dumps(
                        {
                            "fps": fps,
                            "frame_count": frame_count,
                            "width": final_w,
                            "height": final_h,
                            "output_mode": output_mode,
                            "colormap": adjustments.colormap,
                        },
                        indent=2,
                    ),
                )
        else:
            assert ffmpeg_bin is not None
            ext = ".webm" if export_format == "webm_vp9" else ".mp4"
            mime = "video/webm" if ext == ".webm" else "video/mp4"
            storage_key = f"{project_id}/{export_id}{ext}"
            dest_path = (exports_dir / storage_key).resolve()
            dest_path.parent.mkdir(parents=True, exist_ok=True)
            sbs_tag = "-sbs" if layout == "side_by_side" else ""
            filename = f"{slug}-depth-{mode_tag}-{adjustments.colormap}{sbs_tag}{ext}"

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
                f"{fps:.4f}",
                "-i",
                "pipe:0",
            ]
            if include_audio:
                cmd.extend(
                    [
                        "-ss",
                        f"{trim_start:.4f}",
                        "-t",
                        f"{clip_dur:.4f}",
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
                        "28",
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
                cmd.extend(
                    [
                        "-c:v",
                        "libx264",
                        "-preset",
                        "fast",
                        "-crf",
                        "18",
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

            for idx in range(frame_count):
                rgb_out = _render_single_export_frame(
                    idx=idx,
                    frames_dir=frames_dir,
                    inv_z_ranges=inv_z_ranges,
                    luma_thumbs=luma_thumbs,
                    stabilizer=stabilizer,
                    output_mode=output_mode,
                    post_adj=post_adj,
                    out_single_w=out_single_w,
                    out_single_h=out_single_h,
                    src_decoder=src_decoder,
                )
                encoder_proc.stdin.write(rgb_out.tobytes())

            encoder_proc.stdin.flush()
            encoder_proc.stdin.close()
            encoder_proc.stdin = None
            err_bytes = encoder_proc.stderr.read() if encoder_proc.stderr else b""
            if encoder_proc.stderr:
                encoder_proc.stderr.close()
                encoder_proc.stderr = None
            rc = encoder_proc.wait(timeout=60)
            encoder_proc = None
            if rc != 0:
                detail = err_bytes.decode("utf-8", errors="replace").strip()[:240]
                raise VideoPipelineError(
                    "VIDEO_ENCODE_FAILED",
                    f"FFmpeg export muxing failed: {detail}",
                )

        return RenderedVideoExport(
            export_id=export_id,
            storage_key=storage_key,
            filename=filename,
            mime_type=mime,
            file_size_bytes=dest_path.stat().st_size,
            width=final_w,
            height=final_h,
            frame_count=frame_count,
            fps=fps,
            duration_seconds=round(frame_count / fps, 3),
        )
    finally:
        terminate_ffmpeg_process(src_decoder)
        terminate_ffmpeg_process(encoder_proc)


def _render_single_export_frame(
    *,
    idx: int,
    frames_dir: Path,
    inv_z_ranges: list[list[float]],
    luma_thumbs: np.ndarray,
    stabilizer: TemporalDepthStabilizer,
    output_mode: VideoOutputMode,
    post_adj: DepthAdjustmentParams,
    out_single_w: int,
    out_single_h: int,
    src_decoder: subprocess.Popen[bytes] | None,
) -> np.ndarray:
    frame_png = frames_dir / f"frame_{idx:05d}.png"
    raw_u16 = cv2.imread(str(frame_png), cv2.IMREAD_UNCHANGED)
    if raw_u16 is None:
        raise VideoPipelineError(
            "DEPTH_RESULT_NOT_FOUND",
            f"Missing intermediate depth frame {frame_png.name}.",
        )
    f_min, f_max = inv_z_ranges[idx]
    inv_z = (raw_u16.astype(np.float32) / 65535.0) * (f_max - f_min) + f_min
    luma_t = luma_thumbs[idx] if idx < luma_thumbs.shape[0] else np.zeros((36, 64), dtype=np.float32)

    raw_01, stab_01, _ = stabilizer.process_frame(luma_t, inv_z)
    chosen_01 = raw_01 if output_mode == "raw" else stab_01

    if chosen_01.shape[1] != out_single_w or chosen_01.shape[0] != out_single_h:
        chosen_01 = cv2.resize(
            chosen_01, (out_single_w, out_single_h), interpolation=cv2.INTER_CUBIC
        )

    depth_rgb = render_adjusted_rgb_8bit(chosen_01, post_adj)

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
