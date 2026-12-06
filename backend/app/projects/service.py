"""Domain 3 — Project, media upload/ownership, depth import, and editor settings services."""

from __future__ import annotations

import json
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from sqlalchemy import asc, desc, func, select
from sqlalchemy.orm import Session as OrmSession
from sqlalchemy.orm import selectinload

from app.api.errors import AppError
from app.core.config import Settings
from app.db.models import DepthResult, EditorSettings, ExportRecord, MediaAsset, Project
from app.processing.image.media_io import (
    EXT_BY_MIME,
    IMAGE_MIME_TYPES,
    VIDEO_MIME_TYPES,
    probe_image_and_create_thumbnail,
    sniff_mime_type,
)
from app.processing.video.ffprobe_io import (
    VideoProbeError,
    generate_video_poster_and_strip,
    probe_and_validate_video,
)
from app.storage.manager import StorageManager

SortBy = Literal["updated_at", "created_at", "name"]
SortOrder = Literal["asc", "desc"]
MediaTypeFilter = Literal["all", "image", "video"]
StatusFilter = Literal["all", "draft", "processing", "completed", "failed"]


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def get_project_for_owner(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
    with_details: bool = False,
) -> Project:
    """Fetch a project and strictly verify that owner_id owns it."""
    stmt = select(Project).where(Project.id == project_id)
    if with_details:
        stmt = stmt.options(
            selectinload(Project.editor_settings),
            selectinload(Project.media_assets),
            selectinload(Project.depth_results),
            selectinload(Project.processing_jobs),
        )
    project = db.scalar(stmt)
    if project is None:
        raise AppError(
            status_code=404,
            code="PROJECT_NOT_FOUND",
            message="Project not found.",
        )
    if project.owner_id != owner_id:
        raise AppError(
            status_code=403,
            code="FORBIDDEN",
            message="You do not have permission to access this project.",
        )
    return project


def list_projects(
    db: OrmSession,
    *,
    owner_id: str,
    search: str | None = None,
    media_type: MediaTypeFilter = "all",
    status: StatusFilter = "all",
    favourite_only: bool = False,
    sort_by: SortBy = "updated_at",
    sort_order: SortOrder = "desc",
) -> list[Project]:
    """List projects belonging to owner_id with search, filtering, and sorting."""
    stmt = select(Project).where(Project.owner_id == owner_id)

    if search and search.strip():
        pattern = f"%{search.strip().lower()}%"
        stmt = stmt.where(func.lower(Project.name).like(pattern))

    if media_type != "all":
        stmt = stmt.where(Project.media_type == media_type)

    if status != "all":
        stmt = stmt.where(Project.status == status)

    if favourite_only:
        stmt = stmt.where(Project.is_favourite.is_(True))

    sort_col = {
        "name": func.lower(Project.name),
        "created_at": Project.created_at,
        "updated_at": Project.updated_at,
    }[sort_by]
    order_fn = asc if sort_order == "asc" else desc
    stmt = stmt.order_by(order_fn(sort_col), desc(Project.created_at))

    return list(db.scalars(stmt).all())


def create_project(
    db: OrmSession,
    *,
    owner_id: str,
    name: str,
    media_type: Literal["image", "video"],
    description: str | None = None,
) -> Project:
    """Create a new project alongside default non-destructive EditorSettings."""
    now = _utc_now()
    project = Project(
        owner_id=owner_id,
        name=name.strip(),
        description=(description.strip() if description and description.strip() else None),
        media_type=media_type,
        status="draft",
        is_favourite=False,
        created_at=now,
        updated_at=now,
    )
    db.add(project)
    db.flush()

    default_model = (
        "depth-anything/DA3-BASE" if media_type == "image" else "depth-anything/DA3-SMALL"
    )
    settings_row = EditorSettings(
        project_id=project.id,
        owner_id=owner_id,
        selected_model_id=default_model,
        created_at=now,
        updated_at=now,
    )
    db.add(settings_row)
    db.commit()
    db.refresh(project)
    return project


