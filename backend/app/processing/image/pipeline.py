"""Domain 5 — 12-Step Image Depth Processing Pipeline & Prediction Cache Helpers.

Depth Anything 3 Output Convention (verified from `ByteDance-Seed/Depth-Anything-3`):
- `prediction.depth` (`float32`, shape `(N, H, W)`) represents positive depth distance `Z > 0`
  (`activation="exp"` in `model/dpt.py`), where **smaller `Z` = NEAR** and **larger `Z` = FAR**.
- `DA3MONO-LARGE` also outputs `prediction.sky` (`bool`), marking infinite-distance sky pixels.
- Zepthify converts `Z` to inverse depth / proximity `1.0 / max(Z, 1e-6)` so display convention
  defaults to **near-white (`1.0` / `255`) and far-black (`0.0` / `0`)** while keeping the raw
  `float32` `Z` array untouched on disk (`*_raw.npy`).
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

from app.processing.image.luts import (
    SUPPORTED_COLORMAPS,
    DepthAdjustmentParams,
    render_adjusted_rgb_8bit,
)
from app.processing.image.media_io import IMAGE_MIME_TYPES, sniff_mime_type

MAX_IMAGE_DIMENSION = 12_000
MAX_DECODED_PIXELS = 64_000_000


class ImagePipelineError(Exception):
    """Structured image validation or depth post-processing error."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class DecodedImageInput:
    """Validated, EXIF-normalized RGB source image ready for DA3 inference."""

    rgb_uint8: np.ndarray  # Shape (H_orig, W_orig, 3) uint8
    width: int
    height: int
    mime_type: str
    file_size_bytes: int
    file_sha256: str


@dataclass(frozen=True)
class ProcessedDepthArtifacts:
    """Generated cache keys & statistics for a completed image depth prediction."""

    raw_cache_key: str  # <project_id>/<depth_id>_raw.npy (untouched float32 Z)
    preview_16bit_key: str  # <project_id>/<depth_id>_norm16.png (uint16 0..65535 base proximity)
    preview_8bit_key: str  # <project_id>/<depth_id>_gray8.png (uint8 robust percentile near-white/far-black)
    color_preview_key: str | None  # Optional <project_id>/<depth_id>_color.png
    aux_key: str | None  # Optional <project_id>/<depth_id>_aux.npz (sky/conf masks)
    width: int
    height: int
    min_depth: float
    max_depth: float
    normalization_mode: str


