"""Domain 4 — Approved Depth Anything 3 model metadata registry (no checkpoint downloads)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class DA3ModelSpec:
    """Static metadata & 6 GB VRAM bounds for approved Depth Anything 3 models."""

    id: str
    preset: str
    label: str
    backbone: str
    params_millions: int
    supports_confidence: bool
    supports_temporal_attention: bool
    default_process_res: int
    allowed_process_res: tuple[int, ...]
    recommended_vram_mb: int


APPROVED_DA3_MODELS: tuple[DA3ModelSpec, ...] = (
    DA3ModelSpec(
        id="depth-anything/DA3-SMALL",
        preset="da3-small",
        label="DA3 Small (Fast & Temporal)",
        backbone="vits",
        params_millions=80,
        supports_confidence=True,
        supports_temporal_attention=True,
        default_process_res=504,
        allowed_process_res=(378, 504, 644, 756, 896, 1008),
        recommended_vram_mb=1800,
    ),
    DA3ModelSpec(
        id="depth-anything/DA3-BASE",
        preset="da3-base",
        label="DA3 Base (Balanced Studio)",
        backbone="vitb",
        params_millions=120,
        supports_confidence=True,
        supports_temporal_attention=True,
        default_process_res=504,
        allowed_process_res=(378, 504, 644, 756, 896, 1008),
        recommended_vram_mb=2600,
    ),
    DA3ModelSpec(
        id="depth-anything/DA3MONO-LARGE",
        preset="da3mono-large",
        label="DA3 Mono Large (Maximum Detail)",
        backbone="vitl",
        params_millions=335,
        supports_confidence=False,
        supports_temporal_attention=False,
        default_process_res=504,
        allowed_process_res=(378, 504, 644, 756, 896),
        recommended_vram_mb=3900,
    ),
)
