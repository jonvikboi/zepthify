"""Domain 7 — Deterministic Full-Resolution Image Depth Exporter.

Supports:
- `png_gray8`: 8-bit single-channel grayscale PNG (normalized visual depth map).
- `png_16bit`: 16-bit single-channel grayscale PNG (`uint16`, 0..65535) strictly derived
  from high-precision `float32` / `uint16` depth data — never upscaled from an 8-bit preview.
- `png_color`: 8-bit RGB PNG rendered with the selected palette LUT.
- `png_8bit`: Backwards-compatible 8-bit PNG (grayscale `L` when grayscale LUT, else RGB).
- `tiff_16bit`: 16-bit lossless TIFF (`uint16` grayscale or RGB).
- `jpeg`: 8-bit sRGB/grayscale JPEG with configurable quality (`1..100`).
- `npy_float32`: Raw `float32` NumPy depth prediction array (`.npy`), clearly distinguished
  from normalized visual depth maps and never labeled as physical distance in meters.
- Optional companion metadata JSON (`include_metadata_json`).
"""

from __future__ import annotations

import json
import re
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import cv2
import numpy as np
from PIL import Image, ImageOps

from app.processing.image.luts import (
    DepthAdjustmentParams,
    render_adjusted_grayscale_16bit,
    render_adjusted_rgb_8bit,
)
from app.processing.image.pipeline import (
    ImagePipelineError,
    raw_depth_to_base_proximity,
    sanitize_predicted_depth,
)

ImageExportFormat = Literal[
    "png_gray8",
    "png_16bit",
    "png_color",
    "png_8bit",
    "tiff_16bit",
    "jpeg",
    "npy_float32",
]
ImageExportLayout = Literal["depth_only", "side_by_side"]

ALL_IMAGE_EXPORT_FORMATS: set[str] = {
    "png_gray8",
    "png_16bit",
    "png_color",
    "png_8bit",
    "tiff_16bit",
    "jpeg",
    "npy_float32",
}

RELATIVE_DEPTH_SCIENTIFIC_NOTICE = (
    "Relative uncalibrated depth representation only. Values do NOT represent physical "
    "distance in meters unless calibrated externally."
)


@dataclass(frozen=True)
class RenderedImageExport:
    export_id: str
    storage_key: str
    filename: str
    mime_type: str
    file_size_bytes: int
    width: int
    height: int
    thumbnail_key: str | None
    metadata_key: str | None
    metadata_dict: dict[str, Any]


def _slugify_name(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-").lower()
    return cleaned[:64] or "zepthify-depth"


def sanitize_output_filename(
    custom_filename: str | None,
    *,
    default_stem: str,
    expected_ext: str,
) -> str:
    """Sanitize a user-provided export filename while enforcing the format extension."""
    ext = expected_ext if expected_ext.startswith(".") else f".{expected_ext}"
    if not custom_filename or not custom_filename.strip():
        return f"{default_stem}{ext}"

    # Strip any directory components and dangerous characters
    raw_name = Path(custom_filename.strip().replace("\\", "/")).name
    # Remove known extensions if user typed them so we don't double-append `.png.png`
    lower_raw = raw_name.lower()
    for known_ext in (
        ".zepth.zip",
        ".metadata.json",
        ".png",
        ".jpg",
        ".jpeg",
        ".tiff",
        ".tif",
        ".npy",
        ".mp4",
        ".webm",
        ".zip",
    ):
        if lower_raw.endswith(known_ext) and len(raw_name) > len(known_ext):
            raw_name = raw_name[: -len(known_ext)]
            break

    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "-", raw_name).strip(" .-")
    if not cleaned:
        cleaned = default_stem
    return f"{cleaned[:140]}{ext}"


