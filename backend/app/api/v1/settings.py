"""Phase 7 — User Preferences, Per-User Storage Telemetry, and Safe Cache Management."""

from __future__ import annotations

import json
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.api.errors import AppError
from app.api.v1.projects import SavedPresetSchema
from app.auth.dependencies import get_current_user
from app.core.config import Settings, get_settings
from app.db.models import (
    DepthResult,
    EditorSettings,
    ExportRecord,
    MediaAsset,
    ProcessingJob,
    Project,
    User,
    UserPreferences,
)
from app.db.session import get_db
from app.exports.image_exporter import ALL_IMAGE_EXPORT_FORMATS
from app.exports.video_exporter import ALL_VIDEO_EXPORT_FORMATS
from app.inference.registry import APPROVED_MODEL_BY_ID, ALLOWED_PROCESS_RESOLUTIONS
from app.processing.image.luts import SUPPORTED_COLORMAPS
from app.storage.manager import StorageManager

settings_router = APIRouter(prefix="/settings", tags=["settings"])


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def get_or_create_user_preferences(db: OrmSession, user_id: str) -> UserPreferences:
    prefs = db.scalar(select(UserPreferences).where(UserPreferences.user_id == user_id))
    if prefs is not None:
        return prefs
    now = _utc_now()
    prefs = UserPreferences(
        user_id=user_id,
        created_at=now,
        updated_at=now,
    )
    db.add(prefs)
    db.commit()
    db.refresh(prefs)
    return prefs


class UserPreferencesRead(BaseModel):
    default_image_model_id: str
    default_video_model_id: str
    default_process_res: int
    preferred_device: Literal["cuda", "cpu"]
    default_colormap: str
    default_image_export_format: str
    default_video_export_format: str
    default_jpeg_quality: int
    default_video_quality: Literal["high", "balanced", "compact"]
    default_include_metadata: bool
    default_preserve_audio: bool
    saved_presets: list[SavedPresetSchema] = Field(default_factory=list)
    updated_at: datetime

    @classmethod
    def from_orm_row(cls, row: UserPreferences) -> UserPreferencesRead:
        presets_raw: list[Any] = []
        try:
            parsed = json.loads(row.saved_presets_json or "[]")
            if isinstance(parsed, list):
                presets_raw = parsed
        except Exception:
            presets_raw = []

        dev: Literal["cuda", "cpu"] = "cpu" if row.preferred_device == "cpu" else "cuda"
        vq: Literal["high", "balanced", "compact"] = (
            row.default_video_quality  # type: ignore[assignment]
            if row.default_video_quality in ("high", "balanced", "compact")
            else "balanced"
        )
        return cls(
            default_image_model_id=row.default_image_model_id,
            default_video_model_id=row.default_video_model_id,
            default_process_res=row.default_process_res,
            preferred_device=dev,
            default_colormap=row.default_colormap,
            default_image_export_format=row.default_image_export_format,
            default_video_export_format=row.default_video_export_format,
            default_jpeg_quality=row.default_jpeg_quality,
            default_video_quality=vq,
            default_include_metadata=row.default_include_metadata,
            default_preserve_audio=row.default_preserve_audio,
            saved_presets=[SavedPresetSchema.model_validate(p) for p in presets_raw],
            updated_at=row.updated_at,
        )


class UserPreferencesUpdateRequest(BaseModel):
    default_image_model_id: str | None = None
    default_video_model_id: str | None = None
    default_process_res: int | None = None
    preferred_device: Literal["cuda", "cpu"] | None = None
    default_colormap: str | None = None
    default_image_export_format: str | None = None
    default_video_export_format: str | None = None
    default_jpeg_quality: int | None = Field(default=None, ge=1, le=100)
    default_video_quality: Literal["high", "balanced", "compact"] | None = None
    default_include_metadata: bool | None = None
    default_preserve_audio: bool | None = None
    saved_presets: list[SavedPresetSchema] | None = None


class StorageCategoryUsage(BaseModel):
    bytes: int
    item_count: int