def update_project(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
    name: str | None = None,
    description: str | None = None,
    is_favourite: bool | None = None,
    status: Literal["draft", "processing", "completed", "failed"] | None = None,
    mark_opened: bool = False,
) -> Project:
    """Update editable fields on an owned project."""
    project = get_project_for_owner(db, project_id=project_id, owner_id=owner_id)
    now = _utc_now()

    if name is not None:
        cleaned = name.strip()
        if not cleaned:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message="Project name cannot be empty.",
            )
        project.name = cleaned

    if description is not None:
        project.description = description.strip() or None

    if is_favourite is not None:
        project.is_favourite = is_favourite

    if status is not None:
        project.status = status

    if mark_opened:
        project.last_opened_at = now

    project.updated_at = now
    db.commit()
    db.refresh(project)
    return project


def update_editor_settings(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
    updates: dict[str, object],
) -> EditorSettings:
    """Persist non-destructive editor settings and saved presets for an owned project."""
    project = get_project_for_owner(
        db, project_id=project_id, owner_id=owner_id, with_details=True
    )
    now = _utc_now()
    settings_row = project.editor_settings
    if settings_row is None:
        settings_row = EditorSettings(
            project_id=project.id,
            owner_id=owner_id,
            created_at=now,
            updated_at=now,
        )
        db.add(settings_row)

    allowed_fields = {
        "selected_model_id",
        "process_res",
        "colormap",
        "invert",
        "near_clip",
        "far_clip",
        "gamma",
        "contrast",
        "brightness",
        "edge_refinement",
        "gaussian_smoothing",
        "percentile_norm",
        "preferred_device",
        "temporal_smoothing",
        "video_fps_mode",
        "stabilization_mode",
        "trim_start",
        "trim_end",
    }

    for field, value in updates.items():
        if field in allowed_fields and value is not None:
            setattr(settings_row, field, value)

    if "presets" in updates and updates["presets"] is not None:
        settings_row.presets_json = json.dumps(updates["presets"])

    settings_row.updated_at = now
    project.updated_at = now
    db.commit()
    db.refresh(settings_row)
    return settings_row