def compute_inference_cache_signature(
    *,
    file_sha256: str,
    model_id: str,
    process_res: int,
    device_type: str,
    percentile_low: float = 1.0,
    percentile_high: float = 99.0,
) -> str:
    """Deterministic SHA-256 signature for caching raw predictions across visual edits."""
    payload = (
        f"v1|{file_sha256}|{model_id}|{int(process_res)}|"
        f"{device_type.lower()}|{percentile_low:.2f}|{percentile_high:.2f}"
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def load_and_validate_source_image(
    source_path: Path,
    *,
    max_upload_mb: int = 50,
) -> DecodedImageInput:
    """Steps 1–3: Validate format/size/dimensions, apply EXIF orientation, and decode RGB."""
    if not source_path.is_file():
        raise ImagePipelineError("MEDIA_NOT_FOUND", "Source image file is missing on disk.")

    raw_bytes = source_path.read_bytes()
    file_size = len(raw_bytes)
    if file_size == 0:
        raise ImagePipelineError("VALIDATION_ERROR", "Source image file is empty.")

    max_bytes = max_upload_mb * 1024 * 1024
    if file_size > max_bytes:
        raise ImagePipelineError(
            "PAYLOAD_TOO_LARGE",
            f"Source image exceeds maximum allowed size of {max_upload_mb} MB.",
        )

    mime_type = sniff_mime_type(raw_bytes[:32], None, source_path.name)
    if mime_type not in IMAGE_MIME_TYPES:
        raise ImagePipelineError(
            "UNSUPPORTED_MEDIA_TYPE",
            "Unsupported image format. Expected JPEG, PNG, WebP, TIFF, or HEIC.",
        )

    file_sha256 = hashlib.sha256(raw_bytes).hexdigest()

    try:
        with Image.open(source_path) as raw_img:
            oriented = ImageOps.exif_transpose(raw_img)
            width, height = oriented.size
            if width < 2 or height < 2:
                raise ImagePipelineError(
                    "VALIDATION_ERROR",
                    f"Image dimensions ({width}x{height}) are too small for depth estimation.",
                )
            if width > MAX_IMAGE_DIMENSION or height > MAX_IMAGE_DIMENSION:
                raise ImagePipelineError(
                    "VALIDATION_ERROR",
                    f"Image dimensions ({width}x{height}) exceed {MAX_IMAGE_DIMENSION}px safety limit.",
                )
            if width * height > MAX_DECODED_PIXELS:
                raise ImagePipelineError(
                    "VALIDATION_ERROR",
                    "Image pixel count exceeds 64 MP local memory safety limit.",
                )
            rgb_img = oriented.convert("RGB")
            rgb_arr = np.asarray(rgb_img, dtype=np.uint8).copy()
    except ImagePipelineError:
        raise
    except Exception as exc:
        raise ImagePipelineError(
            "VALIDATION_ERROR",
            f"Failed to decode source image: {exc}",
        ) from exc

    return DecodedImageInput(
        rgb_uint8=rgb_arr,
        width=width,
        height=height,
        mime_type=mime_type,
        file_size_bytes=file_size,
        file_sha256=file_sha256,
    )


def sanitize_predicted_depth(raw_depth: np.ndarray) -> tuple[np.ndarray, float, float]:
    """Steps 5–6: Validate 2D depth prediction and sanitize any non-finite/non-positive values."""
    arr = np.asarray(raw_depth, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[0] < 2 or arr.shape[1] < 2:
        raise ImagePipelineError(
            "INFERENCE_OUTPUT_INVALID",
            f"Invalid predicted depth shape {arr.shape}; expected 2D (H, W).",
        )

    finite_pos_mask = np.isfinite(arr) & (arr > 0.0)
    if not np.any(finite_pos_mask):
        finite_any = np.isfinite(arr)
        if not np.any(finite_any):
            raise ImagePipelineError(
                "INFERENCE_OUTPUT_INVALID",
                "Predicted depth map contains no finite values.",
            )
        # Shift non-positive finite predictions safely above 1e-6 if encountered
        min_any = float(np.min(arr[finite_any]))
        shifted = arr - min_any + 1e-3
        finite_pos_mask = np.isfinite(shifted) & (shifted > 0.0)
        arr = shifted

    valid_vals = arr[finite_pos_mask]
    min_pos = max(float(np.min(valid_vals)), 1e-6)
    max_pos = max(float(np.max(valid_vals)), min_pos + 1e-6)

    sanitized = arr.copy()
    nan_or_neg = np.isnan(sanitized) | np.isneginf(sanitized) | (sanitized <= 0.0)
    pos_inf = np.isposinf(sanitized)
    sanitized[nan_or_neg] = min_pos
    sanitized[pos_inf] = max_pos

    return sanitized.astype(np.float32, copy=False), min_pos, max_pos


def raw_depth_to_base_proximity(
    sanitized_depth_f32: np.ndarray,
    *,
    sky_mask: np.ndarray | None = None,
    target_width: int,
    target_height: int,
) -> np.ndarray:
    """Convert positive distance Z -> [0, 1] near-white/far-black proximity at target (W, H)."""
    prox = 1.0 / np.maximum(sanitized_depth_f32, 1e-6)

    if sky_mask is not None and sky_mask.shape == prox.shape:
        non_sky = ~sky_mask
        if np.any(sky_mask) and np.any(non_sky):
            prox[sky_mask] = float(np.min(prox[non_sky]))

    if prox.shape[1] != target_width or prox.shape[0] != target_height:
        prox = cv2.resize(
            prox.astype(np.float32, copy=False),
            (int(target_width), int(target_height)),
            interpolation=cv2.INTER_CUBIC,
        )

    p_min = float(np.min(prox))
    p_max = float(np.max(prox))
    span = p_max - p_min
    if span <= 1e-8:
        return np.zeros((target_height, target_width), dtype=np.float32)

    base_01 = (prox - p_min) / span
    return np.clip(base_01, 0.0, 1.0).astype(np.float32, copy=False)


def normalize_proximity_percentile(
    base_proximity_01: np.ndarray,
    *,
    percentile_low: float = 1.0,
    percentile_high: float = 99.0,
) -> np.ndarray:
    """Step 8: Normalize proximity using configurable robust percentile range -> [0, 1]."""
    p_lo = max(0.0, min(49.0, float(percentile_low)))
    p_hi = min(100.0, max(p_lo + 1.0, float(percentile_high)))
    lo_val, hi_val = np.percentile(base_proximity_01, [p_lo, p_hi])
    span = float(hi_val - lo_val)
    if span <= 1e-6:
        return np.clip(base_proximity_01, 0.0, 1.0).astype(np.float32, copy=False)
    normed = (base_proximity_01 - float(lo_val)) / span
    return np.clip(normed, 0.0, 1.0).astype(np.float32, copy=False)


def write_png_uint16(path: Path, arr_u16: np.ndarray) -> None:
    """Write lossless 16-bit single-channel grayscale PNG."""
    path.parent.mkdir(parents=True, exist_ok=True)
    ok, encoded = cv2.imencode(".png", np.ascontiguousarray(arr_u16, dtype=np.uint16))
    if not ok:
        raise ImagePipelineError("STORAGE_WRITE_FAILED", f"Failed to encode 16-bit PNG: {path.name}")
    path.write_bytes(encoded.tobytes())


def write_png_uint8_gray(path: Path, arr_u8: np.ndarray) -> None:
    """Write lossless 8-bit grayscale PNG."""
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr_u8).save(path, format="PNG", optimize=True)


def write_png_rgb8(path: Path, rgb_u8: np.ndarray) -> None:
    """Write 8-bit RGB PNG."""
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb_u8).save(path, format="PNG", optimize=True)


