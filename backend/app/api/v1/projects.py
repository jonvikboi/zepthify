"""Protected Projects, Media Upload/Streaming, Depth Import, Editor Settings, and Exports endpoints."""

from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Query, Response, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session as OrmSession

from app.api.errors import AppError
from app.auth.dependencies import get_current_user
from app.core.config import Settings, get_settings
from app.db.models import EditorSettings, User
from app.db.session import get_db
from app.projects.archive import build_project_archive_file, import_project_archive
from app.projects.service import (
    MediaTypeFilter,
    SortBy,
    SortOrder,
    StatusFilter,
    create_project,
    delete_project,
    duplicate_project,
    get_depth_result_for_owner,
    get_media_asset_for_owner,
    get_project_for_owner,
    import_depth_map_result,
    list_project_media,
    list_projects,
    list_user_exports,
    save_uploaded_media,
    update_editor_settings,
    update_project,
)
from app.storage.manager import StorageManager

projects_router = APIRouter(prefix="/projects", tags=["projects"])
media_router = APIRouter(prefix="/media", tags=["media"])
depth_router = APIRouter(prefix="/depth-results", tags=["depth"])
exports_router = APIRouter(prefix="/exports", tags=["exports"])


class SavedPresetSchema(BaseModel):
    id: str
    name: str
    colormap: str
    invert: bool = False
    near_clip: float = 0.0
    far_clip: float = 1.0
    gamma: float = 1.0
    contrast: float = 1.0
    brightness: float = 0.0
    percentile_norm: bool = True
    gaussian_smoothing: float = 0.0
    edge_refinement: float = 0.0


class EditorSettingsRead(BaseModel):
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
    gaussian_smoothing: float
    percentile_norm: bool
    preferred_device: str
    temporal_smoothing: float
    video_fps_mode: str = "original"
    stabilization_mode: str = "stabilized"
    trim_start: float = 0.0
    trim_end: float = 0.0
    active_depth_result_id: str | None = None
    presets: list[SavedPresetSchema] = Field(default_factory=list)
    updated_at: datetime

    @classmethod
    def from_orm_row(cls, row: EditorSettings) -> EditorSettingsRead:
        presets_raw: list[Any] = []
        try:
            parsed = json.loads(row.presets_json or "[]")
            if isinstance(parsed, list):
                presets_raw = parsed
        except Exception:
            presets_raw = []

        return cls(
            id=row.id,
            selected_model_id=row.selected_model_id,
            process_res=row.process_res,
            colormap=row.colormap,
            invert=row.invert,
            near_clip=row.near_clip,
            far_clip=row.far_clip,
            gamma=row.gamma,
            contrast=row.contrast,
            brightness=row.brightness,
            edge_refinement=row.edge_refinement,
            gaussian_smoothing=row.gaussian_smoothing,
            percentile_norm=row.percentile_norm,
            preferred_device=row.preferred_device,
            temporal_smoothing=row.temporal_smoothing,
            video_fps_mode=getattr(row, "video_fps_mode", "original"),
            stabilization_mode=getattr(row, "stabilization_mode", "stabilized"),
            trim_start=getattr(row, "trim_start", 0.0),
            trim_end=getattr(row, "trim_end", 0.0),
            active_depth_result_id=getattr(row, "active_depth_result_id", None),
            presets=[SavedPresetSchema.model_validate(item) for item in presets_raw],
            updated_at=row.updated_at,
        )