class StorageUsageResponse(BaseModel):
    uploads: StorageCategoryUsage
    thumbnails: StorageCategoryUsage
    depth_cache: StorageCategoryUsage
    exports: StorageCategoryUsage
    total_user_bytes: int
    project_count: int
    disk_free_bytes: int | None = None
    disk_total_bytes: int | None = None


class ClearUserCacheRequest(BaseModel):
    target: Literal["depth_cache", "exports", "all_cache"]
    confirm: bool = False


class ClearUserCacheResponse(BaseModel):
    target: str
    cleared_depth_results: int
    cleared_exports: int
    reclaimed_bytes: int


def _safe_file_bytes(storage: StorageManager, base_dir: Path, key: str | None) -> int:
    if not key:
        return 0
    try:
        p = storage.safe_resolve(base_dir, key)
        if p.is_file():
            return p.stat().st_size
    except Exception:
        pass
    return 0


def _safe_dir_bytes(storage: StorageManager, base_dir: Path, key: str | None) -> int:
    if not key:
        return 0
    total = 0
    try:
        d = storage.safe_resolve(base_dir, key)
        if d.is_dir():
            for child in d.rglob("*"):
                if child.is_file():
                    total += child.stat().st_size
    except Exception:
        pass
    return total


def _unlink_and_measure(storage: StorageManager, base_dir: Path, key: str | None) -> int:
    if not key:
        return 0
    try:
        p = storage.safe_resolve(base_dir, key)
        if p.is_file():
            sz = p.stat().st_size
            p.unlink(missing_ok=True)
            return sz
    except Exception:
        pass
    return 0


def _rmtree_and_measure(storage: StorageManager, base_dir: Path, key: str | None) -> int:
    if not key:
        return 0
    try:
        d = storage.safe_resolve(base_dir, key)
        if d.is_dir():
            sz = sum(c.stat().st_size for c in d.rglob("*") if c.is_file())
            shutil.rmtree(d, ignore_errors=True)
            return sz
    except Exception:
        pass
    return 0


def _compute_depth_row_bytes(storage: StorageManager, row: DepthResult) -> int:
    # Avoid double-counting raw_cache_key when it lives inside frames_dir_key
    in_frames_dir = bool(
        row.frames_dir_key
        and row.raw_cache_key
        and row.raw_cache_key.startswith(f"{row.frames_dir_key}/")
    )
    total = 0
    if not in_frames_dir:
        total += _safe_file_bytes(storage, storage.depth_cache_dir, row.raw_cache_key)
    for k in (
        row.preview_16bit_key,
        row.preview_8bit_key,
        row.color_preview_key,
        row.confidence_key,
        row.preview_video_key,
        row.preview_raw_video_key,
        row.strip_key,
    ):
        if k and k != row.raw_cache_key:
            total += _safe_file_bytes(storage, storage.depth_cache_dir, k)
    total += _safe_dir_bytes(storage, storage.depth_cache_dir, row.frames_dir_key)
    return total


