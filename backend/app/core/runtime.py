"""Non-destructive runtime capability probe & FFmpeg/FFprobe binary resolvers."""

from __future__ import annotations

import importlib.util
import os
import platform
import shutil
from pathlib import Path
from typing import Any

from app.core.config import BACKEND_ROOT, get_settings

TOOLS_FFMPEG_BIN = (BACKEND_ROOT.parent / ".tools" / "ffmpeg" / "bin").resolve()


def resolve_ffmpeg_binary() -> str | None:
    """Locate configured FFmpeg executable, system PATH, .tools/ffmpeg, or imageio-ffmpeg."""
    settings = get_settings()
    if settings.ffmpeg_binary:
        explicit = shutil.which(settings.ffmpeg_binary) or settings.ffmpeg_binary
        if shutil.which(explicit) or (explicit and os.path.isfile(explicit)):
            return explicit

    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg

    local_tool = TOOLS_FFMPEG_BIN / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    if local_tool.is_file():
        return str(local_tool)

    if importlib.util.find_spec("imageio_ffmpeg") is not None:
        try:
            import imageio_ffmpeg

            return imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            return None
    return None


def resolve_ffprobe_binary() -> str | None:
    """Locate configured FFprobe executable, system PATH, or .tools/ffmpeg/bin/ffprobe."""
    settings = get_settings()
    if settings.ffprobe_binary:
        explicit = shutil.which(settings.ffprobe_binary) or settings.ffprobe_binary
        if shutil.which(explicit) or (explicit and os.path.isfile(explicit)):
            return explicit

    system_ffprobe = shutil.which("ffprobe")
    if system_ffprobe:
        return system_ffprobe

    local_tool = TOOLS_FFMPEG_BIN / ("ffprobe.exe" if os.name == "nt" else "ffprobe")
    if local_tool.is_file():
        return str(local_tool)

    # Also check sibling of resolved ffmpeg binary if present
    ffmpeg_bin = resolve_ffmpeg_binary()
    if ffmpeg_bin:
        sibling = Path(ffmpeg_bin).parent / ("ffprobe.exe" if os.name == "nt" else "ffprobe")
        if sibling.is_file():
            return str(sibling)

    return None


def probe_runtime_capabilities() -> dict[str, Any]:
    """Inspect local Python, PyTorch CUDA, Depth Anything 3, FFmpeg, and FFprobe availability."""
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
    ffprobe_path = resolve_ffprobe_binary()

    return {
        "python_version": platform.python_version(),
        "torch_installed": torch_installed,
        "cuda_available": cuda_available,
        "gpu_name": gpu_name,
        "vram_total_mb": vram_total_mb,
        "da3_package_available": da3_available,
        "ffmpeg_available": ffmpeg_path is not None,
        "ffprobe_available": ffprobe_path is not None,
    }