class EditorSettingsUpdateRequest(BaseModel):
    selected_model_id: str | None = None
    process_res: int | None = Field(default=None, ge=256, le=1008)
    colormap: str | None = None
    invert: bool | None = None
    near_clip: float | None = Field(default=None, ge=0.0, le=1.0)
    far_clip: float | None = Field(default=None, ge=0.0, le=1.0)
    gamma: float | None = Field(default=None, ge=0.1, le=4.0)
    contrast: float | None = Field(default=None, ge=0.1, le=3.0)
    brightness: float | None = Field(default=None, ge=-1.0, le=1.0)
    edge_refinement: float | None = Field(default=None, ge=0.0, le=1.0)
    gaussian_smoothing: float | None = Field(default=None, ge=0.0, le=10.0)
    percentile_norm: bool | None = None
    preferred_device: Literal["cuda", "cpu"] | None = None
    temporal_smoothing: float | None = Field(default=None, ge=0.0, le=0.85)
    video_fps_mode: Literal["original", "24", "15", "12"] | None = None
    stabilization_mode: Literal["stabilized", "raw"] | None = None
    trim_start: float | None = Field(default=None, ge=0.0, le=60.0)
    trim_end: float | None = Field(default=None, ge=0.0, le=60.0)
    active_depth_result_id: str | None = Field(default=None, max_length=36)
    presets: list[SavedPresetSchema] | None = None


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
    video_codec: str | None = None
    audio_codec: str | None = None
    has_audio: bool = False
    is_vfr: bool = False
    has_strip: bool = False
    created_at: datetime

    @classmethod
    def from_orm_row(cls, row: Any) -> MediaAssetRead:
        return cls(
            id=row.id,
            project_id=row.project_id,
            media_type=row.media_type,
            original_filename=row.original_filename,
            mime_type=row.mime_type,
            file_size_bytes=row.file_size_bytes,
            width=row.width,
            height=row.height,
            duration_seconds=row.duration_seconds,
            fps=row.fps,
            frame_count=row.frame_count,
            video_codec=getattr(row, "video_codec", None),
            audio_codec=getattr(row, "audio_codec", None),
            has_audio=bool(getattr(row, "has_audio", False)),
            is_vfr=bool(getattr(row, "is_vfr", False)),
            has_strip=bool(getattr(row, "strip_key", None)),
            created_at=row.created_at,
        )


class DepthResultRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    media_asset_id: str
    model_id: str
    process_res: int
    normalization_mode: str
    device_type: str | None = None
    width: int | None = None
    height: int | None = None
    min_depth: float | None = None
    max_depth: float | None = None
    inference_ms: int | None = None
    vram_peak_mb: int | None = None
    frame_count: int | None = None
    fps: float | None = None
    duration_seconds: float | None = None
    stabilization_mode: str | None = None
    has_color_preview: bool = False
    has_video_preview: bool = False
    has_raw_video_preview: bool = False
    has_strip: bool = False
    created_at: datetime

    @classmethod
    def from_orm_row(cls, row: Any) -> DepthResultRead:
        return cls(
            id=row.id,
            project_id=row.project_id,
            media_asset_id=row.media_asset_id,
            model_id=row.model_id,
            process_res=row.process_res,
            normalization_mode=row.normalization_mode,
            device_type=getattr(row, "device_type", None),
            width=getattr(row, "width", None),
            height=getattr(row, "height", None),
            min_depth=row.min_depth,
            max_depth=row.max_depth,
            inference_ms=row.inference_ms,
            vram_peak_mb=row.vram_peak_mb,
            frame_count=getattr(row, "frame_count", None),
            fps=getattr(row, "fps", None),
            duration_seconds=getattr(row, "duration_seconds", None),
            stabilization_mode=getattr(row, "stabilization_mode", None),
            has_color_preview=bool(getattr(row, "color_preview_key", None)),
            has_video_preview=bool(getattr(row, "preview_video_key", None)),
            has_raw_video_preview=bool(getattr(row, "preview_raw_video_key", None)),
            has_strip=bool(getattr(row, "strip_key", None)),
            created_at=row.created_at,
        )


class ProcessingJobRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    media_asset_id: str | None = None
    job_type: str
    status: str
    stage: str
    progress_mode: Literal["indeterminate", "determinate"] = "indeterminate"
    progress_pct: float
    processed_frames: int = 0
    total_frames: int = 1
    cache_hit: bool = False
    result_depth_id: str | None = None
    result_export_id: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    suggested_retry: dict[str, Any] | None = None
    created_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None

    @classmethod
    def from_orm_row(cls, row: Any) -> ProcessingJobRead:
        cache_hit = False
        try:
            parsed_params = json.loads(row.params_json or "{}")
            if isinstance(parsed_params, dict):
                cache_hit = bool(parsed_params.get("cache_hit", False))
        except Exception:
            cache_hit = False

        suggested: dict[str, Any] | None = None
        raw_sug = getattr(row, "suggestion_json", None)
        if raw_sug:
            try:
                parsed_sug = json.loads(raw_sug)
                if isinstance(parsed_sug, dict):
                    suggested = parsed_sug
            except Exception:
                suggested = None

        prog_mode: Literal["indeterminate", "determinate"] = (
            "indeterminate" if row.job_type == "image_depth" else "determinate"
        )
        return cls(
            id=row.id,
            project_id=row.project_id,
            media_asset_id=row.media_asset_id,
            job_type=row.job_type,
            status=row.status,
            stage=row.stage,
            progress_mode=prog_mode,
            progress_pct=row.progress_pct,
            processed_frames=int(getattr(row, "processed_frames", 0) or 0),
            total_frames=max(1, int(getattr(row, "total_frames", 1) or 1)),
            cache_hit=cache_hit,
            result_depth_id=getattr(row, "result_depth_id", None),
            result_export_id=getattr(row, "result_export_id", None),
            error_code=row.error_code,
            error_message=row.error_message,
            suggested_retry=suggested,
            created_at=row.created_at,
            started_at=row.started_at,
            completed_at=row.completed_at,
        )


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
    depth_results: list[DepthResultRead] = Field(default_factory=list)
    processing_jobs: list[ProcessingJobRead] = Field(default_factory=list)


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
    project_name: str | None = None
    depth_result_id: str | None = None
    export_format: str
    layout: str
    mime_type: str = "application/octet-stream"
    filename: str
    file_size_bytes: int
    width: int | None = None
    height: int | None = None
    duration_seconds: float | None = None
    frame_count: int | None = None
    has_thumbnail: bool = False
    has_metadata: bool = False
    created_at: datetime

    @classmethod
    def from_orm_row(cls, row: Any) -> ExportRecordRead:
        proj = getattr(row, "project", None)
        return cls(
            id=row.id,
            project_id=row.project_id,
            project_name=getattr(proj, "name", None) if proj is not None else None,
            depth_result_id=getattr(row, "depth_result_id", None),
            export_format=row.export_format,
            layout=row.layout,
            mime_type=getattr(row, "mime_type", None) or "application/octet-stream",
            filename=row.filename,
            file_size_bytes=row.file_size_bytes,
            width=getattr(row, "width", None),
            height=getattr(row, "height", None),
            duration_seconds=getattr(row, "duration_seconds", None),
            frame_count=getattr(row, "frame_count", None),
            has_thumbnail=bool(getattr(row, "thumbnail_key", None)),
            has_metadata=bool(
                getattr(row, "metadata_key", None) or getattr(row, "metadata_json", None)
            ),
            created_at=row.created_at,
        )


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