@settings_router.get(
    "",
    response_model=UserPreferencesRead,
    summary="Get default AI model, resolution, device, palette, export preferences, and presets",
)
def get_user_settings(
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> UserPreferencesRead:
    prefs = get_or_create_user_preferences(db, current_user.id)
    return UserPreferencesRead.from_orm_row(prefs)


@settings_router.put(
    "",
    response_model=UserPreferencesRead,
    summary="Update default AI model, resolution, device, palette, export preferences, and presets",
)
def put_user_settings(
    payload: UserPreferencesUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> UserPreferencesRead:
    prefs = get_or_create_user_preferences(db, current_user.id)

    if payload.default_image_model_id is not None:
        if payload.default_image_model_id not in APPROVED_MODEL_BY_ID:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Unsupported default image model '{payload.default_image_model_id}'.",
            )
        prefs.default_image_model_id = payload.default_image_model_id

    if payload.default_video_model_id is not None:
        if payload.default_video_model_id not in APPROVED_MODEL_BY_ID:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Unsupported default video model '{payload.default_video_model_id}'.",
            )
        prefs.default_video_model_id = payload.default_video_model_id

    if payload.default_process_res is not None:
        if payload.default_process_res not in ALLOWED_PROCESS_RESOLUTIONS:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=(
                    f"Unsupported default resolution {payload.default_process_res}. "
                    f"Choose one of {list(ALLOWED_PROCESS_RESOLUTIONS)}."
                ),
            )
        prefs.default_process_res = payload.default_process_res

    if payload.preferred_device is not None:
        prefs.preferred_device = payload.preferred_device

    if payload.default_colormap is not None:
        if payload.default_colormap not in SUPPORTED_COLORMAPS:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Unsupported default palette '{payload.default_colormap}'.",
            )
        prefs.default_colormap = payload.default_colormap

    if payload.default_image_export_format is not None:
        if payload.default_image_export_format not in ALL_IMAGE_EXPORT_FORMATS:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Unsupported image export format '{payload.default_image_export_format}'.",
            )
        prefs.default_image_export_format = payload.default_image_export_format

    if payload.default_video_export_format is not None:
        if payload.default_video_export_format not in ALL_VIDEO_EXPORT_FORMATS:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Unsupported video export format '{payload.default_video_export_format}'.",
            )
        prefs.default_video_export_format = payload.default_video_export_format

    if payload.default_jpeg_quality is not None:
        prefs.default_jpeg_quality = payload.default_jpeg_quality

    if payload.default_video_quality is not None:
        prefs.default_video_quality = payload.default_video_quality

    if payload.default_include_metadata is not None:
        prefs.default_include_metadata = payload.default_include_metadata

    if payload.default_preserve_audio is not None:
        prefs.default_preserve_audio = payload.default_preserve_audio

    if payload.saved_presets is not None:
        for p in payload.saved_presets:
            if p.colormap not in SUPPORTED_COLORMAPS:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message=f"Preset '{p.name}' uses unsupported palette '{p.colormap}'.",
                )
        prefs.saved_presets_json = json.dumps([p.model_dump() for p in payload.saved_presets])

    prefs.updated_at = _utc_now()
    db.commit()
    db.refresh(prefs)
    return UserPreferencesRead.from_orm_row(prefs)


