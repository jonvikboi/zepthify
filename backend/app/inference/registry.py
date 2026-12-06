"""Domain 4 — Approved Depth Anything 3 model metadata registry & retry advisor."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

DEFAULT_IMAGE_MODEL_ID = "depth-anything/DA3-BASE"
DEFAULT_VIDEO_MODEL_ID = "depth-anything/DA3-SMALL"
DA3_PATCH_MULTIPLE = 14


@dataclass(frozen=True)
class DA3ModelSpec:
    """Static metadata & 6 GB VRAM bounds for approved Depth Anything 3 models."""

    id: str
    preset: str
    tier: str
    label: str
    backbone: str
    params_millions: int
    supports_confidence: bool
    supports_sky_mask: bool
    supports_temporal_attention: bool
    default_process_res: int
    allowed_process_res: tuple[int, ...]
    recommended_vram_mb: int


APPROVED_DA3_MODELS: tuple[DA3ModelSpec, ...] = (
    DA3ModelSpec(
        id="depth-anything/DA3-SMALL",
        preset="da3-small",
        tier="fast",
        label="DA3 Small (Fast & Temporal)",
        backbone="vits",
        params_millions=80,
        supports_confidence=True,
        supports_sky_mask=False,
        supports_temporal_attention=True,
        default_process_res=504,
        allowed_process_res=(378, 504, 644, 756, 896, 1008),
        recommended_vram_mb=1800,
    ),
    DA3ModelSpec(
        id="depth-anything/DA3-BASE",
        preset="da3-base",
        tier="balanced",
        label="DA3 Base (Balanced Studio Default)",
        backbone="vitb",
        params_millions=120,
        supports_confidence=True,
        supports_sky_mask=False,
        supports_temporal_attention=True,
        default_process_res=504,
        allowed_process_res=(378, 504, 644, 756, 896, 1008),
        recommended_vram_mb=2600,
    ),
    DA3ModelSpec(
        id="depth-anything/DA3MONO-LARGE",
        preset="da3mono-large",
        tier="high_quality",
        label="DA3 Mono Large (Maximum Detail)",
        backbone="vitl",
        params_millions=335,
        supports_confidence=False,
        supports_sky_mask=True,
        supports_temporal_attention=False,
        default_process_res=504,
        allowed_process_res=(378, 504, 644, 756, 896),
        recommended_vram_mb=3900,
    ),
)

MODEL_SPEC_BY_ID: dict[str, DA3ModelSpec] = {spec.id: spec for spec in APPROVED_DA3_MODELS}
APPROVED_MODEL_BY_ID = MODEL_SPEC_BY_ID
ALLOWED_PROCESS_RESOLUTIONS: tuple[int, ...] = (378, 504, 644, 756, 896, 1008)

SMALLER_MODEL_FALLBACK_ORDER: dict[str, str | None] = {
    "depth-anything/DA3MONO-LARGE": "depth-anything/DA3-BASE",
    "depth-anything/DA3-BASE": "depth-anything/DA3-SMALL",
    "depth-anything/DA3-SMALL": None,
}


def get_model_spec(model_id: str) -> DA3ModelSpec | None:
    """Return the approved DA3ModelSpec or None if unsupported."""
    return MODEL_SPEC_BY_ID.get(model_id)


def suggest_reduced_retry(
    model_id: str,
    process_res: int,
    device: str,
    *,
    reason: str = "vram_exhausted",
) -> dict[str, Any]:
    """Build an explicit user-consent retry suggestion without mutating user settings."""
    if reason == "cuda_unavailable":
        fallback_model = (
            "depth-anything/DA3-SMALL"
            if model_id == "depth-anything/DA3MONO-LARGE"
            else model_id
        )
        fallback_res = min(process_res, 504)
        return {
            "reason": "cuda_unavailable",
            "requires_user_consent": True,
            "model_id": fallback_model,
            "process_res": fallback_res,
            "device": "cpu",
            "description": (
                f"Retry on CPU using {fallback_model.replace('depth-anything/', '')} "
                f"at {fallback_res}px."
            ),
        }

    spec = get_model_spec(model_id)
    resolutions = list(spec.allowed_process_res) if spec else [378, 504, 644, 756]
    lower_res_candidates = [r for r in resolutions if r < process_res]
    if lower_res_candidates:
        next_res = lower_res_candidates[-1]
        return {
            "reason": "vram_exhausted",
            "requires_user_consent": True,
            "model_id": model_id,
            "process_res": next_res,
            "device": device,
            "description": (
                f"Retry {model_id.replace('depth-anything/', '')} at lower resolution ({next_res}px)."
            ),
        }

    smaller_model = SMALLER_MODEL_FALLBACK_ORDER.get(model_id)
    if smaller_model is not None:
        return {
            "reason": "vram_exhausted",
            "requires_user_consent": True,
            "model_id": smaller_model,
            "process_res": 504,
            "device": device,
            "description": (
                f"Switch to smaller model {smaller_model.replace('depth-anything/', '')} at 504px."
            ),
        }

    return {
        "reason": "vram_exhausted",
        "requires_user_consent": True,
        "model_id": "depth-anything/DA3-SMALL",
        "process_res": 378,
        "device": "cpu",
        "description": "Retry on CPU using DA3-SMALL at 378px.",
    }
