"""Phase 5 & 6 — Depth Anything 3 Models, Image/Video Inference Jobs, SSE Progress & Exports."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.orm import Session as OrmSession

from app.api.errors import AppError
from app.api.v1.projects import ExportRecordRead, ProcessingJobRead
from app.auth.dependencies import get_current_user
from app.core.config import Settings, get_settings
from app.db.models import DepthResult, ExportRecord, MediaAsset, ProcessingJob, User
from app.db.session import SessionLocal, get_db
from app.exports.image_exporter import (
    ImageExportFormat,
    ImageExportLayout,
    render_image_export_file,
)
from app.exports.video_exporter import (
    VideoExportFormat,
    VideoExportLayout,
    VideoOutputMode,
    render_video_export_file,
)
from app.inference.registry import (
    APPROVED_DA3_MODELS,
    DEFAULT_IMAGE_MODEL_ID,
    DEFAULT_VIDEO_MODEL_ID,
)
from app.jobs.manager import JobManager, get_job_manager
from app.processing.image.luts import SUPPORTED_COLORMAPS, DepthAdjustmentParams
from app.processing.image.pipeline import ImagePipelineError
from app.processing.video.pipeline import VideoPipelineError
from app.projects.service import get_project_for_owner
from app.storage.manager import StorageManager

models_router = APIRouter(prefix="/models", tags=["models"])
jobs_router = APIRouter(prefix="/jobs", tags=["jobs"])
inference_projects_router = APIRouter(prefix="/projects", tags=["inference"])
exports_download_router = APIRouter(prefix="/exports", tags=["exports"])

AllExportFormats = Literal[
    "png_16bit",
    "png_8bit",
    "tiff_16bit",
    "mp4_h264",
    "webm_vp9",
    "png_sequence_zip",
]


class ModelSpecRead(BaseModel):
    id: str
    preset: str
    tier: str
    label: str
    backbone: str
    params_millions: int
    supports_confidence: bool
    supports_sky_mask: bool
    supports_temporal_attention: bool
    default_process_res: int
    allowed_process_res: list[int]
    recommended_vram_mb: int


class GpuMemoryTelemetryRead(BaseModel):
    cuda_available: bool
    gpu_name: str | None
    bf16_supported: bool
    resident_model_id: str | None
    resident_device: str | None
    allocated_mb: int | None
    reserved_mb: int | None
    free_mb: int | None
    total_mb: int | None


class ModelsCatalogResponse(BaseModel):
    default_image_model_id: str
    default_video_model_id: str
    default_process_res: int
    models: list[ModelSpecRead]
    gpu: GpuMemoryTelemetryRead


class StartDepthJobRequest(BaseModel):
    media_asset_id: str | None = None
    model_id: str | None = None
    process_res: int = Field(default=504, ge=378, le=1008)
    device: Literal["cuda", "cpu"] = "cuda"
    percentile_low: float = Field(default=1.0, ge=0.0, le=49.0)
    percentile_high: float = Field(default=99.0, ge=51.0, le=100.0)
    colorize_preview_colormap: str | None = None
    fps_mode: Literal["original", "24", "15", "12"] = "original"
    stabilization_mode: Literal["stabilized", "raw"] = "stabilized"
    temporal_smoothing: float = Field(default=0.25, ge=0.0, le=0.85)
    scene_cut_threshold: float = Field(default=0.28, ge=0.05, le=0.90)
    trim_start: float = Field(default=0.0, ge=0.0, le=60.0)
    trim_end: float | None = Field(default=None, ge=0.0, le=60.0)
    force_recompute: bool = False


class ExportAdjustmentsOverride(BaseModel):
    colormap: str = "grayscale"
    invert: bool = False
    near_clip: float = Field(default=0.0, ge=0.0, le=0.98)
    far_clip: float = Field(default=1.0, ge=0.02, le=1.0)
    gamma: float = Field(default=1.0, ge=0.1, le=4.0)
    contrast: float = Field(default=1.0, ge=0.1, le=3.0)
    brightness: float = Field(default=0.0, ge=-1.0, le=1.0)
    percentile_norm: bool = True
    percentile_low: float = Field(default=1.0, ge=0.0, le=49.0)
    percentile_high: float = Field(default=99.0, ge=51.0, le=100.0)
    gaussian_smoothing: float = Field(default=0.0, ge=0.0, le=10.0)
    edge_refinement: float = Field(default=0.0, ge=0.0, le=1.0)


class CreateProjectExportRequest(BaseModel):
    depth_result_id: str | None = None
    export_format: AllExportFormats = "png_16bit"
    layout: Literal["depth_only", "side_by_side"] = "depth_only"
    output_mode: VideoOutputMode = "stabilized"
    temporal_smoothing: float = Field(default=0.25, ge=0.0, le=0.85)
    preserve_audio: bool = True
    adjustments: ExportAdjustmentsOverride | None = None


@models_router.get(
    "",
    response_model=ModelsCatalogResponse,
    summary="List supported Depth Anything 3 checkpoints and live GPU memory telemetry",
)
def get_models_catalog(
    _current_user: User = Depends(get_current_user),
    job_mgr: JobManager = Depends(get_job_manager),
) -> ModelsCatalogResponse:
    telemetry = job_mgr.model_manager.get_memory_telemetry()
    return ModelsCatalogResponse(
        default_image_model_id=DEFAULT_IMAGE_MODEL_ID,
        default_video_model_id=DEFAULT_VIDEO_MODEL_ID,
        default_process_res=504,
        models=[
            ModelSpecRead(
                id=s.id,
                preset=s.preset,
                tier=s.tier,
                label=s.label,
                backbone=s.backbone,
                params_millions=s.params_millions,
                supports_confidence=s.supports_confidence,
                supports_sky_mask=s.supports_sky_mask,
                supports_temporal_attention=s.supports_temporal_attention,
                default_process_res=s.default_process_res,
                allowed_process_res=list(s.allowed_process_res),
                recommended_vram_mb=s.recommended_vram_mb,
            )
            for s in APPROVED_DA3_MODELS
        ],
        gpu=GpuMemoryTelemetryRead(**telemetry),
    )


@models_router.post(
    "/unload",
    response_model=GpuMemoryTelemetryRead,
    summary="Unload any resident Depth Anything 3 checkpoint from GPU VRAM",
)
async def post_unload_resident_model(
    _current_user: User = Depends(get_current_user),
    job_mgr: JobManager = Depends(get_job_manager),
) -> GpuMemoryTelemetryRead:
    telemetry = await asyncio.to_thread(job_mgr.model_manager.unload_model)
    return GpuMemoryTelemetryRead(**telemetry)


@inference_projects_router.post(
    "/{project_id}/depth-jobs",
    response_model=ProcessingJobRead,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Enqueue a serialized Depth Anything 3 image or video inference job",
)
def start_project_depth_job(
    project_id: str,
    payload: StartDepthJobRequest,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    job_mgr: JobManager = Depends(get_job_manager),
) -> ProcessingJobRead:
    if (
        payload.colorize_preview_colormap is not None
        and payload.colorize_preview_colormap not in SUPPORTED_COLORMAPS
    ):
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message=f"Unsupported colormap '{payload.colorize_preview_colormap}'.",
        )

    job = job_mgr.enqueue_depth_job(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        media_asset_id=payload.media_asset_id,
        model_id=payload.model_id,
        process_res=payload.process_res,
        requested_device=payload.device,
        percentile_low=payload.percentile_low,
        percentile_high=payload.percentile_high,
        colorize_preview_colormap=payload.colorize_preview_colormap,
        fps_mode=payload.fps_mode,
        stabilization_mode=payload.stabilization_mode,
        temporal_smoothing=payload.temporal_smoothing,
        scene_cut_threshold=payload.scene_cut_threshold,
        trim_start=payload.trim_start,
        trim_end=payload.trim_end,
        force_recompute=payload.force_recompute,
    )
    return ProcessingJobRead.from_orm_row(job)


@jobs_router.get(
    "/{job_id}",
    response_model=ProcessingJobRead,
    summary="Retrieve persistent status and frame/stage telemetry for a processing job",
)
def get_job_status(
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    job_mgr: JobManager = Depends(get_job_manager),
) -> ProcessingJobRead:
    job = job_mgr.get_job_for_owner(db, job_id=job_id, owner_id=current_user.id)
    return ProcessingJobRead.from_orm_row(job)


@jobs_router.post(
    "/{job_id}/cancel",
    response_model=ProcessingJobRead,
    summary="Request cooperative cancellation of a queued or running job",
)
def cancel_processing_job(
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    job_mgr: JobManager = Depends(get_job_manager),
) -> ProcessingJobRead:
    job = job_mgr.request_cancel(db, job_id=job_id, owner_id=current_user.id)
    return ProcessingJobRead.from_orm_row(job)


@jobs_router.get(
    "/{job_id}/events",
    summary="Stream real-time stage and frame processing progress via Server-Sent Events (SSE)",
)
async def stream_job_progress_events(
    job_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    job_mgr: JobManager = Depends(get_job_manager),
) -> StreamingResponse:
    initial_job = job_mgr.get_job_for_owner(db, job_id=job_id, owner_id=current_user.id)
    initial_payload = ProcessingJobRead.from_orm_row(initial_job)
    owner_id = current_user.id
    session_factory = getattr(job_mgr, "_session_factory", SessionLocal)

    async def event_generator() -> AsyncGenerator[str, None]:
        last_marker = (
            f"{initial_payload.status}:{initial_payload.stage}:"
            f"{initial_payload.processed_frames}/{initial_payload.total_frames}"
        )
        yield f"event: progress\ndata: {initial_payload.model_dump_json()}\n\n"

        if initial_payload.status in ("completed", "failed", "cancelled"):
            return

        ticks = 0
        while True:
            if await request.is_disconnected():
                break

            await asyncio.sleep(0.15)
            ticks += 1

            with session_factory() as poll_db:
                row = poll_db.scalar(
                    select(ProcessingJob).where(
                        ProcessingJob.id == job_id,
                        ProcessingJob.owner_id == owner_id,
                    )
                )
                if row is None:
                    break
                snapshot = ProcessingJobRead.from_orm_row(row)

            marker = (
                f"{snapshot.status}:{snapshot.stage}:"
                f"{snapshot.processed_frames}/{snapshot.total_frames}:{snapshot.result_depth_id}"
            )
            if marker != last_marker:
                last_marker = marker
                yield f"event: progress\ndata: {snapshot.model_dump_json()}\n\n"
            elif ticks % 50 == 0:
                yield ": keepalive\n\n"

            if snapshot.status in ("completed", "failed", "cancelled"):
                break

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@inference_projects_router.post(
    "/{project_id}/exports",
    response_model=ExportRecordRead,
    status_code=status.HTTP_201_CREATED,
    summary="Render a deterministic image or video depth export from cached predictions",
)
async def create_project_export(
    project_id: str,
    payload: CreateProjectExportRequest,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ExportRecordRead:
    project = get_project_for_owner(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        with_details=True,
    )

    if payload.depth_result_id:
        depth_row = db.scalar(
            select(DepthResult).where(
                DepthResult.id == payload.depth_result_id,
                DepthResult.project_id == project.id,
                DepthResult.owner_id == current_user.id,
            )
        )
    else:
        depth_row = db.scalar(
            select(DepthResult)
            .where(
                DepthResult.project_id == project.id,
                DepthResult.owner_id == current_user.id,
            )
            .order_by(desc(DepthResult.created_at))
            .limit(1)
        )

    if depth_row is None:
        raise AppError(
            status_code=422,
            code="DEPTH_RESULT_NOT_FOUND",
            message="Generate or import a depth map before exporting.",
        )

    asset_row = db.scalar(
        select(MediaAsset).where(
            MediaAsset.id == depth_row.media_asset_id,
            MediaAsset.owner_id == current_user.id,
        )
    )
    if asset_row is None:
        raise AppError(
            status_code=404,
            code="MEDIA_NOT_FOUND",
            message="Original source media for this depth result could not be found.",
        )

    if payload.adjustments is not None:
        if payload.adjustments.colormap not in SUPPORTED_COLORMAPS:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Unsupported colormap '{payload.adjustments.colormap}'.",
            )
        adj = DepthAdjustmentParams(
            colormap=payload.adjustments.colormap,
            invert=payload.adjustments.invert,
            near_clip=payload.adjustments.near_clip,
            far_clip=payload.adjustments.far_clip,
            gamma=payload.adjustments.gamma,
            contrast=payload.adjustments.contrast,
            brightness=payload.adjustments.brightness,
            percentile_norm=payload.adjustments.percentile_norm,
            percentile_low=payload.adjustments.percentile_low,
            percentile_high=payload.adjustments.percentile_high,
            gaussian_smoothing=payload.adjustments.gaussian_smoothing,
            edge_refinement=payload.adjustments.edge_refinement,
        )
    elif project.editor_settings is not None:
        es = project.editor_settings
        adj = DepthAdjustmentParams(
            colormap=es.colormap,
            invert=es.invert,
            near_clip=es.near_clip,
            far_clip=es.far_clip,
            gamma=es.gamma,
            contrast=es.contrast,
            brightness=es.brightness,
            percentile_norm=es.percentile_norm,
            gaussian_smoothing=es.gaussian_smoothing,
            edge_refinement=es.edge_refinement,
        )
    else:
        adj = DepthAdjustmentParams()

    storage = StorageManager(settings)
    storage.ensure_directories()
    source_path = storage.safe_resolve(storage.uploads_dir, asset_row.storage_key)

    if project.media_type == "video":
        video_formats = {"mp4_h264", "webm_vp9", "png_sequence_zip"}
        chosen_v_fmt: VideoExportFormat = (
            payload.export_format  # type: ignore[assignment]
            if payload.export_format in video_formats
            else "mp4_h264"
        )
        if not depth_row.frames_dir_key:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message="Run Depth Anything 3 video inference before exporting video deliverables.",
            )
        try:
            rendered_v = await asyncio.to_thread(
                render_video_export_file,
                exports_dir=storage.exports_dir,
                depth_cache_dir=storage.depth_cache_dir,
                project_id=project.id,
                project_name=project.name,
                source_video_path=source_path,
                frames_dir_key=depth_row.frames_dir_key,
                adjustments=adj,
                export_format=chosen_v_fmt,
                layout=payload.layout,  # type: ignore[arg-type]
                output_mode=payload.output_mode,
                temporal_smoothing=payload.temporal_smoothing,
                preserve_audio=payload.preserve_audio,
            )
        except VideoPipelineError as exc:
            raise AppError(status_code=422, code=exc.code, message=exc.message) from exc

        export_id = rendered_v.export_id
        export_format_stored = chosen_v_fmt
        storage_key = rendered_v.storage_key
        filename = rendered_v.filename
        file_size_bytes = rendered_v.file_size_bytes
    else:
        image_formats = {"png_16bit", "png_8bit", "tiff_16bit"}
        chosen_i_fmt: ImageExportFormat = (
            payload.export_format  # type: ignore[assignment]
            if payload.export_format in image_formats
            else "png_16bit"
        )
        try:
            rendered_i = await asyncio.to_thread(
                render_image_export_file,
                exports_dir=storage.exports_dir,
                depth_cache_dir=storage.depth_cache_dir,
                project_id=project.id,
                project_name=project.name,
                source_image_path=source_path,
                raw_cache_key=depth_row.raw_cache_key,
                aux_key=depth_row.confidence_key,
                preview_16bit_key=depth_row.preview_16bit_key,
                adjustments=adj,
                export_format=chosen_i_fmt,
                layout=payload.layout,  # type: ignore[arg-type]
            )
        except ImagePipelineError as exc:
            raise AppError(status_code=422, code=exc.code, message=exc.message) from exc

        export_id = rendered_i.export_id
        export_format_stored = chosen_i_fmt
        storage_key = rendered_i.storage_key
        filename = rendered_i.filename
        file_size_bytes = rendered_i.file_size_bytes

    now = datetime.now(timezone.utc)
    record = ExportRecord(
        id=export_id,
        project_id=project.id,
        depth_result_id=depth_row.id,
        job_id=None,
        owner_id=current_user.id,
        export_format=export_format_stored,
        layout=payload.layout,
        storage_key=storage_key,
        filename=filename,
        file_size_bytes=file_size_bytes,
        created_at=now,
        updated_at=now,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return ExportRecordRead.model_validate(record)


@exports_download_router.get(
    "/{export_id}/download",
    summary="Download an owned depth map export deliverable",
)
def download_export_record(
    export_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    record = db.scalar(select(ExportRecord).where(ExportRecord.id == export_id))
    if record is None:
        raise AppError(status_code=404, code="EXPORT_NOT_FOUND", message="Export record not found.")
    if record.owner_id != current_user.id:
        raise AppError(
            status_code=403,
            code="FORBIDDEN",
            message="You do not have permission to download this export.",
        )

    storage = StorageManager(settings)
    path = storage.safe_resolve(storage.exports_dir, record.storage_key)
    if not path.is_file():
        raise AppError(
            status_code=404,
            code="EXPORT_NOT_FOUND",
            message="Export file is missing from local storage.",
        )

    lower = record.filename.lower()
    if lower.endswith(".mp4"):
        mime = "video/mp4"
    elif lower.endswith(".webm"):
        mime = "video/webm"
    elif lower.endswith(".zip"):
        mime = "application/zip"
    elif lower.endswith(".tiff"):
        mime = "image/tiff"
    else:
        mime = "image/png"

    return FileResponse(path=path, media_type=mime, filename=record.filename)
