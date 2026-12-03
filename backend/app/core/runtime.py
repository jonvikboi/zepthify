"""Non-destructive runtime capability probe (zero checkpoint downloads)."""

from __future__ import annotations

import importlib.util
import platform
import shutil
from typing import Any

from app.core.config import get_settings


def resolve_ffmpeg_binary() -> str | None:
    """Locate configured FFmpeg executable, system PATH binary, or imageio-ffmpeg fallback."""
    settings = get_settings()
    if settings.ffmpeg_binary:
        explicit = shutil.which(settings.ffmpeg_binary) or settings.ffmpeg_binary
        if shutil.which(explicit) or (explicit and shutil.os.path.isfile(explicit)):
            return explicit

    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg

    if importlib.util.find_spec("imageio_ffmpeg") is not None:
        try:
            import imageio_ffmpeg

            return imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            return None
    return None


def probe_runtime_capabilities() -> dict[str, Any]:
    """Inspect local Python, PyTorch CUDA, Depth Anything 3, and FFmpeg availability."""
    torch_installed = importlib.util.find_spec("torch") is not None
    cuda_available = False
    gpu_name: str | None = None
    vram_total_mb: int | None = None

    if torch_installed:
        try:
            import torch

            cuda_available = bool(torch.cuda.is_available())
            if cuda_available and torch.cuda.device_count() > 0:
                props = torch.cuda.get_device_properties(0)
                gpu_name = props.name
                vram_total_mb = int(props.total_memory // (1024 * 1024))
        except Exception:
            cuda_available = False

    da3_available = importlib.util.find_spec("depth_anything_3") is not None
    ffmpeg_path = resolve_ffmpeg_binary()

    return {
        "python_version": platform.python_version(),
        "torch_installed": torch_installed,
        "cuda_available": cuda_available,
        "gpu_name": gpu_name,
        "vram_total_mb": vram_total_mb,
        "da3_package_available": da3_available,
        "ffmpeg_available": ffmpeg_path is not None,
    }