def save_uploaded_media(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
    filename: str,
    declared_mime: str | None,
    file_bytes: bytes,
    replace_existing: bool,
    settings: Settings,
    storage: StorageManager,
) -> MediaAsset:
    """Validate, persist, probe, and thumbnail an uploaded source image or video."""
    project = get_project_for_owner(
        db, project_id=project_id, owner_id=owner_id, with_details=True
    )

    if not file_bytes:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Uploaded file is empty.",
        )

    detected_mime = sniff_mime_type(file_bytes[:64], declared_mime, filename)
    if detected_mime is None:
        raise AppError(
            status_code=415,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="Unsupported file format. Upload JPEG, PNG, WebP, TIFF, HEIC, MP4, MOV, WebM, or MKV.",
        )

    is_image = detected_mime in IMAGE_MIME_TYPES
    is_video = detected_mime in VIDEO_MIME_TYPES
    if project.media_type == "image" and not is_image:
        raise AppError(
            status_code=415,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="This is an image project. Upload a JPEG, PNG, WebP, TIFF, or HEIC image.",
        )
    if project.media_type == "video" and not is_video:
        raise AppError(
            status_code=415,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="This is a video project. Upload an MP4, MOV, WebM, or MKV video.",
        )

    max_bytes = (
        settings.max_image_upload_mb * 1024 * 1024
        if is_image
        else settings.max_video_upload_mb * 1024 * 1024
    )
    if len(file_bytes) > max_bytes:
        limit_mb = settings.max_image_upload_mb if is_image else settings.max_video_upload_mb
        raise AppError(
            status_code=413,
            code="PAYLOAD_TOO_LARGE",
            message=f"File exceeds the {limit_mb} MB limit for {project.media_type} uploads.",
        )

    storage.ensure_directories()
    asset_id = str(uuid.uuid4())
    ext = EXT_BY_MIME.get(detected_mime, ".bin")
    storage_key = f"{project.id}/{asset_id}{ext}"
    thumb_key = f"{project.id}/{asset_id}.jpg"
    strip_key = f"{project.id}/{asset_id}_strip.jpg"

    source_path = storage.safe_resolve(storage.uploads_dir, storage_key)
    thumb_path = storage.safe_resolve(storage.thumbnails_dir, thumb_key)
    strip_path = storage.safe_resolve(storage.thumbnails_dir, strip_key)
    source_path.parent.mkdir(parents=True, exist_ok=True)
    source_path.write_bytes(file_bytes)

    video_codec: str | None = None
    audio_codec: str | None = None
    has_audio = False
    is_vfr = False
    strip_ok = False

    try:
        if is_image:
            meta = probe_image_and_create_thumbnail(source_path, thumb_path)
            width = meta.width
            height = meta.height
            duration_seconds = None
            fps = None
            frame_count = None
            thumb_ok = meta.thumbnail_generated
        else:
            vmeta = probe_and_validate_video(
                source_path,
                max_duration_seconds=float(settings.max_video_duration_seconds),
            )
            thumb_ok, strip_ok = generate_video_poster_and_strip(
                source_path,
                thumb_path,
                strip_path,
                duration_seconds=vmeta.duration_seconds,
            )
            width = vmeta.width
            height = vmeta.height
            duration_seconds = vmeta.duration_seconds
            fps = vmeta.fps
            frame_count = vmeta.frame_count
            video_codec = vmeta.video_codec
            audio_codec = vmeta.audio_codec
            has_audio = vmeta.has_audio
            is_vfr = vmeta.is_vfr
    except VideoProbeError as exc:
        source_path.unlink(missing_ok=True)
        thumb_path.unlink(missing_ok=True)
        strip_path.unlink(missing_ok=True)
        status_code = 415 if exc.code == "UNSUPPORTED_MEDIA_TYPE" else (
            503 if exc.code == "FFMPEG_UNAVAILABLE" else 422
        )
        raise AppError(status_code=status_code, code=exc.code, message=exc.message) from exc
    except Exception as exc:
        source_path.unlink(missing_ok=True)
        thumb_path.unlink(missing_ok=True)
        strip_path.unlink(missing_ok=True)
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message=f"Unable to read uploaded {project.media_type} file: {exc}",
        ) from exc

    if replace_existing and project.media_assets:
        for old_asset in list(project.media_assets):
            _unlink_safely(storage, storage.uploads_dir, old_asset.storage_key)
            _unlink_safely(storage, storage.thumbnails_dir, old_asset.thumbnail_key)
            _unlink_safely(storage, storage.thumbnails_dir, old_asset.strip_key)
            db.delete(old_asset)
        db.flush()

    now = _utc_now()
    safe_display_name = Path(filename or f"upload{ext}").name[:255]
    asset = MediaAsset(
        id=asset_id,
        project_id=project.id,
        owner_id=owner_id,
        media_type=project.media_type,
        original_filename=safe_display_name,
        storage_key=storage_key,
        thumbnail_key=thumb_key if thumb_ok else None,
        strip_key=strip_key if strip_ok else None,
        mime_type=detected_mime,
        file_size_bytes=len(file_bytes),
        width=width,
        height=height,
        duration_seconds=duration_seconds,
        fps=fps,
        frame_count=frame_count,
        video_codec=video_codec,
        audio_codec=audio_codec,
        has_audio=has_audio,
        is_vfr=is_vfr,
        created_at=now,
        updated_at=now,
    )
    db.add(asset)

    if thumb_ok:
        project.thumbnail_url = f"/api/v1/media/{asset.id}/thumbnail"
    if not is_image and project.editor_settings and duration_seconds:
        project.editor_settings.trim_start = 0.0
        project.editor_settings.trim_end = duration_seconds
    project.updated_at = now
    db.commit()
    db.refresh(asset)
    return asset