@settings_router.get(
    "/storage",
    response_model=StorageUsageResponse,
    summary="Compute authenticated user's local storage footprint across uploads, cache, and exports",
)
def get_user_storage_usage(
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> StorageUsageResponse:
    storage = StorageManager(settings)
    storage.ensure_directories()

    uid = current_user.id
    projects = list(db.scalars(select(Project.id).where(Project.owner_id == uid)).all())
    assets = list(db.scalars(select(MediaAsset).where(MediaAsset.owner_id == uid)).all())
    depths = list(db.scalars(select(DepthResult).where(DepthResult.owner_id == uid)).all())
    exports = list(db.scalars(select(ExportRecord).where(ExportRecord.owner_id == uid)).all())

    upload_bytes = 0
    thumb_bytes = 0
    thumb_count = 0

    for a in assets:
        upload_bytes += _safe_file_bytes(storage, storage.uploads_dir, a.storage_key)
        tb = _safe_file_bytes(storage, storage.thumbnails_dir, a.thumbnail_key)
        sb = _safe_file_bytes(storage, storage.thumbnails_dir, a.strip_key)
        if tb > 0:
            thumb_bytes += tb
            thumb_count += 1
        if sb > 0:
            thumb_bytes += sb
            thumb_count += 1

    depth_bytes = sum(_compute_depth_row_bytes(storage, d) for d in depths)

    export_bytes = 0
    for ex in exports:
        export_bytes += _safe_file_bytes(storage, storage.exports_dir, ex.storage_key)
        export_bytes += _safe_file_bytes(storage, storage.exports_dir, ex.metadata_key)
        etb = _safe_file_bytes(storage, storage.thumbnails_dir, ex.thumbnail_key)
        if etb > 0:
            thumb_bytes += etb
            thumb_count += 1

    disk_free: int | None = None
    disk_total: int | None = None
    try:
        du = shutil.disk_usage(storage.root)
        disk_free = int(du.free)
        disk_total = int(du.total)
    except Exception:
        pass

    total_user = upload_bytes + thumb_bytes + depth_bytes + export_bytes
    return StorageUsageResponse(
        uploads=StorageCategoryUsage(bytes=upload_bytes, item_count=len(assets)),
        thumbnails=StorageCategoryUsage(bytes=thumb_bytes, item_count=thumb_count),
        depth_cache=StorageCategoryUsage(bytes=depth_bytes, item_count=len(depths)),
        exports=StorageCategoryUsage(bytes=export_bytes, item_count=len(exports)),
        total_user_bytes=total_user,
        project_count=len(projects),
        disk_free_bytes=disk_free,
        disk_total_bytes=disk_total,
    )


@settings_router.post(
    "/cache/clear",
    response_model=ClearUserCacheResponse,
    summary="Clear authenticated user's cached depth outputs and/or exports (requires confirmation)",
)
def post_clear_user_cache(
    payload: ClearUserCacheRequest,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ClearUserCacheResponse:
    if not payload.confirm:
        raise AppError(
            status_code=422,
            code="CONFIRMATION_REQUIRED",
            message="Explicit confirmation (`confirm: true`) is required before clearing cached files.",
        )

    storage = StorageManager(settings)
    uid = current_user.id
    reclaimed = 0
    cleared_depths = 0
    cleared_exports = 0
    now = _utc_now()

    # Never clear projects that currently have an active queued/running job owned by this user
    busy_project_ids = set(
        db.scalars(
            select(ProcessingJob.project_id).where(
                ProcessingJob.owner_id == uid,
                ProcessingJob.status.in_(("queued", "running")),
            )
        ).all()
    )

    if payload.target in ("depth_cache", "all_cache"):
        user_depths = list(
            db.scalars(select(DepthResult).where(DepthResult.owner_id == uid)).all()
        )
        affected_project_ids: set[str] = set()
        for d in user_depths:
            if d.project_id in busy_project_ids:
                continue
            in_frames_dir = bool(
                d.frames_dir_key
                and d.raw_cache_key
                and d.raw_cache_key.startswith(f"{d.frames_dir_key}/")
            )
            if not in_frames_dir:
                reclaimed += _unlink_and_measure(storage, storage.depth_cache_dir, d.raw_cache_key)
            for k in (
                d.preview_16bit_key,
                d.preview_8bit_key,
                d.color_preview_key,
                d.confidence_key,
                d.preview_video_key,
                d.preview_raw_video_key,
                d.strip_key,
            ):
                if k and k != d.raw_cache_key:
                    reclaimed += _unlink_and_measure(storage, storage.depth_cache_dir, k)
            reclaimed += _rmtree_and_measure(storage, storage.depth_cache_dir, d.frames_dir_key)
            affected_project_ids.add(d.project_id)
            db.delete(d)
            cleared_depths += 1

        db.flush()
        for pid in affected_project_ids:
            proj = db.scalar(
                select(Project).where(Project.id == pid, Project.owner_id == uid)
            )
            es = db.scalar(
                select(EditorSettings).where(
                    EditorSettings.project_id == pid, EditorSettings.owner_id == uid
                )
            )
            if es is not None:
                es.active_depth_result_id = None
                es.updated_at = now
            if proj is not None and proj.status == "completed":
                proj.status = "draft"
                proj.updated_at = now

    if payload.target in ("exports", "all_cache"):
        user_exports = list(
            db.scalars(select(ExportRecord).where(ExportRecord.owner_id == uid)).all()
        )
        for ex in user_exports:
            if ex.project_id in busy_project_ids:
                continue
            reclaimed += _unlink_and_measure(storage, storage.exports_dir, ex.storage_key)
            reclaimed += _unlink_and_measure(storage, storage.exports_dir, ex.metadata_key)
            reclaimed += _unlink_and_measure(storage, storage.thumbnails_dir, ex.thumbnail_key)
            db.delete(ex)
            cleared_exports += 1

    db.commit()
    return ClearUserCacheResponse(
        target=payload.target,
        cleared_depth_results=cleared_depths,
        cleared_exports=cleared_exports,
        reclaimed_bytes=reclaimed,
    )
