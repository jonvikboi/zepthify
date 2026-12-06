"""Domain 6 — Scene-Aware, Motion-Gated Temporal Depth Consistency & Raw Output Engine.

Monocular frame-by-frame depth predictions (such as Depth Anything 3 with batch size 1)
estimate relative scale independently per frame, which can cause global scale breathing
and local background flicker across consecutive video frames.

This module implements a configurable stabilization pipeline alongside a pure `raw`
(unstabilized) output path:
1. Scene-cut detection via downsampled luma MAD + normalized histogram distance; resets
   temporal state immediately at shot boundaries so cuts never ghost across scenes.
2. Consecutive-frame robust affine scale-and-shift alignment on low-motion pixels
   (damped toward unity so gradual camera dollies are preserved without runaway drift).
3. Rolling shot-level robust percentile (`[p_low, p_high]`) normalization over time.
4. Optional motion-gated bilateral temporal EMA (`temporal_smoothing`), weighting static
   regions smoothly while snapping moving foreground objects to current predictions to
   avoid ghost trails and lag.

Limitations (documented honestly):
- Temporal post-stabilization mitigates monocular scale flicker in single-camera shots
  but is not a substitute for multi-view metric geometry; fast occlusions, specular
  surfaces, or heavy motion blur can still exhibit residual depth shimmer. A `raw`
  unstabilized mode is always retained for comparison and export.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

THUMB_W = 64
THUMB_H = 36


@dataclass(frozen=True)
class TemporalStabilizationConfig:
    enabled: bool = True
    percentile_low: float = 1.0
    percentile_high: float = 99.0
    scene_cut_threshold: float = 0.28
    enable_scale_shift: bool = True
    range_ema_alpha: float = 0.20
    temporal_smoothing: float = 0.25  # 0.0 disables EMA; up to 0.85
    motion_luma_sigma: float = 0.09
    motion_depth_sigma: float = 0.14


@dataclass(frozen=True)
class FrameStabilityInfo:
    frame_index: int
    scene_cut: bool
    scene_score: float
    scale_factor: float
    shift_offset: float


def compute_luma_thumb(rgb_uint8: np.ndarray) -> np.ndarray:
    """Downsample an RGB uint8 frame to a 36x64 float32 [0, 1] luma thumbnail."""
    small = cv2.resize(rgb_uint8, (THUMB_W, THUMB_H), interpolation=cv2.INTER_AREA)
    luma = (
        0.299 * small[:, :, 0].astype(np.float32)
        + 0.587 * small[:, :, 1].astype(np.float32)
        + 0.114 * small[:, :, 2].astype(np.float32)
    ) / 255.0
    return np.clip(luma, 0.0, 1.0)


def compute_scene_change_score(prev_luma: np.ndarray, curr_luma: np.ndarray) -> float:
    """Combine spatial luma MAD and 16-bin luma histogram L1 distance in [0, 1]."""
    mad = float(np.mean(np.abs(curr_luma - prev_luma)))
    h1, _ = np.histogram(prev_luma, bins=16, range=(0.0, 1.0))
    h2, _ = np.histogram(curr_luma, bins=16, range=(0.0, 1.0))
    n1 = h1.astype(np.float32) / max(1, prev_luma.size)
    n2 = h2.astype(np.float32) / max(1, curr_luma.size)
    hist_l1 = 0.5 * float(np.sum(np.abs(n1 - n2)))
    return 0.65 * mad + 0.35 * hist_l1


def normalize_single_frame_raw(
    inv_z: np.ndarray,
    *,
    percentile_low: float = 1.0,
    percentile_high: float = 99.0,
) -> np.ndarray:
    """Pure independent per-frame robust percentile normalization -> [0, 1] float32."""
    p_lo = max(0.0, min(49.0, float(percentile_low)))
    p_hi = min(100.0, max(p_lo + 1.0, float(percentile_high)))
    lo, hi = np.percentile(inv_z, [p_lo, p_hi])
    span = float(hi - lo)
    if span <= 1e-7:
        mn, mx = float(np.min(inv_z)), float(np.max(inv_z))
        if mx - mn <= 1e-7:
            return np.zeros_like(inv_z, dtype=np.float32)
        return np.clip((inv_z - mn) / (mx - mn), 0.0, 1.0).astype(np.float32, copy=False)
    return np.clip((inv_z - float(lo)) / span, 0.0, 1.0).astype(np.float32, copy=False)


class TemporalDepthStabilizer:
    """Streaming O(1)-memory temporal stabilizer for sequential video depth predictions."""

    def __init__(self, config: TemporalStabilizationConfig | None = None) -> None:
        self.config = config or TemporalStabilizationConfig()
        self._frame_idx = 0
        self._prev_luma_thumb: np.ndarray | None = None
        self._prev_aligned_inv_z: np.ndarray | None = None
        self._prev_norm_out: np.ndarray | None = None
        self._smooth_lo: float | None = None
        self._smooth_hi: float | None = None

    def reset(self) -> None:
        self._prev_luma_thumb = None
        self._prev_aligned_inv_z = None
        self._prev_norm_out = None
        self._smooth_lo = None
        self._smooth_hi = None

    def process_frame(
        self,
        luma_thumb_01: np.ndarray,
        raw_inv_z: np.ndarray,
    ) -> tuple[np.ndarray, np.ndarray, FrameStabilityInfo]:
        """Process one sequential frame, returning `(raw_norm_01, stabilized_norm_01, info)`."""
        idx = self._frame_idx
        self._frame_idx += 1

        inv_z = np.asarray(raw_inv_z, dtype=np.float32)
        raw_norm_01 = normalize_single_frame_raw(
            inv_z,
            percentile_low=self.config.percentile_low,
            percentile_high=self.config.percentile_high,
        )

        if not self.config.enabled:
            info = FrameStabilityInfo(
                frame_index=idx,
                scene_cut=(idx == 0),
                scene_score=0.0,
                scale_factor=1.0,
                shift_offset=0.0,
            )
            return raw_norm_01, raw_norm_01, info

        # 1. Scene-cut detection
        scene_score = 0.0
        is_cut = idx == 0 or self._prev_luma_thumb is None
        if not is_cut and self._prev_luma_thumb is not None:
            scene_score = compute_scene_change_score(self._prev_luma_thumb, luma_thumb_01)
            if scene_score >= self.config.scene_cut_threshold:
                is_cut = True

        if is_cut:
            self.reset()

        h, w = inv_z.shape[:2]

        # 2. Consecutive prediction affine scale-and-shift alignment on low-motion pixels
        scale_a = 1.0
        shift_b = 0.0
        aligned = inv_z

        if (
            self.config.enable_scale_shift
            and self._prev_aligned_inv_z is not None
            and self._prev_luma_thumb is not None
            and self._prev_aligned_inv_z.shape == inv_z.shape
        ):
            # Identify low-motion pixels at thumbnail grid, then sample corresponding depth
            luma_diff_small = np.abs(luma_thumb_01 - self._prev_luma_thumb)
            curr_small = cv2.resize(inv_z, (THUMB_W, THUMB_H), interpolation=cv2.INTER_AREA)
            prev_small = cv2.resize(
                self._prev_aligned_inv_z, (THUMB_W, THUMB_H), interpolation=cv2.INTER_AREA
            )

            static_mask = luma_diff_small < 0.08
            if int(np.count_nonzero(static_mask)) < (THUMB_W * THUMB_H) // 5:
                static_mask = np.ones_like(luma_diff_small, dtype=bool)

            x_vals = curr_small[static_mask]
            y_vals = prev_small[static_mask]

            # Robust median / IQR matching (resists moving foreground outliers)
            x_q25, x_med, x_q75 = np.percentile(x_vals, [25.0, 50.0, 75.0])
            y_q25, y_med, y_q75 = np.percentile(y_vals, [25.0, 50.0, 75.0])
            x_iqr = float(x_q75 - x_q25)
            y_iqr = float(y_q75 - y_q25)

            if x_iqr > 1e-6 and y_iqr > 1e-6:
                raw_scale = y_iqr / x_iqr
                # Clamp per-step correction and gently relax toward 1.0 to avoid long-shot drift
                clamped_scale = float(np.clip(raw_scale, 0.80, 1.25))
                scale_a = 0.90 * clamped_scale + 0.10 * 1.0
                raw_shift = float(y_med) - scale_a * float(x_med)
                shift_b = 0.90 * raw_shift
                aligned = np.maximum(scale_a * inv_z + shift_b, 0.0)

        # 3. Robust depth-range normalization smoothed over time within the current shot
        p_lo = max(0.0, min(49.0, float(self.config.percentile_low)))
        p_hi = min(100.0, max(p_lo + 1.0, float(self.config.percentile_high)))
        curr_lo_np, curr_hi_np = np.percentile(aligned, [p_lo, p_hi])
        curr_lo = float(curr_lo_np)
        curr_hi = float(curr_hi_np)

        alpha_r = float(np.clip(self.config.range_ema_alpha, 0.05, 1.0))
        if self._smooth_lo is None or self._smooth_hi is None:
            self._smooth_lo = curr_lo
            self._smooth_hi = curr_hi
        else:
            self._smooth_lo = (1.0 - alpha_r) * self._smooth_lo + alpha_r * curr_lo
            self._smooth_hi = (1.0 - alpha_r) * self._smooth_hi + alpha_r * curr_hi

        span = max(self._smooth_hi - self._smooth_lo, 1e-6)
        norm_curr = np.clip((aligned - self._smooth_lo) / span, 0.0, 1.0).astype(
            np.float32, copy=False
        )

        # 4. Motion-gated edge-aware temporal smoothing (prevents foreground ghosting/lag)
        smooth_strength = float(np.clip(self.config.temporal_smoothing, 0.0, 0.85))
        if (
            smooth_strength > 0.01
            and self._prev_norm_out is not None
            and self._prev_luma_thumb is not None
            and self._prev_norm_out.shape == norm_curr.shape
        ):
            luma_diff_small = np.abs(luma_thumb_01 - self._prev_luma_thumb)
            luma_diff_full = cv2.resize(
                luma_diff_small, (w, h), interpolation=cv2.INTER_LINEAR
            )
            depth_diff = np.abs(norm_curr - self._prev_norm_out)

            inv_luma_var = 1.0 / max(1e-4, self.config.motion_luma_sigma ** 2)
            inv_depth_var = 1.0 / max(1e-4, self.config.motion_depth_sigma ** 2)
            static_weight = np.exp(
                -(luma_diff_full * luma_diff_full) * inv_luma_var
                - (depth_diff * depth_diff) * inv_depth_var
            ).astype(np.float32, copy=False)

            blend = smooth_strength * static_weight
            stab_out = norm_curr + blend * (self._prev_norm_out - norm_curr)
            stab_out = np.clip(stab_out, 0.0, 1.0).astype(np.float32, copy=False)
        else:
            stab_out = norm_curr

        self._prev_luma_thumb = luma_thumb_01.copy()
        self._prev_aligned_inv_z = aligned.astype(np.float32, copy=True)
        self._prev_norm_out = stab_out.copy()

        info = FrameStabilityInfo(
            frame_index=idx,
            scene_cut=is_cut,
            scene_score=round(scene_score, 4),
            scale_factor=round(scale_a, 4),
            shift_offset=round(shift_b, 5),
        )
        return raw_norm_01, stab_out, info
