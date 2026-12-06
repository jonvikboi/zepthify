"""Root v1 API router aggregating domain endpoints."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.v1.auth import router as auth_router
from app.api.v1.health import router as health_router
from app.api.v1.inference import (
    exports_download_router,
    inference_projects_router,
    jobs_router,
    models_router,
)
from app.api.v1.projects import (
    depth_router,
    exports_router,
    media_router,
    projects_router,
)
from app.api.v1.settings import settings_router

api_v1_router = APIRouter()
api_v1_router.include_router(health_router)
api_v1_router.include_router(auth_router)
api_v1_router.include_router(settings_router)
api_v1_router.include_router(models_router)
api_v1_router.include_router(jobs_router)
api_v1_router.include_router(projects_router)
api_v1_router.include_router(inference_projects_router)
api_v1_router.include_router(media_router)
api_v1_router.include_router(depth_router)
api_v1_router.include_router(exports_router)
api_v1_router.include_router(exports_download_router)