@projects_router.post(
    "/import-archive",
    response_model=ProjectRead,
    status_code=status.HTTP_201_CREATED,
    summary="Validate and import a versioned Zepthify project archive (.zepth.zip) under fresh ownership",
)
async def post_import_project_archive(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ProjectRead:
    archive_bytes = await file.read()
    project = import_project_archive(
        db,
        owner_id=current_user.id,
        archive_bytes=archive_bytes,
        settings=settings,
        storage=StorageManager(settings),
    )
    return ProjectRead.model_validate(project)


@projects_router.get(
    "/{project_id}/archive",
    summary="Download a portable versioned Zepthify project archive (.zepth.zip)",
)
def download_project_archive(
    project_id: str,
    background_tasks: BackgroundTasks,
    include_depth_cache: bool = Query(default=True),
    include_previews: bool = Query(default=True),
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    archive_path, download_filename = build_project_archive_file(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        storage=StorageManager(settings),
        include_depth_cache=include_depth_cache,
        include_previews=include_previews,
    )
    background_tasks.add_task(lambda p=archive_path: p.unlink(missing_ok=True))
    return FileResponse(
        path=archive_path,
        media_type="application/zip",
        filename=download_filename,
    )


@projects_router.get(
    "/{project_id}",
    response_model=ProjectDetailRead,
    summary="Retrieve an owned project with editor settings, media assets, depth results, and history",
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
    base = ProjectRead.model_validate(project).model_dump()
    return ProjectDetailRead(
        **base,
        editor_settings=(
            EditorSettingsRead.from_orm_row(project.editor_settings)
            if project.editor_settings
            else None
        ),
        media_assets=[MediaAssetRead.from_orm_row(a) for a in project.media_assets],
        depth_results=[DepthResultRead.from_orm_row(d) for d in project.depth_results],
        processing_jobs=[
            ProcessingJobRead.from_orm_row(j) for j in project.processing_jobs
        ],
    )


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


@projects_router.put(
    "/{project_id}/settings",
    response_model=EditorSettingsRead,
    summary="Persist non-destructive editor settings and saved presets",
)
def put_project_settings(
    project_id: str,
    payload: EditorSettingsUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> EditorSettingsRead:
    updates = payload.model_dump(exclude_none=True)
    if "presets" in updates:
        updates["presets"] = [p.model_dump() for p in (payload.presets or [])]
    row = update_editor_settings(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        updates=updates,
    )
    return EditorSettingsRead.from_orm_row(row)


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
    return [MediaAssetRead.from_orm_row(item) for item in assets]


@projects_router.post(
    "/{project_id}/media",
    response_model=MediaAssetRead,
    status_code=status.HTTP_201_CREATED,
    summary="Upload or replace a local source image/video for an owned project",
)
async def upload_project_media(
    project_id: str,
    file: UploadFile = File(...),
    replace: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> MediaAssetRead:
    data = await file.read()
    asset = save_uploaded_media(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        filename=file.filename or "upload",
        declared_mime=file.content_type,
        file_bytes=data,
        replace_existing=replace,
        settings=settings,
        storage=StorageManager(settings),
    )
    return MediaAssetRead.from_orm_row(asset)


@projects_router.post(
    "/{project_id}/depth-results/import",
    response_model=DepthResultRead,
    status_code=status.HTTP_201_CREATED,
    summary="Import and validate an external depth map image or NumPy float32 array",
)
async def post_import_depth_map(
    project_id: str,
    file: UploadFile = File(...),
    depth_convention: str = Query(default="near_white"),
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DepthResultRead:
    data = await file.read()
    result = import_depth_map_result(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        filename=file.filename or "depth.png",
        declared_mime=file.content_type,
        file_bytes=data,
        settings=settings,
        storage=StorageManager(settings),
        depth_convention=depth_convention,
    )
    return DepthResultRead.from_orm_row(result)


@projects_router.get(
    "/{project_id}/depth-results",
    response_model=list[DepthResultRead],
    summary="List generated or imported depth map results for an owned project",
)
def get_project_depth_results(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> list[DepthResultRead]:
    project = get_project_for_owner(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        with_details=True,
    )
    return [DepthResultRead.from_orm_row(d) for d in project.depth_results]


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
    return MediaAssetRead.from_orm_row(asset)


@media_router.get(
    "/{media_id}/source",
    summary="Stream an owned original source image or video (supports Range requests)",
)
def stream_media_source(
    media_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    asset = get_media_asset_for_owner(db, media_id=media_id, owner_id=current_user.id)
    storage = StorageManager(settings)
    path = storage.safe_resolve(storage.uploads_dir, asset.storage_key)
    if not path.is_file():
        raise AppError(
            status_code=404,
            code="MEDIA_NOT_FOUND",
            message="Stored source file is missing from local storage.",
        )
    return FileResponse(path=path, media_type=asset.mime_type, filename=asset.original_filename)


@media_router.get(
    "/{media_id}/thumbnail",
    summary="Stream an owned media asset thumbnail",
)
def stream_media_thumbnail(
    media_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    asset = get_media_asset_for_owner(db, media_id=media_id, owner_id=current_user.id)
    if not asset.thumbnail_key:
        raise AppError(
            status_code=404,
            code="MEDIA_NOT_FOUND",
            message="Thumbnail unavailable for this asset.",
        )
    storage = StorageManager(settings)
    path = storage.safe_resolve(storage.thumbnails_dir, asset.thumbnail_key)
    if not path.is_file():
        raise AppError(
            status_code=404,
            code="MEDIA_NOT_FOUND",
            message="Thumbnail file is missing from local storage.",
        )
    return FileResponse(path=path, media_type="image/jpeg")


@media_router.get(
    "/{media_id}/strip",
    summary="Stream an owned video timeline thumbnail strip JPEG",
)
def stream_media_strip(
    media_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    asset = get_media_asset_for_owner(db, media_id=media_id, owner_id=current_user.id)
    key = asset.strip_key or asset.thumbnail_key
    if not key:
        raise AppError(
            status_code=404,
            code="MEDIA_NOT_FOUND",
            message="Timeline filmstrip unavailable for this asset.",
        )
    storage = StorageManager(settings)
    path = storage.safe_resolve(storage.thumbnails_dir, key)
    if not path.is_file():
        raise AppError(
            status_code=404,
            code="MEDIA_NOT_FOUND",
            message="Timeline filmstrip file is missing from local storage.",
        )
    return FileResponse(path=path, media_type="image/jpeg")


@depth_router.get(
    "/{depth_result_id}",
    response_model=DepthResultRead,
    summary="Inspect metadata for an owned depth prediction result",
)
def get_depth_result_metadata(
    depth_result_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> DepthResultRead:
    record = get_depth_result_for_owner(
        db, depth_result_id=depth_result_id, owner_id=current_user.id
    )
    return DepthResultRead.from_orm_row(record)


@depth_router.get(
    "/{depth_result_id}/preview",
    summary="Stream an owned depth result preview (base 16-bit, 8-bit grayscale, or colorized)",
)
def stream_depth_preview(
    depth_result_id: str,
    variant: Literal["base", "gray8", "norm16", "color"] = Query(default="base"),
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    record = get_depth_result_for_owner(
        db, depth_result_id=depth_result_id, owner_id=current_user.id
    )
    if variant == "gray8":
        key = record.preview_8bit_key or record.preview_16bit_key or record.raw_cache_key
    elif variant == "color":
        key = record.color_preview_key or record.preview_8bit_key or record.preview_16bit_key or record.raw_cache_key
    elif variant == "norm16":
        key = record.preview_16bit_key or record.preview_8bit_key or record.raw_cache_key
    else:
        # "base": unclipped 16-bit normalized proximity for live 2D Canvas LUT + percentile toggle
        key = record.preview_16bit_key or record.preview_8bit_key or record.raw_cache_key

    storage = StorageManager(settings)
    path = storage.safe_resolve(storage.depth_cache_dir, key)
    if not path.is_file():
        raise AppError(
            status_code=404,
            code="DEPTH_RESULT_NOT_FOUND",
            message="Depth preview file is missing from local cache.",
        )
    return FileResponse(path=path)


@depth_router.get(
    "/{depth_result_id}/video-preview",
    summary="Stream an owned grayscale H.264 video depth preview (stabilized or raw)",
)
def stream_depth_video_preview(
    depth_result_id: str,
    mode: Literal["stabilized", "raw"] = Query(default="stabilized"),
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    record = get_depth_result_for_owner(
        db, depth_result_id=depth_result_id, owner_id=current_user.id
    )
    key = (
        (record.preview_raw_video_key or record.preview_video_key)
        if mode == "raw"
        else (record.preview_video_key or record.preview_raw_video_key)
    )
    if not key:
        raise AppError(
            status_code=404,
            code="DEPTH_RESULT_NOT_FOUND",
            message="Video depth preview is not available for this result.",
        )
    storage = StorageManager(settings)
    path = storage.safe_resolve(storage.depth_cache_dir, key)
    if not path.is_file():
        raise AppError(
            status_code=404,
            code="DEPTH_RESULT_NOT_FOUND",
            message="Video depth preview file is missing from local cache.",
        )
    return FileResponse(path=path, media_type="video/mp4")


@depth_router.get(
    "/{depth_result_id}/strip",
    summary="Stream an owned depth timeline filmstrip JPEG",
)
def stream_depth_strip(
    depth_result_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    record = get_depth_result_for_owner(
        db, depth_result_id=depth_result_id, owner_id=current_user.id
    )
    key = record.strip_key or record.preview_8bit_key
    if not key:
        raise AppError(
            status_code=404,
            code="DEPTH_RESULT_NOT_FOUND",
            message="Depth timeline strip unavailable for this result.",
        )
    storage = StorageManager(settings)
    path = storage.safe_resolve(storage.depth_cache_dir, key)
    if not path.is_file():
        raise AppError(
            status_code=404,
            code="DEPTH_RESULT_NOT_FOUND",
            message="Depth timeline strip file is missing from local cache.",
        )
    return FileResponse(path=path, media_type="image/jpeg")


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
    items = [ExportRecordRead.from_orm_row(record) for record in records]
    return ExportListResponse(items=items, total=len(items))
