"""Zepthify FastAPI application entry point."""

from __future__ import annotations

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.errors import register_exception_handlers
from app.api.router import api_v1_router
from app.core.config import get_settings
from app.jobs.manager import get_job_manager
from app.storage.manager import StorageManager


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Initialize required local storage directories, HF cache path, and GPU worker."""
    settings = get_settings()
    storage = StorageManager(settings)
    storage.ensure_directories()
    os.environ.setdefault("HF_HOME", str(storage.models_cache_dir))
    os.environ.setdefault("MPLCONFIGDIR", str(storage.temp_dir / "matplotlib"))
    job_mgr = get_job_manager()
    job_mgr.start()
    try:
        yield
    finally:
        job_mgr.stop(timeout=2.0)


def create_app() -> FastAPI:
    """Construct and configure the FastAPI application instance."""
    settings = get_settings()
    application = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="Local-first AI depth estimation studio backend powered by Depth Anything 3.",
        lifespan=lifespan,
    )

    register_exception_handlers(application)

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Accept", "X-CSRF-Token", "X-Requested-With"],
    )

    application.include_router(api_v1_router, prefix=settings.api_v1_prefix)

    @application.get("/health", include_in_schema=False)
    def root_health_redirect_alias() -> dict[str, str]:
        return {"status": "ok", "api_v1_health": f"{settings.api_v1_prefix}/health"}

    return application


app = create_app()