def _write_export_thumbnail(
    thumbnails_dir: Path | None,
    export_id: str,
    preview_rgb: np.ndarray,
    max_edge: int = 480,
) -> str | None:
    """Save a compact 8-bit JPEG thumbnail for the `/exports` library."""
    if thumbnails_dir is None:
        return None
    try:
        h, w = preview_rgb.shape[:2]
        if h < 1 or w < 1:
            return None
        scale = min(1.0, float(max_edge) / float(max(w, h)))
        if scale < 1.0:
            tw = max(1, int(round(w * scale)))
            th = max(1, int(round(h * scale)))
            resized = cv2.resize(preview_rgb, (tw, th), interpolation=cv2.INTER_AREA)
        else:
            resized = preview_rgb

        rel_key = f"exports/{export_id}.jpg"
        dest = (thumbnails_dir / rel_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(resized).convert("RGB").save(dest, format="JPEG", quality=85, optimize=True)
        return rel_key
    except Exception:
        return None


def load_raw_float32_prediction(
    *,
    depth_cache_dir: Path,
    raw_cache_key: str,
    preview_16bit_key: str | None,
) -> tuple[np.ndarray, bool]:
    """Return `(raw_float32_2d, is_native_model_prediction)` from cache without 8-bit loss."""
    raw_path = (depth_cache_dir / raw_cache_key).resolve()
    if raw_cache_key.endswith("_prox.npy") and raw_path.is_file():
        prox_arr = np.load(raw_path, allow_pickle=False).astype(np.float32)
        if prox_arr.ndim != 2 or not np.all(np.isfinite(prox_arr)):
            raise ImagePipelineError("DEPTH_RESULT_NOT_FOUND", "Cached imported proximity array is invalid.")
        return np.ascontiguousarray(prox_arr, dtype=np.float32), False
    if raw_cache_key.endswith(".npy") and raw_path.is_file():
        raw_arr = np.load(raw_path, allow_pickle=False)
        sanitized, _, _ = sanitize_predicted_depth(raw_arr)
        return sanitized.astype(np.float32, copy=False), True

    candidate_key = preview_16bit_key or raw_cache_key
    img_path = (depth_cache_dir / candidate_key).resolve()
    if not img_path.is_file():
        raise ImagePipelineError("DEPTH_RESULT_NOT_FOUND", "Cached depth prediction file is missing.")

    raw_cv = cv2.imread(str(img_path), cv2.IMREAD_UNCHANGED)
    if raw_cv is not None:
        if raw_cv.ndim == 3:
            raw_cv = cv2.cvtColor(raw_cv, cv2.COLOR_BGR2GRAY)
        if raw_cv.dtype == np.uint16:
            arr_f32 = raw_cv.astype(np.float32) / 65535.0
        elif raw_cv.dtype in (np.float32, np.float64, np.float16):
            arr_f32, _, _ = sanitize_predicted_depth(raw_cv.astype(np.float32))
        else:
            arr_f32 = raw_cv.astype(np.float32) / 255.0
        return np.ascontiguousarray(arr_f32, dtype=np.float32), False

    with Image.open(img_path) as pil_img:
        gray = ImageOps.exif_transpose(pil_img).convert("L")
        arr_f32 = np.asarray(gray, dtype=np.float32) / 255.0
    return np.ascontiguousarray(arr_f32, dtype=np.float32), False


def load_base_proximity_for_depth_result(
    *,
    depth_cache_dir: Path,
    raw_cache_key: str,
    aux_key: str | None,
    preview_16bit_key: str | None,
    target_width: int,
    target_height: int,
) -> np.ndarray:
    """Reconstruct [0, 1] float32 base proximity at `(target_width, target_height)`."""
    raw_path = (depth_cache_dir / raw_cache_key).resolve()

    if raw_cache_key.endswith("_prox.npy") and raw_path.is_file():
        prox_arr = np.load(raw_path, allow_pickle=False).astype(np.float32)
        if prox_arr.shape[1] != target_width or prox_arr.shape[0] != target_height:
            prox_arr = cv2.resize(
                prox_arr,
                (int(target_width), int(target_height)),
                interpolation=cv2.INTER_CUBIC,
            )
        return np.clip(prox_arr, 0.0, 1.0).astype(np.float32, copy=False)

    if raw_cache_key.endswith(".npy") and raw_path.is_file():
        raw_arr = np.load(raw_path, allow_pickle=False)
        sanitized, _, _ = sanitize_predicted_depth(raw_arr)
        sky_mask: np.ndarray | None = None
        if aux_key:
            aux_path = (depth_cache_dir / aux_key).resolve()
            if aux_path.is_file():
                with np.load(aux_path) as npz:
                    if "sky" in npz:
                        sky_mask = np.asarray(npz["sky"], dtype=bool)
        return raw_depth_to_base_proximity(
            sanitized,
            sky_mask=sky_mask,
            target_width=target_width,
            target_height=target_height,
        )

    # High-precision fallback for external imported depth maps (16-bit PNG/TIFF or 8-bit)
    candidate_key = preview_16bit_key or raw_cache_key
    img_path = (depth_cache_dir / candidate_key).resolve()
    if not img_path.is_file():
        raise ImagePipelineError("DEPTH_RESULT_NOT_FOUND", "Cached depth prediction file is missing.")

    raw_cv = cv2.imread(str(img_path), cv2.IMREAD_UNCHANGED)
    if raw_cv is not None:
        if raw_cv.ndim == 3:
            raw_cv = cv2.cvtColor(raw_cv, cv2.COLOR_BGR2GRAY)
        if raw_cv.dtype == np.uint16:
            base = raw_cv.astype(np.float32) / 65535.0
        elif raw_cv.dtype in (np.float32, np.float64, np.float16):
            sanitized, d_min, d_max = sanitize_predicted_depth(raw_cv.astype(np.float32))
            span = max(1e-6, d_max - d_min)
            base = (sanitized - d_min) / span
        else:
            base = raw_cv.astype(np.float32) / 255.0
    else:
        with Image.open(img_path) as pil_img:
            gray = ImageOps.exif_transpose(pil_img).convert("L")
            base = np.asarray(gray, dtype=np.float32) / 255.0

    if base.shape[1] != target_width or base.shape[0] != target_height:
        base = cv2.resize(
            base,
            (int(target_width), int(target_height)),
            interpolation=cv2.INTER_CUBIC,
        )
    return np.clip(base, 0.0, 1.0).astype(np.float32, copy=False)


def render_image_export_file(
    *,
    exports_dir: Path,
    depth_cache_dir: Path,
    thumbnails_dir: Path | None = None,
    project_id: str,
    project_name: str,
    source_image_path: Path,
    raw_cache_key: str,
    aux_key: str | None,
    preview_16bit_key: str | None,
    adjustments: DepthAdjustmentParams,
    export_format: ImageExportFormat = "png_16bit",
    layout: ImageExportLayout = "depth_only",
    jpeg_quality: int = 92,
    target_width: int | None = None,
    target_height: int | None = None,
    output_filename: str | None = None,
    include_metadata_json: bool = False,
    model_metadata: dict[str, Any] | None = None,
) -> RenderedImageExport:
    """Render deterministic image or raw float32 depth export without rerunning inference."""
    if export_format not in ALL_IMAGE_EXPORT_FORMATS:
        raise ImagePipelineError(
            "VALIDATION_ERROR",
            f"Unsupported image export format '{export_format}'.",
        )
    if not source_image_path.is_file():
        raise ImagePipelineError("MEDIA_NOT_FOUND", "Original source image is missing.")

    with Image.open(source_image_path) as raw_src:
        oriented_src = ImageOps.exif_transpose(raw_src).convert("RGB")
        orig_w, orig_h = oriented_src.size
        src_rgb_orig = np.asarray(oriented_src, dtype=np.uint8)

    eff_w = int(target_width) if (target_width and target_width > 0) else orig_w
    eff_h = int(target_height) if (target_height and target_height > 0) else orig_h
    if eff_w < 2 or eff_h < 2 or eff_w > 12000 or eff_h > 12000 or (eff_w * eff_h) > 64_000_000:
        raise ImagePipelineError(
            "VALIDATION_ERROR",
            f"Requested export dimensions ({eff_w}x{eff_h}) are outside safe bounds (2..12000px, <= 64MP).",
        )

    if export_format == "npy_float32" and layout == "side_by_side":
        raise ImagePipelineError(
            "VALIDATION_ERROR",
            "Raw float32 NumPy depth export only supports 'depth_only' layout.",
        )

    export_id = str(uuid.uuid4())
    slug = _slugify_name(project_name)
    clamped_jpeg_q = max(1, min(100, int(jpeg_quality)))
    created_iso = datetime.now(timezone.utc).isoformat()

    # Load float32 base proximity at requested resolution for visual exports & thumbnail
    base_prox = load_base_proximity_for_depth_result(
        depth_cache_dir=depth_cache_dir,
        raw_cache_key=raw_cache_key,
        aux_key=aux_key,
        preview_16bit_key=preview_16bit_key,
        target_width=eff_w,
        target_height=eff_h,
    )

    if eff_w != orig_w or eff_h != orig_h:
        src_rgb = cv2.resize(src_rgb_orig, (eff_w, eff_h), interpolation=cv2.INTER_AREA)
    else:
        src_rgb = src_rgb_orig

    bit_depth: int = 8
    depth_representation = "normalized_visual_depth_map"
    value_range_desc = "[0, 255] uint8 normalized visual proximity"
    native_pred_shape: list[int] | None = None

    if export_format == "npy_float32":
        raw_f32, is_native_pred = load_raw_float32_prediction(
            depth_cache_dir=depth_cache_dir,
            raw_cache_key=raw_cache_key,
            preview_16bit_key=preview_16bit_key,
        )
        native_pred_shape = [int(raw_f32.shape[0]), int(raw_f32.shape[1])]
        if target_width and target_height and (
            raw_f32.shape[1] != eff_w or raw_f32.shape[0] != eff_h
        ):
            out_arr = cv2.resize(
                raw_f32, (eff_w, eff_h), interpolation=cv2.INTER_LINEAR
            ).astype(np.float32, copy=False)
        else:
            out_arr = np.ascontiguousarray(raw_f32, dtype=np.float32)

        out_h, out_w = int(out_arr.shape[0]), int(out_arr.shape[1])
        ext = ".npy"
        mime = "application/octet-stream"
        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        np.save(dest, out_arr, allow_pickle=False)
        default_stem = f"{slug}-raw-depth-float32"
        filename = sanitize_output_filename(
            output_filename, default_stem=default_stem, expected_ext=ext
        )
        bit_depth = 32
        depth_representation = (
            "raw_relative_model_prediction"
            if is_native_pred
            else "imported_depth_float32_array"
        )
        value_range_desc = (
            f"float32 [{float(np.min(out_arr)):.6f}, {float(np.max(out_arr)):.6f}] "
            "(uncalibrated relative model output, NOT meters)"
        )
        thumb_rgb = render_adjusted_rgb_8bit(
            base_prox,
            DepthAdjustmentParams(colormap="grayscale"),
        )
    elif layout == "side_by_side":
        effective_adj = (
            DepthAdjustmentParams(
                colormap="grayscale",
                invert=adjustments.invert,
                near_clip=adjustments.near_clip,
                far_clip=adjustments.far_clip,
                gamma=adjustments.gamma,
                contrast=adjustments.contrast,
                brightness=adjustments.brightness,
                percentile_norm=adjustments.percentile_norm,
                percentile_low=adjustments.percentile_low,
                percentile_high=adjustments.percentile_high,
                gaussian_smoothing=adjustments.gaussian_smoothing,
                edge_refinement=adjustments.edge_refinement,
            )
            if export_format == "png_gray8"
            else adjustments
        )
        depth_rgb = render_adjusted_rgb_8bit(base_prox, effective_adj)
        combined = np.concatenate([src_rgb, depth_rgb], axis=1)
        out_w, out_h = int(combined.shape[1]), int(combined.shape[0])
        if export_format == "tiff_16bit":
            ext, mime, pil_fmt = ".tiff", "image/tiff", "TIFF"
        elif export_format == "jpeg":
            ext, mime, pil_fmt = ".jpg", "image/jpeg", "JPEG"
        else:
            ext, mime, pil_fmt = ".png", "image/png", "PNG"

        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        save_kwargs: dict[str, Any] = {}
        if pil_fmt == "JPEG":
            save_kwargs = {"quality": clamped_jpeg_q, "subsampling": 0 if clamped_jpeg_q >= 90 else 2}
        Image.fromarray(combined).save(dest, format=pil_fmt, **save_kwargs)
        default_stem = f"{slug}-side-by-side"
        filename = sanitize_output_filename(
            output_filename, default_stem=default_stem, expected_ext=ext
        )
        thumb_rgb = combined
    elif export_format == "png_16bit":
        # Strictly derived from float32 high-precision depth data (0..65535 uint16 grayscale)
        u16 = render_adjusted_grayscale_16bit(base_prox, adjustments)
        out_w, out_h = eff_w, eff_h
        ext = ".png"
        mime = "image/png"
        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        ok, encoded = cv2.imencode(ext, np.ascontiguousarray(u16, dtype=np.uint16))
        if not ok:
            raise ImagePipelineError("EXPORT_ENCODE_FAILED", "Failed to encode 16-bit grayscale PNG.")
        dest.write_bytes(encoded.tobytes())
        default_stem = f"{slug}-depth-16bit"
        filename = sanitize_output_filename(
            output_filename, default_stem=default_stem, expected_ext=ext
        )
        bit_depth = 16
        value_range_desc = "[0, 65535] uint16 high-precision normalized visual proximity"
        gray8_preview = np.clip(np.round(u16.astype(np.float32) / 257.0), 0, 255).astype(np.uint8)
        thumb_rgb = np.stack([gray8_preview, gray8_preview, gray8_preview], axis=-1)
    elif export_format == "tiff_16bit":
        is_gray_lut = adjustments.colormap in ("grayscale", "grayscale-inverted")
        out_w, out_h = eff_w, eff_h
        ext = ".tiff"
        mime = "image/tiff"
        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        if is_gray_lut:
            u16 = render_adjusted_grayscale_16bit(base_prox, adjustments)
            ok, encoded = cv2.imencode(ext, np.ascontiguousarray(u16, dtype=np.uint16))
            if not ok:
                raise ImagePipelineError("EXPORT_ENCODE_FAILED", "Failed to encode 16-bit TIFF.")
            dest.write_bytes(encoded.tobytes())
            bit_depth = 16
            value_range_desc = "[0, 65535] uint16 high-precision normalized visual proximity"
            gray8_preview = np.clip(np.round(u16.astype(np.float32) / 257.0), 0, 255).astype(np.uint8)
            thumb_rgb = np.stack([gray8_preview, gray8_preview, gray8_preview], axis=-1)
        else:
            rgb8 = render_adjusted_rgb_8bit(base_prox, adjustments)
            Image.fromarray(rgb8).save(dest, format="TIFF")
            thumb_rgb = rgb8
        default_stem = f"{slug}-depth-16bit"
        filename = sanitize_output_filename(
            output_filename, default_stem=default_stem, expected_ext=ext
        )
    elif export_format == "png_gray8":
        gray_adj = DepthAdjustmentParams(
            colormap="grayscale",
            invert=adjustments.invert,
            near_clip=adjustments.near_clip,
            far_clip=adjustments.far_clip,
            gamma=adjustments.gamma,
            contrast=adjustments.contrast,
            brightness=adjustments.brightness,
            percentile_norm=adjustments.percentile_norm,
            percentile_low=adjustments.percentile_low,
            percentile_high=adjustments.percentile_high,
            gaussian_smoothing=adjustments.gaussian_smoothing,
            edge_refinement=adjustments.edge_refinement,
        )
        rgb8 = render_adjusted_rgb_8bit(base_prox, gray_adj)
        out_w, out_h = eff_w, eff_h
        ext = ".png"
        mime = "image/png"
        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(rgb8[:, :, 0]).save(dest, format="PNG")
        default_stem = f"{slug}-depth-gray8"
        filename = sanitize_output_filename(
            output_filename, default_stem=default_stem, expected_ext=ext
        )
        thumb_rgb = rgb8
    elif export_format == "jpeg":
        rgb8 = render_adjusted_rgb_8bit(base_prox, adjustments)
        out_w, out_h = eff_w, eff_h
        ext = ".jpg"
        mime = "image/jpeg"
        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        is_gray_lut = adjustments.colormap in ("grayscale", "grayscale-inverted")
        subsampling = 0 if clamped_jpeg_q >= 90 else 2
        if is_gray_lut:
            Image.fromarray(rgb8[:, :, 0]).save(
                dest, format="JPEG", quality=clamped_jpeg_q, optimize=True
            )
        else:
            Image.fromarray(rgb8).save(
                dest,
                format="JPEG",
                quality=clamped_jpeg_q,
                subsampling=subsampling,
                optimize=True,
            )
        default_stem = f"{slug}-depth-{adjustments.colormap}-q{clamped_jpeg_q}"
        filename = sanitize_output_filename(
            output_filename, default_stem=default_stem, expected_ext=ext
        )
        thumb_rgb = rgb8
    else:
        # `png_color` (always 3-channel RGB PNG) or `png_8bit` (grayscale `L` if grayscale LUT, else RGB)
        rgb8 = render_adjusted_rgb_8bit(base_prox, adjustments)
        out_w, out_h = eff_w, eff_h
        ext = ".png"
        mime = "image/png"
        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        is_gray_lut = adjustments.colormap in ("grayscale", "grayscale-inverted")
        if export_format == "png_8bit" and is_gray_lut:
            Image.fromarray(rgb8[:, :, 0]).save(dest, format="PNG")
        else:
            Image.fromarray(rgb8).save(dest, format="PNG")
            value_range_desc = f"[0, 255] uint8 RGB colorized ({adjustments.colormap} LUT)"
        default_stem = f"{slug}-depth-{adjustments.colormap}"
        filename = sanitize_output_filename(
            output_filename, default_stem=default_stem, expected_ext=ext
        )
        thumb_rgb = rgb8

    thumb_key = _write_export_thumbnail(thumbnails_dir, export_id, thumb_rgb)
    file_size = dest.stat().st_size

    metadata_dict: dict[str, Any] = {
        "schema": "zepthify-export-metadata/1.0",
        "export_id": export_id,
        "project_id": project_id,
        "project_name": project_name,
        "filename": filename,
        "export_format": export_format,
        "layout": layout,
        "mime_type": mime,
        "bit_depth": bit_depth,
        "depth_representation": depth_representation,
        "value_range": value_range_desc,
        "is_metric_distance": False,
        "units": "relative_uncalibrated",
        "scientific_notice": RELATIVE_DEPTH_SCIENTIFIC_NOTICE,
        "dimensions": {
            "width": out_w,
            "height": out_h,
            "source_width": orig_w,
            "source_height": orig_h,
            "native_prediction_shape_hw": native_pred_shape,
        },
        "jpeg_quality": clamped_jpeg_q if export_format == "jpeg" else None,
        "model": model_metadata or {},
        "adjustments_applied": None if export_format == "npy_float32" else asdict(adjustments),
        "created_at": created_iso,
    }

    metadata_key: str | None = None
    if include_metadata_json:
        metadata_key = f"{project_id}/{export_id}.metadata.json"
        meta_path = (exports_dir / metadata_key).resolve()
        meta_path.parent.mkdir(parents=True, exist_ok=True)
        meta_path.write_text(json.dumps(metadata_dict, indent=2), encoding="utf-8")

    return RenderedImageExport(
        export_id=export_id,
        storage_key=storage_key,
        filename=filename,
        mime_type=mime,
        file_size_bytes=file_size,
        width=out_w,
        height=out_h,
        thumbnail_key=thumb_key,
        metadata_key=metadata_key,
        metadata_dict=metadata_dict,
    )
