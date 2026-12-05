"""Protected Projects, Media Authorization, and Exports List endpoints (/api/v1/*)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session as OrmSession

from app.auth.dependencies import get_current_user
from app.core.config import Settings, get_settings
from app.db.models import User
from app.db.session import get_db
from app.projects.service import (
    MediaTypeFilter,
    SortBy,
    SortOrder,
    StatusFilter,
    create_project,
    delete_project,
    duplicate_project,
    get_media_asset_for_owner,
    get_project_for_owner,
    list_project_media,
    list_projects,
    list_user_exports,
    update_project,
)
from app.storage.manager import StorageManager

projects_router = APIRouter(prefix="/projects", tags=["projects"])
media_router = APIRouter(prefix="/media", tags=["media"])
exports_router = APIRouter(prefix="/exports", tags=["exports"])


class EditorSettingsRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    selected_model_id: str
    process_res: int
    colormap: str
    invert: bool
    near_clip: float
    far_clip: float
    gamma: float
    contrast: float
    brightness: float
    edge_refinement: float
    temporal_smoothing: float
    updated_at: datetime


class MediaAssetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    media_type: str
    original_filename: str
    mime_type: str
    file_size_bytes: int
    width: int | None
    height: int | None
    duration_seconds: float | None
    fps: float | None
    frame_count: int | None
    created_at: datetime


class ProjectRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    owner_id: str
    name: str
    description: str | None
    media_type: Literal["image", "video"]
    status: Literal["draft", "processing", "completed", "failed"]
    is_favourite: bool
    thumbnail_url: str | None
    last_opened_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ProjectDetailRead(ProjectRead):
    editor_settings: EditorSettingsRead | None = None
    media_assets: list[MediaAssetRead] = Field(default_factory=list)


class ProjectListResponse(BaseModel):
    items: list[ProjectRead]
    total: int


class ProjectCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    media_type: Literal["image", "video"] = "image"
    description: str | None = Field(default=None, max_length=1000)


class ProjectUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=1000)
    is_favourite: bool | None = None
    status: Literal["draft", "processing", "completed", "failed"] | None = None


class ExportRecordRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    export_format: str
    layout: str
    filename: str
    file_size_bytes: int
    created_at: datetime


class ExportListResponse(BaseModel):
    items: list[ExportRecordRead]
    total: int


@projects_router.get(
    "",
    response_model=ProjectListResponse,
    summary="List authenticated user's projects with search, filtering, and sorting",
)
def get_projects(
    search: str | None = Query(default=None, max_length=160),
    media_type: MediaTypeFilter = Query(default="all"),
    status_filter: StatusFilter = Query(default="all", alias="status"),
    favourite_only: bool = Query(default=False),
    sort_by: SortBy = Query(default="updated_at"),
    sort_order: SortOrder = Query(default="desc"),
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> ProjectListResponse:
    rows = list_projects(
        db,
        owner_id=current_user.id,
        search=search,
        media_type=media_type,
        status=status_filter,
        favourite_only=favourite_only,
        sort_by=sort_by,
        sort_order=sort_order,
    )
    items = [ProjectRead.model_validate(row) for row in rows]
    return ProjectListResponse(items=items, total=len(items))


@projects_router.post(
    "",
    response_model=ProjectRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new image or video depth project",
)
def post_project(
    payload: ProjectCreateRequest,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> ProjectRead:
    project = create_project(
        db,
        owner_id=current_user.id,
        name=payload.name,
        media_type=payload.media_type,
        description=payload.description,
    )
    return ProjectRead.model_validate(project)


@projects_router.get(
    "/{project_id}",
    response_model=ProjectDetailRead,
    summary="Retrieve a single owned project with editor settings and media assets",
)
def get_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> ProjectDetailRead:
    project = get_project_for_owner(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        with_details=True,
    )
    return ProjectDetailRead.model_validate(project)


@projects_router.patch(
    "/{project_id}",
    response_model=ProjectRead,
    summary="Rename, favourite, or update status on an owned project",
)
def patch_project(
    project_id: str,
    payload: ProjectUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> ProjectRead:
    project = update_project(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        name=payload.name,
        description=payload.description,
        is_favourite=payload.is_favourite,
        status=payload.status,
    )
    return ProjectRead.model_validate(project)


@projects_router.post(
    "/{project_id}/duplicate",
    response_model=ProjectRead,
    status_code=status.HTTP_201_CREATED,
    summary="Duplicate an owned project and its editor settings",
)
def post_duplicate_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> ProjectRead:
    cloned = duplicate_project(db, project_id=project_id, owner_id=current_user.id)
    return ProjectRead.model_validate(cloned)


@projects_router.delete(
    "/{project_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an owned project and its associated metadata",
)
def remove_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    delete_project(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        storage=StorageManager(settings),
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@projects_router.get(
    "/{project_id}/media",
    response_model=list[MediaAssetRead],
    summary="List private media assets belonging to an owned project",
)
def get_project_media(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> list[MediaAssetRead]:
    assets = list_project_media(db, project_id=project_id, owner_id=current_user.id)
    return [MediaAssetRead.model_validate(item) for item in assets]


@media_router.get(
    "/{media_id}",
    response_model=MediaAssetRead,
    summary="Inspect a single private media asset with strict ownership enforcement",
)
def get_media_metadata(
    media_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> MediaAssetRead:
    asset = get_media_asset_for_owner(db, media_id=media_id, owner_id=current_user.id)
    return MediaAssetRead.model_validate(asset)


@exports_router.get(
    "",
    response_model=ExportListResponse,
    summary="List export records owned by the authenticated user",
)
def get_exports(
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> ExportListResponse:
    records = list_user_exports(db, owner_id=current_user.id)
    items = [ExportRecordRead.model_validate(record) for record in records]
    return ExportListResponse(items=items, total=len(items))
