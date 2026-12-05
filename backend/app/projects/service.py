"""Domain 3 — Project, media ownership, and export listing services."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from sqlalchemy import asc, desc, func, select
from sqlalchemy.orm import Session as OrmSession
from sqlalchemy.orm import selectinload

from app.api.errors import AppError
from app.db.models import EditorSettings, ExportRecord, MediaAsset, Project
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

    settings_row = EditorSettings(
        project_id=project.id,
        owner_id=owner_id,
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
        thumbnail_url=source.thumbnail_url,
        created_at=now,
        updated_at=now,
    )
    db.add(cloned)
    db.flush()

    src_settings = source.editor_settings
    cloned_settings = EditorSettings(
        project_id=cloned.id,
        owner_id=owner_id,
        selected_model_id=(
            src_settings.selected_model_id if src_settings else "depth-anything/DA3-SMALL"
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
        temporal_smoothing=(src_settings.temporal_smoothing if src_settings else 0.25),
        created_at=now,
        updated_at=now,
    )
    db.add(cloned_settings)
    db.commit()
    db.refresh(cloned)
    return cloned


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
            for base_dir, key in (
                (storage.uploads_dir, asset.storage_key),
                (storage.thumbnails_dir, asset.thumbnail_key),
            ):
                if not key:
                    continue
                try:
                    path = storage.safe_resolve(base_dir, key)
                    if path.is_file():
                        path.unlink(missing_ok=True)
                except ValueError:
                    pass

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
