"""Domain 7 — Deterministic Full-Resolution Image Depth Exporter.

Renders deliverables at the exact EXIF-corrected source image dimensions `(W_orig, H_orig)`
from cached predictions (`*_raw.npy` or imported depth maps) without rerunning AI inference.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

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

ImageExportFormat = Literal["png_8bit", "png_16bit", "tiff_16bit"]
ImageExportLayout = Literal["depth_only", "side_by_side"]


@dataclass(frozen=True)
class RenderedImageExport:
    export_id: str
    storage_key: str
    filename: str
    mime_type: str
    file_size_bytes: int
    width: int
    height: int


def _slugify_name(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip()).strip("-").lower()
    return cleaned[:64] or "zepthify-depth"


def load_base_proximity_for_depth_result(
    *,
    depth_cache_dir: Path,
    raw_cache_key: str,
    aux_key: str | None,
    preview_16bit_key: str | None,
    target_width: int,
    target_height: int,
) -> np.ndarray:
    """Reconstruct [0, 1] base proximity at (target_width, target_height) from cached prediction."""
    raw_path = (depth_cache_dir / raw_cache_key).resolve()

    if raw_cache_key.endswith(".npy") and raw_path.is_file():
        raw_arr = np.load(raw_path)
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

    # Fallback for user-imported external depth images (PNG/JPG/TIFF/WebP)
    candidate_key = preview_16bit_key or raw_cache_key
    img_path = (depth_cache_dir / candidate_key).resolve()
    if not img_path.is_file():
        raise ImagePipelineError("DEPTH_RESULT_NOT_FOUND", "Cached depth prediction file is missing.")

    raw_cv = cv2.imread(str(img_path), cv2.IMREAD_UNCHANGED)
    if raw_cv is not None:
        if raw_cv.ndim == 3:
            raw_cv = cv2.cvtColor(raw_cv, cv2.COLOR_BGR2GRAY)
        max_scale = 65535.0 if raw_cv.dtype == np.uint16 else 255.0
        base = raw_cv.astype(np.float32) / max_scale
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
    project_id: str,
    project_name: str,
    source_image_path: Path,
    raw_cache_key: str,
    aux_key: str | None,
    preview_16bit_key: str | None,
    adjustments: DepthAdjustmentParams,
    export_format: ImageExportFormat = "png_16bit",
    layout: ImageExportLayout = "depth_only",
) -> RenderedImageExport:
    """Render full-resolution depth export preserving source aspect ratio & dimensions."""
    if not source_image_path.is_file():
        raise ImagePipelineError("MEDIA_NOT_FOUND", "Original source image is missing.")

    with Image.open(source_image_path) as raw_src:
        oriented_src = ImageOps.exif_transpose(raw_src).convert("RGB")
        orig_w, orig_h = oriented_src.size
        src_rgb = np.asarray(oriented_src, dtype=np.uint8)

    base_prox = load_base_proximity_for_depth_result(
        depth_cache_dir=depth_cache_dir,
        raw_cache_key=raw_cache_key,
        aux_key=aux_key,
        preview_16bit_key=preview_16bit_key,
        target_width=orig_w,
        target_height=orig_h,
    )

    export_id = str(uuid.uuid4())
    slug = _slugify_name(project_name)
    is_grayscale = adjustments.colormap in ("grayscale", "grayscale-inverted")

    if layout == "side_by_side":
        depth_rgb = render_adjusted_rgb_8bit(base_prox, adjustments)
        combined = np.concatenate([src_rgb, depth_rgb], axis=1)
        out_w, out_h = combined.shape[1], combined.shape[0]
        ext = ".tiff" if export_format == "tiff_16bit" else ".png"
        mime = "image/tiff" if ext == ".tiff" else "image/png"
        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(combined).save(
            dest, format="TIFF" if ext == ".tiff" else "PNG"
        )
        filename = f"{slug}-side-by-side{ext}"
    elif export_format in ("png_16bit", "tiff_16bit") and is_grayscale:
        u16 = render_adjusted_grayscale_16bit(base_prox, adjustments)
        out_w, out_h = orig_w, orig_h
        ext = ".tiff" if export_format == "tiff_16bit" else ".png"
        mime = "image/tiff" if ext == ".tiff" else "image/png"
        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        ok, encoded = cv2.imencode(ext, np.ascontiguousarray(u16, dtype=np.uint16))
        if not ok:
            raise ImagePipelineError("EXPORT_ENCODE_FAILED", f"Failed to encode 16-bit {ext}.")
        dest.write_bytes(encoded.tobytes())
        filename = f"{slug}-depth-16bit{ext}"
    else:
        # 8-bit PNG (or colorized palette PNG/TIFF)
        rgb8 = render_adjusted_rgb_8bit(base_prox, adjustments)
        out_w, out_h = orig_w, orig_h
        ext = ".tiff" if export_format == "tiff_16bit" else ".png"
        mime = "image/tiff" if ext == ".tiff" else "image/png"
        storage_key = f"{project_id}/{export_id}{ext}"
        dest = (exports_dir / storage_key).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        if is_grayscale:
            Image.fromarray(rgb8[:, :, 0]).save(
                dest, format="TIFF" if ext == ".tiff" else "PNG"
            )
        else:
            Image.fromarray(rgb8).save(
                dest, format="TIFF" if ext == ".tiff" else "PNG"
            )
        suffix = f"depth-{adjustments.colormap}"
        filename = f"{slug}-{suffix}{ext}"

    return RenderedImageExport(
        export_id=export_id,
        storage_key=storage_key,
        filename=filename,
        mime_type=mime,
        file_size_bytes=dest.stat().st_size,
        width=out_w,
        height=out_h,
    )