def save_depth_prediction_artifacts(
    *,
    depth_cache_dir: Path,
    project_id: str,
    depth_id: str,
    raw_depth_f32: np.ndarray,
    confidence_f32: np.ndarray | None,
    sky_mask: np.ndarray | None,
    orig_width: int,
    orig_height: int,
    percentile_low: float = 1.0,
    percentile_high: float = 99.0,
    colorize_colormap: str | None = None,
) -> ProcessedDepthArtifacts:
    """Steps 5–12: Sanitize raw prediction, persist .npy + 16-bit base + 8-bit & color previews."""
    sanitized_z, min_z, max_z = sanitize_predicted_depth(raw_depth_f32)

    proj_cache_dir = (depth_cache_dir / project_id).resolve()
    proj_cache_dir.mkdir(parents=True, exist_ok=True)

    # Step 7: Save untouched sanitized raw prediction as float32 NumPy .npy
    raw_key = f"{project_id}/{depth_id}_raw.npy"
    np.save(depth_cache_dir / raw_key, sanitized_z)

    aux_key: str | None = None
    if confidence_f32 is not None or sky_mask is not None:
        aux_key = f"{project_id}/{depth_id}_aux.npz"
        aux_payload: dict[str, np.ndarray] = {}
        if confidence_f32 is not None:
            aux_payload["conf"] = np.asarray(confidence_f32, dtype=np.float32)
        if sky_mask is not None:
            aux_payload["sky"] = np.asarray(sky_mask, dtype=bool)
        np.savez_compressed(depth_cache_dir / aux_key, **aux_payload)

    # Step 8: Near-white (1.0) / far-black (0.0) proximity upsampled to exact (W_orig, H_orig)
    base_prox_01 = raw_depth_to_base_proximity(
        sanitized_z,
        sky_mask=sky_mask,
        target_width=orig_width,
        target_height=orig_height,
    )

    # Lossless 16-bit base proximity PNG (enables live percentile toggle + 16-bit export)
    norm16_key = f"{project_id}/{depth_id}_norm16.png"
    norm16_arr = np.round(base_prox_01 * 65535.0).astype(np.uint16)
    write_png_uint16(depth_cache_dir / norm16_key, norm16_arr)

    # Step 9: 8-bit grayscale preview normalized with configurable robust percentile range
    pct_norm_01 = normalize_proximity_percentile(
        base_prox_01,
        percentile_low=percentile_low,
        percentile_high=percentile_high,
    )
    gray8_key = f"{project_id}/{depth_id}_gray8.png"
    gray8_arr = np.round(pct_norm_01 * 255.0).astype(np.uint8)
    write_png_uint8_gray(depth_cache_dir / gray8_key, gray8_arr)

    # Step 10: Optional colorized depth preview
    color_key: str | None = None
    if (
        colorize_colormap
        and colorize_colormap in SUPPORTED_COLORMAPS
        and colorize_colormap not in ("grayscale", "grayscale-inverted")
    ):
        color_key = f"{project_id}/{depth_id}_color.png"
        color_rgb = render_adjusted_rgb_8bit(
            base_prox_01,
            DepthAdjustmentParams(
                colormap=colorize_colormap,
                percentile_norm=True,
                percentile_low=percentile_low,
                percentile_high=percentile_high,
            ),
        )
        write_png_rgb8(depth_cache_dir / color_key, color_rgb)

    norm_label = f"percentile_{int(round(percentile_low))}_{int(round(percentile_high))}"
    return ProcessedDepthArtifacts(
        raw_cache_key=raw_key,
        preview_16bit_key=norm16_key,
        preview_8bit_key=gray8_key,
        color_preview_key=color_key,
        aux_key=aux_key,
        width=orig_width,
        height=orig_height,
        min_depth=round(min_z, 6),
        max_depth=round(max_z, 6),
        normalization_mode=norm_label,
    )