def import_depth_map_result(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
    filename: str,
    declared_mime: str | None,
    file_bytes: bytes,
    settings: Settings,
    storage: StorageManager,
) -> DepthResult:
    """Import an existing user depth map image into the project's DepthResult table."""
    project = get_project_for_owner(
        db, project_id=project_id, owner_id=owner_id, with_details=True
    )
    if not project.media_assets:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Import a source media asset before importing a depth map.",
        )

    detected_mime = sniff_mime_type(file_bytes[:64], declared_mime, filename)
    if detected_mime not in IMAGE_MIME_TYPES:
        raise AppError(
            status_code=415,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="Depth map imports must be PNG, JPEG, WebP, or TIFF images.",
        )

    if len(file_bytes) > settings.max_image_upload_mb * 1024 * 1024:
        raise AppError(
            status_code=413,
            code="PAYLOAD_TOO_LARGE",
            message=f"Depth map exceeds {settings.max_image_upload_mb} MB limit.",
        )

    storage.ensure_directories()
    depth_id = str(uuid.uuid4())
    ext = EXT_BY_MIME.get(detected_mime, ".png")
    cache_key = f"{project.id}/{depth_id}{ext}"
    dest_path = storage.safe_resolve(storage.depth_cache_dir, cache_key)
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    dest_path.write_bytes(file_bytes)

    primary_asset = project.media_assets[-1]
    now = _utc_now()
    record = DepthResult(
        id=depth_id,
        project_id=project.id,
        media_asset_id=primary_asset.id,
        owner_id=owner_id,
        model_id="imported/user-depth-map",
        process_res=primary_asset.width or 504,
        normalization_mode="imported",
        raw_cache_key=cache_key,
        preview_16bit_key=cache_key,
        created_at=now,
        updated_at=now,
    )
    db.add(record)
    project.updated_at = now
    db.commit()
    db.refresh(record)
    return record


def get_depth_result_for_owner(
    db: OrmSession,
    *,
    depth_result_id: str,
    owner_id: str,
) -> DepthResult:
    """Fetch a DepthResult and verify ownership."""
    record = db.scalar(select(DepthResult).where(DepthResult.id == depth_result_id))
    if record is None:
        raise AppError(
            status_code=404,
            code="DEPTH_RESULT_NOT_FOUND",
            message="Depth result not found.",
        )
    if record.owner_id != owner_id:
        raise AppError(
            status_code=403,
            code="FORBIDDEN",
            message="You do not have permission to access this depth map.",
        )
    return record


def duplicate_project(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
) -> Project:
    """Clone an owned project and its non-destructive EditorSettings into a fresh Draft."""
    source = get_project_for_owner(
        db, project_id=project_id, owner_id=owner_id, with_details=True
    )
    now = _utc_now()

    base_name = source.name.strip()
    copy_name = f"{base_name} (Copy)"
    if len(copy_name) > 160:
        copy_name = f"{base_name[:153]} (Copy)"

    cloned = Project(
        owner_id=owner_id,
        name=copy_name,
        description=source.description,
        media_type=source.media_type,
        status="draft",
        is_favourite=False,
        thumbnail_url=None,
        created_at=now,
        updated_at=now,
    )
    db.add(cloned)
    db.flush()

    src_settings = source.editor_settings
    fallback_model = (
        "depth-anything/DA3-BASE"
        if source.media_type == "image"
        else "depth-anything/DA3-SMALL"
    )
    cloned_settings = EditorSettings(
        project_id=cloned.id,
        owner_id=owner_id,
        selected_model_id=(
            src_settings.selected_model_id if src_settings else fallback_model
        ),
        process_res=(src_settings.process_res if src_settings else 504),
        colormap=(src_settings.colormap if src_settings else "grayscale"),
        invert=(src_settings.invert if src_settings else False),
        near_clip=(src_settings.near_clip if src_settings else 0.0),
        far_clip=(src_settings.far_clip if src_settings else 1.0),
        gamma=(src_settings.gamma if src_settings else 1.0),
        contrast=(src_settings.contrast if src_settings else 1.0),
        brightness=(src_settings.brightness if src_settings else 0.0),
        edge_refinement=(src_settings.edge_refinement if src_settings else 0.0),
        gaussian_smoothing=(src_settings.gaussian_smoothing if src_settings else 0.0),
        percentile_norm=(src_settings.percentile_norm if src_settings else True),
        preferred_device=(src_settings.preferred_device if src_settings else "cuda"),
        presets_json=(src_settings.presets_json if src_settings else "[]"),
        temporal_smoothing=(src_settings.temporal_smoothing if src_settings else 0.25),
        video_fps_mode=(src_settings.video_fps_mode if src_settings else "original"),
        stabilization_mode=(src_settings.stabilization_mode if src_settings else "stabilized"),
        trim_start=(src_settings.trim_start if src_settings else 0.0),
        trim_end=(src_settings.trim_end if src_settings else 0.0),
        created_at=now,
        updated_at=now,
    )
    db.add(cloned_settings)
    db.commit()
    db.refresh(cloned)
    return cloned


