"""Health and runtime readiness endpoint (/api/v1/health)."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.runtime import probe_runtime_capabilities

router = APIRouter(tags=["system"])


class RuntimeInfo(BaseModel):
    python_version: str
    torch_installed: bool
    cuda_available: bool
    gpu_name: str | None
    vram_total_mb: int | None
    da3_package_available: bool
    ffmpeg_available: bool
    ffprobe_available: bool = False


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    environment: str
    timestamp: str
    runtime: RuntimeInfo


@router.get("/health", response_model=HealthResponse, summary="Backend readiness & runtime probe")
def get_health() -> HealthResponse:
    """Return service status and non-destructive CUDA / DA3 / FFmpeg capability flags."""
    settings = get_settings()
    runtime_data = probe_runtime_capabilities()
    return HealthResponse(
        status="ok",
        service="zepthify-backend",
        version=settings.app_version,
        environment=settings.app_env,
        timestamp=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        runtime=RuntimeInfo(**runtime_data),
    )
