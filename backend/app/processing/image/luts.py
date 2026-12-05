"""Domain 5 — Shared post-processing pipeline & 256-stop depth colormap LUTs.

Shared Adjustment Order (identical to `frontend/src/lib/depth-luts.ts`):
Given base proximity `field` in `[0.0, 1.0]` (`1.0` = Near / White, `0.0` = Far / Black):
1. Robust Percentile Normalization (`[percentile_low, percentile_high]` when `percentile_norm=True`)
2. Gaussian Smoothing (`sigma = gaussian_smoothing` when `> 0.05`)
3. Edge-Preserving Bilateral Filtering (`strength = edge_refinement` when `> 0.02`)
4. Near / Far Plane Clipping (`(field - near_clip) / max(far_clip - near_clip, 0.01)`)
5. Gamma Curve (`v ** (1.0 / gamma)`)
6. Contrast & Brightness (`(v - 0.5) * contrast + 0.5 + brightness`)
7. Inversion & 256-entry RGB Lookup Table (`grayscale`, `inferno`, `magma`, `plasma`, `viridis`, `turbo`, `coolwarm`)
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import cv2
import numpy as np

SUPPORTED_COLORMAPS = frozenset(
    {
        "grayscale",
        "grayscale-inverted",
        "inferno",
        "magma",
        "plasma",
        "viridis",
        "turbo",
        "coolwarm",
    }
)

LUT_STOPS: dict[str, tuple[tuple[int, int, int], ...]] = {
    "inferno": (
        (0, 0, 4),
        (27, 12, 65),
        (74, 12, 107),
        (120, 28, 109),
        (165, 44, 96),
        (207, 68, 70),
        (237, 105, 37),
        (251, 155, 6),
        (247, 209, 61),
        (252, 255, 164),
    ),
    "magma": (
        (0, 0, 4),
        (24, 15, 61),
        (68, 15, 118),
        (114, 31, 129),
        (158, 47, 127),
        (205, 64, 113),
        (241, 96, 93),
        (253, 150, 104),
        (254, 201, 141),
        (252, 253, 191),
    ),
    "plasma": (
        (13, 8, 135),
        (65, 4, 157),
        (106, 0, 168),
        (143, 13, 164),
        (177, 42, 144),
        (204, 71, 120),
        (225, 100, 98),
        (242, 132, 75),
        (252, 166, 54),
        (240, 249, 33),
    ),
    "viridis": (
        (68, 1, 84),
        (72, 36, 117),
        (65, 68, 135),
        (53, 95, 141),
        (42, 120, 142),
        (33, 145, 140),
        (34, 168, 132),
        (68, 191, 112),
        (122, 209, 81),
        (253, 231, 37),
    ),
    "turbo": (
        (48, 18, 59),
        (68, 84, 196),
        (43, 156, 232),
        (26, 211, 183),
        (102, 244, 107),
        (194, 241, 52),
        (248, 195, 58),
        (246, 118, 29),
        (206, 46, 17),
        (122, 4, 3),
    ),
    "coolwarm": (
        (59, 76, 192),
        (98, 130, 234),
        (141, 176, 254),
        (184, 208, 249),
        (221, 221, 221),
        (245, 196, 173),
        (244, 154, 123),
        (222, 96, 77),
        (180, 4, 38),
    ),
}


@dataclass(frozen=True)
class DepthAdjustmentParams:
    """Non-destructive visual grading parameters shared between editor & exporter."""

    colormap: str = "grayscale"
    invert: bool = False
    near_clip: float = 0.0
    far_clip: float = 1.0
    gamma: float = 1.0
    contrast: float = 1.0
    brightness: float = 0.0
    percentile_norm: bool = True
    percentile_low: float = 1.0
    percentile_high: float = 99.0
    gaussian_smoothing: float = 0.0
    edge_refinement: float = 0.0


@lru_cache(maxsize=32)
def get_depth_lut_rgb(colormap: str, invert: bool = False) -> np.ndarray:
    """Build a 256x3 uint8 RGB lookup table matching frontend `getDepthLut`."""
    cmap = colormap if colormap in SUPPORTED_COLORMAPS else "grayscale"
    table = np.zeros((256, 3), dtype=np.uint8)

    for i in range(256):
        raw_t = i / 255.0
        t = 1.0 - raw_t if invert else raw_t

        if cmap == "grayscale":
            v = int(round(t * 255.0))
            table[i] = (v, v, v)
        elif cmap == "grayscale-inverted":
            v = int(round((1.0 - t) * 255.0))
            table[i] = (v, v, v)
        else:
            stops = LUT_STOPS.get(cmap, LUT_STOPS["inferno"])
            scaled = t * (len(stops) - 1)
            lo = int(np.floor(scaled))
            hi = min(len(stops) - 1, lo + 1)
            frac = scaled - lo
            r = int(round(stops[lo][0] + (stops[hi][0] - stops[lo][0]) * frac))
            g = int(round(stops[lo][1] + (stops[hi][1] - stops[lo][1]) * frac))
            b = int(round(stops[lo][2] + (stops[hi][2] - stops[lo][2]) * frac))
            table[i] = (
                max(0, min(255, r)),
                max(0, min(255, g)),
                max(0, min(255, b)),
            )

    return table


def apply_depth_adjustments_pre_lut(
    base_proximity_01: np.ndarray,
    adj: DepthAdjustmentParams,
) -> np.ndarray:
    """Apply steps 1..6 of the shared adjustment order, returning float32 in [0, 1] pre-invert."""
    field = np.asarray(base_proximity_01, dtype=np.float32)
    field = np.clip(field, 0.0, 1.0)

    # 1. Configurable robust percentile normalization
    if adj.percentile_norm:
        p_lo = max(0.0, min(49.0, float(adj.percentile_low)))
        p_hi = min(100.0, max(p_lo + 1.0, float(adj.percentile_high)))
        low_val, high_val = np.percentile(field, [p_lo, p_hi])
        span = float(high_val - low_val)
        if span > 1e-6:
            field = np.clip((field - float(low_val)) / span, 0.0, 1.0)

    # 2. Gaussian smoothing
    if adj.gaussian_smoothing > 0.05:
        sigma = float(min(12.0, max(0.05, adj.gaussian_smoothing)))
        field = cv2.GaussianBlur(field, ksize=(0, 0), sigmaX=sigma, sigmaY=sigma)
        field = np.clip(field, 0.0, 1.0)

    # 3. Edge-preserving bilateral filtering
    if adj.edge_refinement > 0.02:
        strength = float(min(1.0, max(0.0, adj.edge_refinement)))
        sigma_color = 0.06 + strength * 0.14
        sigma_space = 1.5 + strength * 2.5
        filtered = cv2.bilateralFilter(
            np.ascontiguousarray(field, dtype=np.float32),
            d=5,
            sigmaColor=sigma_color,
            sigmaSpace=sigma_space,
        )
        field = field + (filtered - field) * strength
        field = np.clip(field, 0.0, 1.0)

    # 4. Near & Far plane clipping
    near = min(float(adj.near_clip), float(adj.far_clip) - 0.01)
    far = max(float(adj.far_clip), near + 0.01)
    clip_span = max(0.01, far - near)
    v = np.clip((field - near) / clip_span, 0.0, 1.0)

    # 5. Gamma curve
    inv_gamma = 1.0 / max(0.1, float(adj.gamma))
    if abs(inv_gamma - 1.0) > 1e-4:
        v = np.power(v, inv_gamma, dtype=np.float32)

    # 6. Contrast & Brightness
    v = (v - 0.5) * float(adj.contrast) + 0.5 + float(adj.brightness)
    return np.clip(v, 0.0, 1.0).astype(np.float32, copy=False)


def render_adjusted_grayscale_16bit(
    base_proximity_01: np.ndarray,
    adj: DepthAdjustmentParams,
) -> np.ndarray:
    """Render continuous 16-bit (uint16 0..65535) grayscale depth map including inversion."""
    v = apply_depth_adjustments_pre_lut(base_proximity_01, adj)
    effective_invert = bool(adj.invert) ^ (adj.colormap == "grayscale-inverted")
    if effective_invert:
        v = 1.0 - v
    return np.round(v * 65535.0).astype(np.uint16)


def render_adjusted_rgb_8bit(
    base_proximity_01: np.ndarray,
    adj: DepthAdjustmentParams,
) -> np.ndarray:
    """Render 8-bit RGB (HxWx3 uint8) depth map via shared 256-entry LUT."""
    v = apply_depth_adjustments_pre_lut(base_proximity_01, adj)
    indices = np.round(v * 255.0).astype(np.uint8)
    lut = get_depth_lut_rgb(adj.colormap, invert=adj.invert)
    return lut[indices]