def _unlink_safely(storage: StorageManager, base_dir: Path, key: str | None) -> None:
    if not key:
        return
    try:
        path = storage.safe_resolve(base_dir, key)
        if path.is_file():
            path.unlink(missing_ok=True)
    except ValueError:
        pass


def _rmtree_safely(storage: StorageManager, base_dir: Path, key: str | None) -> None:
    if not key:
        return
    try:
        path = storage.safe_resolve(base_dir, key)
        if path.is_dir():
            shutil.rmtree(path, ignore_errors=True)
    except ValueError:
        pass


def delete_project(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
    storage: StorageManager | None = None,
) -> None:
    """Delete an owned project and cascade remove associated DB records and local files."""
    project = get_project_for_owner(
        db, project_id=project_id, owner_id=owner_id, with_details=True
    )

    if storage is not None:
        for asset in project.media_assets:
            _unlink_safely(storage, storage.uploads_dir, asset.storage_key)
            _unlink_safely(storage, storage.thumbnails_dir, asset.thumbnail_key)
            _unlink_safely(storage, storage.thumbnails_dir, asset.strip_key)
        for depth in project.depth_results:
            _unlink_safely(storage, storage.depth_cache_dir, depth.raw_cache_key)
            _unlink_safely(storage, storage.depth_cache_dir, depth.preview_16bit_key)
            _unlink_safely(storage, storage.depth_cache_dir, depth.preview_8bit_key)
            _unlink_safely(storage, storage.depth_cache_dir, depth.color_preview_key)
            _unlink_safely(storage, storage.depth_cache_dir, depth.confidence_key)
            _unlink_safely(storage, storage.depth_cache_dir, depth.preview_video_key)
            _unlink_safely(storage, storage.depth_cache_dir, depth.preview_raw_video_key)
            _unlink_safely(storage, storage.depth_cache_dir, depth.strip_key)
            _rmtree_safely(storage, storage.depth_cache_dir, depth.frames_dir_key)
        for export_rec in project.export_records:
            _unlink_safely(storage, storage.exports_dir, export_rec.storage_key)

    db.delete(project)
    db.commit()


def list_project_media(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
) -> list[MediaAsset]:
    """Return media assets for an owned project."""
    project = get_project_for_owner(
        db, project_id=project_id, owner_id=owner_id, with_details=True
    )
    return list(project.media_assets)


def get_media_asset_for_owner(
    db: OrmSession,
    *,
    media_id: str,
    owner_id: str,
) -> MediaAsset:
    """Fetch a private media asset and strictly verify ownership."""
    asset = db.scalar(select(MediaAsset).where(MediaAsset.id == media_id))
    if asset is None:
        raise AppError(
            status_code=404,
            code="MEDIA_NOT_FOUND",
            message="Media asset not found.",
        )
    if asset.owner_id != owner_id:
        raise AppError(
            status_code=403,
            code="FORBIDDEN",
            message="You do not have permission to access this media asset.",
        )
    return asset


def list_user_exports(db: OrmSession, *, owner_id: str) -> list[ExportRecord]:
    """Return export records belonging to owner_id ordered newest first."""
    stmt = (
        select(ExportRecord)
        .where(ExportRecord.owner_id == owner_id)
        .order_by(desc(ExportRecord.created_at))
    )
    return list(db.scalars(stmt).all())
