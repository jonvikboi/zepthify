"""Phase 5, 6 & 7 — Depth Anything 3 Models, Inference/Export Jobs, SSE Progress & Deliverables."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.orm import Session as OrmSession
from sqlalchemy.orm import selectinload

from app.api.errors import AppError
from app.api.v1.projects import ExportRecordRead, ProcessingJobRead
from app.auth.dependencies import get_current_user
from app.core.config import Settings, get_settings
from app.db.models import DepthResult, ExportRecord, MediaAsset, ProcessingJob, User
from app.db.session import SessionLocal, get_db
from app.exports.image_exporter import (
    ALL_IMAGE_EXPORT_FORMATS,
    RELATIVE_DEPTH_SCIENTIFIC_NOTICE,
    ImageExportFormat,
    render_image_export_file,
)
from app.exports.video_exporter import (
    ALL_VIDEO_EXPORT_FORMATS,
    VideoExportFormat,
    VideoOutputMode,
    VideoQualityPreset,
    render_video_export_file,
    resolve_video_export_plan,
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
    "png_gray8",
    "png_16bit",
    "png_color",
    "png_8bit",
    "tiff_16bit",
    "jpeg",
    "npy_float32",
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
    jpeg_quality: int = Field(default=92, ge=1, le=100)
    quality_preset: VideoQualityPreset = "balanced"
    crf: int | None = Field(default=None, ge=10, le=50)
    target_width: int | None = Field(default=None, ge=16, le=12000)
    target_height: int | None = Field(default=None, ge=16, le=12000)
    target_fps: float | None = Field(default=None, gt=0.5, le=120.0)
    trim_start: float | None = Field(default=None, ge=0.0, le=60.0)
    trim_end: float | None = Field(default=None, ge=0.0, le=60.0)
    output_filename: str | None = Field(default=None, max_length=180)
    include_metadata_json: bool = False
    adjustments: ExportAdjustmentsOverride | None = None


class ExportEstimateResponse(BaseModel):
    media_type: Literal["image", "video"]
    export_format: str
    width: int
    height: int
    fps: float | None = None
    frame_count: int
    duration_seconds: float | None = None
    estimated_min_bytes: int
    estimated_max_bytes: int
    depth_representation: str
    is_metric_distance: bool = False
    scientific_notice: str = RELATIVE_DEPTH_SCIENTIFIC_NOTICE


def _resolve_depth_row_for_export(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
    requested_depth_id: str | None,
    active_depth_id: str | None,
) -> DepthResult:
    depth_row: DepthResult | None = None
    if requested_depth_id:
        depth_row = db.scalar(
            select(DepthResult).where(
                DepthResult.id == requested_depth_id,
                DepthResult.project_id == project_id,
                DepthResult.owner_id == owner_id,
            )
        )
    elif active_depth_id:
        depth_row = db.scalar(
            select(DepthResult).where(
                DepthResult.id == active_depth_id,
                DepthResult.project_id == project_id,
                DepthResult.owner_id == owner_id,
            )
        )
    if depth_row is None:
        depth_row = db.scalar(
            select(DepthResult)
            .where(
                DepthResult.project_id == project_id,
                DepthResult.owner_id == owner_id,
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
    return depth_row


def _resolve_adjustments_for_export(
    payload: CreateProjectExportRequest,
    editor_settings: object | None,
) -> DepthAdjustmentParams:
    if payload.adjustments is not None:
        if payload.adjustments.colormap not in SUPPORTED_COLORMAPS:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Unsupported colormap '{payload.adjustments.colormap}'.",
            )
        return DepthAdjustmentParams(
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
    if editor_settings is not None:
        return DepthAdjustmentParams(
            colormap=getattr(editor_settings, "colormap", "grayscale"),
            invert=bool(getattr(editor_settings, "invert", False)),
            near_clip=float(getattr(editor_settings, "near_clip", 0.0)),
            far_clip=float(getattr(editor_settings, "far_clip", 1.0)),
            gamma=float(getattr(editor_settings, "gamma", 1.0)),
            contrast=float(getattr(editor_settings, "contrast", 1.0)),
            brightness=float(getattr(editor_settings, "brightness", 0.0)),
            percentile_norm=bool(getattr(editor_settings, "percentile_norm", True)),
            gaussian_smoothing=float(getattr(editor_settings, "gaussian_smoothing", 0.0)),
            edge_refinement=float(getattr(editor_settings, "edge_refinement", 0.0)),
        )
    return DepthAdjustmentParams()


def _get_export_record_for_owner(
    db: OrmSession,
    *,
    export_id: str,
    owner_id: str,
) -> ExportRecord:
    stmt = (
        select(ExportRecord)
        .options(selectinload(ExportRecord.project))
        .where(ExportRecord.id == export_id)
    )
    record = db.scalar(stmt)
    if record is None:
        raise AppError(status_code=404, code="EXPORT_NOT_FOUND", message="Export record not found.")
    if record.owner_id != owner_id:
        raise AppError(
            status_code=403,
            code="FORBIDDEN",
            message="You do not have permission to access this export.",
        )
    return record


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


@inference_projects_router.post(
    "/{project_id}/export-jobs",
    response_model=ProcessingJobRead,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Enqueue a background image or video export job with live progress and cancellation",
)
def start_project_export_job(
    project_id: str,
    payload: CreateProjectExportRequest,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    job_mgr: JobManager = Depends(get_job_manager),
) -> ProcessingJobRead:
    if payload.adjustments is not None and payload.adjustments.colormap not in SUPPORTED_COLORMAPS:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message=f"Unsupported colormap '{payload.adjustments.colormap}'.",
        )
    export_params = payload.model_dump()
    job = job_mgr.enqueue_export_job(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        export_params=export_params,
    )
    return ProcessingJobRead.from_orm_row(job)


@inference_projects_router.post(
    "/{project_id}/exports/estimate",
    response_model=ExportEstimateResponse,
    summary="Estimate output resolution, frame count, duration, and approximate file size range",
)
def estimate_project_export(
    project_id: str,
    payload: CreateProjectExportRequest,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ExportEstimateResponse:
    project = get_project_for_owner(
        db,
        project_id=project_id,
        owner_id=current_user.id,
        with_details=True,
    )
    active_depth_id = (
        project.editor_settings.active_depth_result_id if project.editor_settings else None
    )
    depth_row = _resolve_depth_row_for_export(
        db,
        project_id=project.id,
        owner_id=current_user.id,
        requested_depth_id=payload.depth_result_id,
        active_depth_id=active_depth_id,
    )
    asset_row = db.scalar(
        select(MediaAsset).where(
            MediaAsset.id == depth_row.media_asset_id,
            MediaAsset.owner_id == current_user.id,
        )
    )

    if project.media_type == "video":
        if not depth_row.frames_dir_key:
            raise AppError(
                status_code=422,
                code="DEPTH_RESULT_NOT_FOUND",
                message="Run video depth inference before estimating video export.",
            )
        storage = StorageManager(settings)
        manifest_path = (
            storage.safe_resolve(storage.depth_cache_dir, depth_row.frames_dir_key)
            / "manifest.json"
        )
        if not manifest_path.is_file():
            raise AppError(
                status_code=422,
                code="DEPTH_RESULT_NOT_FOUND",
                message="Cached video depth manifest is missing.",
            )
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            plan = resolve_video_export_plan(
                manifest=manifest,
                layout=payload.layout,
                target_width=payload.target_width,
                target_height=payload.target_height,
                target_fps=payload.target_fps,
                export_trim_start=payload.trim_start,
                export_trim_end=payload.trim_end,
            )
        except VideoPipelineError as exc:
            raise AppError(status_code=422, code=exc.code, message=exc.message) from exc

        w = int(plan["final_w"])
        h = int(plan["final_h"])
        fc = int(plan["out_frame_count"])
        fps = float(plan["out_fps"])
        dur = float(plan["export_dur"])
        pixels_per_frame = w * h

        if payload.export_format == "png_sequence_zip":
            est_min = int(pixels_per_frame * fc * 0.35)
            est_max = int(pixels_per_frame * fc * 1.10)
        else:
            q_mult = {"high": 0.16, "balanced": 0.08, "compact": 0.035}.get(
                payload.quality_preset, 0.08
            )
            raw_est = max(24_000, int(pixels_per_frame * fc * q_mult))
            est_min = int(raw_est * 0.6)
            est_max = int(raw_est * 1.6)

        return ExportEstimateResponse(
            media_type="video",
            export_format=payload.export_format,
            width=w,
            height=h,
            fps=fps,
            frame_count=fc,
            duration_seconds=dur,
            estimated_min_bytes=est_min,
            estimated_max_bytes=est_max,
            depth_representation="normalized_visual_depth_video",
        )

    orig_w = (asset_row.width if asset_row and asset_row.width else depth_row.width) or 1024
    orig_h = (asset_row.height if asset_row and asset_row.height else depth_row.height) or 1024
    out_w = payload.target_width or orig_w
    out_h = payload.target_height or orig_h
    if payload.layout == "side_by_side" and payload.export_format != "npy_float32":
        out_w = out_w * 2
    pixels = out_w * out_h

    fmt = payload.export_format
    if fmt == "npy_float32":
        exact = pixels * 4 + 128
        est_min, est_max = exact, exact + 4096
        rep = "raw_relative_model_prediction"
    elif fmt in ("png_16bit", "tiff_16bit"):
        est_min = int(pixels * 0.65)
        est_max = int(pixels * 1.95)
        rep = "normalized_visual_depth_map_16bit"
    elif fmt == "jpeg":
        q_factor = max(0.04, (payload.jpeg_quality / 100.0) * 0.35)
        est_min = max(4096, int(pixels * q_factor * 0.5))
        est_max = max(12288, int(pixels * q_factor * 1.6))
        rep = "normalized_visual_depth_map"
    else:
        est_min = max(4096, int(pixels * 0.25))
        est_max = max(16384, int(pixels * 1.10))
        rep = "normalized_visual_depth_map"

    return ExportEstimateResponse(
        media_type="image",
        export_format=fmt,
        width=out_w,
        height=out_h,
        fps=None,
        frame_count=1,
        duration_seconds=None,
        estimated_min_bytes=est_min,
        estimated_max_bytes=est_max,
        depth_representation=rep,
    )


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
            f"{initial_payload.processed_frames}/{initial_payload.total_frames}:"
            f"{initial_payload.result_depth_id}:{initial_payload.result_export_id}"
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
                f"{snapshot.processed_frames}/{snapshot.total_frames}:"
                f"{snapshot.result_depth_id}:{snapshot.result_export_id}"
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
    active_depth_id = (
        project.editor_settings.active_depth_result_id if project.editor_settings else None
    )
    depth_row = _resolve_depth_row_for_export(
        db,
        project_id=project.id,
        owner_id=current_user.id,
        requested_depth_id=payload.depth_result_id,
        active_depth_id=active_depth_id,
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

    adj = _resolve_adjustments_for_export(payload, project.editor_settings)
    model_meta = {
        "model_id": depth_row.model_id,
        "process_res": depth_row.process_res,
        "device_type": depth_row.device_type,
        "normalization_mode": depth_row.normalization_mode,
        "min_raw_prediction": depth_row.min_depth,
        "max_raw_prediction": depth_row.max_depth,
    }

    storage = StorageManager(settings)
    storage.ensure_directories()
    source_path = storage.safe_resolve(storage.uploads_dir, asset_row.storage_key)

    if project.media_type == "video":
        chosen_v_fmt: VideoExportFormat = (
            payload.export_format  # type: ignore[assignment]
            if payload.export_format in ALL_VIDEO_EXPORT_FORMATS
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
                thumbnails_dir=storage.thumbnails_dir,
                project_id=project.id,
                project_name=project.name,
                source_video_path=source_path,
                frames_dir_key=depth_row.frames_dir_key,
                adjustments=adj,
                export_format=chosen_v_fmt,
                layout=payload.layout,
                output_mode=payload.output_mode,
                temporal_smoothing=payload.temporal_smoothing,
                preserve_audio=payload.preserve_audio,
                quality_preset=payload.quality_preset,
                crf=payload.crf,
                target_width=payload.target_width,
                target_height=payload.target_height,
                target_fps=payload.target_fps,
                export_trim_start=payload.trim_start,
                export_trim_end=payload.trim_end,
                output_filename=payload.output_filename,
                include_metadata_json=payload.include_metadata_json,
                model_metadata=model_meta,
            )
        except VideoPipelineError as exc:
            raise AppError(status_code=422, code=exc.code, message=exc.message) from exc

        export_id = rendered_v.export_id
        export_format_stored = chosen_v_fmt
        storage_key = rendered_v.storage_key
        filename = rendered_v.filename
        mime_type = rendered_v.mime_type
        file_size_bytes = rendered_v.file_size_bytes
        out_w = rendered_v.width
        out_h = rendered_v.height
        dur_s = rendered_v.duration_seconds
        f_cnt = rendered_v.frame_count
        thumb_key = rendered_v.thumbnail_key
        meta_key = rendered_v.metadata_key
        meta_dict = rendered_v.metadata_dict
    else:
        chosen_i_fmt: ImageExportFormat = (
            payload.export_format  # type: ignore[assignment]
            if payload.export_format in ALL_IMAGE_EXPORT_FORMATS
            else "png_16bit"
        )
        try:
            rendered_i = await asyncio.to_thread(
                render_image_export_file,
                exports_dir=storage.exports_dir,
                depth_cache_dir=storage.depth_cache_dir,
                thumbnails_dir=storage.thumbnails_dir,
                project_id=project.id,
                project_name=project.name,
                source_image_path=source_path,
                raw_cache_key=depth_row.raw_cache_key,
                aux_key=depth_row.confidence_key,
                preview_16bit_key=depth_row.preview_16bit_key,
                adjustments=adj,
                export_format=chosen_i_fmt,
                layout=payload.layout,
                jpeg_quality=payload.jpeg_quality,
                target_width=payload.target_width,
                target_height=payload.target_height,
                output_filename=payload.output_filename,
                include_metadata_json=payload.include_metadata_json,
                model_metadata=model_meta,
            )
        except ImagePipelineError as exc:
            raise AppError(status_code=422, code=exc.code, message=exc.message) from exc

        export_id = rendered_i.export_id
        export_format_stored = chosen_i_fmt
        storage_key = rendered_i.storage_key
        filename = rendered_i.filename
        mime_type = rendered_i.mime_type
        file_size_bytes = rendered_i.file_size_bytes
        out_w = rendered_i.width
        out_h = rendered_i.height
        dur_s = None
        f_cnt = 1
        thumb_key = rendered_i.thumbnail_key
        meta_key = rendered_i.metadata_key
        meta_dict = rendered_i.metadata_dict

    now = datetime.now(timezone.utc)
    record = ExportRecord(
        id=export_id,
        project_id=project.id,
        depth_result_id=depth_row.id,
        job_id=None,
        owner_id=current_user.id,
        export_format=export_format_stored,
        layout=payload.layout,
        mime_type=mime_type,
        storage_key=storage_key,
        filename=filename,
        file_size_bytes=file_size_bytes,
        width=out_w,
        height=out_h,
        duration_seconds=dur_s,
        frame_count=f_cnt,
        thumbnail_key=thumb_key,
        metadata_key=meta_key,
        metadata_json=json.dumps(meta_dict),
        created_at=now,
        updated_at=now,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    record.project = project
    return ExportRecordRead.from_orm_row(record)


@exports_download_router.get(
    "/{export_id}",
    response_model=ExportRecordRead,
    summary="Inspect metadata for a single owned export record",
)
def get_export_record(
    export_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
) -> ExportRecordRead:
    record = _get_export_record_for_owner(db, export_id=export_id, owner_id=current_user.id)
    return ExportRecordRead.from_orm_row(record)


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
    record = _get_export_record_for_owner(db, export_id=export_id, owner_id=current_user.id)

    storage = StorageManager(settings)
    path = storage.safe_resolve(storage.exports_dir, record.storage_key)
    if not path.is_file():
        raise AppError(
            status_code=404,
            code="EXPORT_NOT_FOUND",
            message="Export file is missing from local storage.",
        )

    mime = record.mime_type
    if not mime or mime == "application/octet-stream":
        lower = record.filename.lower()
        if lower.endswith(".mp4"):
            mime = "video/mp4"
        elif lower.endswith(".webm"):
            mime = "video/webm"
        elif lower.endswith(".zip"):
            mime = "application/zip"
        elif lower.endswith(".tiff") or lower.endswith(".tif"):
            mime = "image/tiff"
        elif lower.endswith(".jpg") or lower.endswith(".jpeg"):
            mime = "image/jpeg"
        elif lower.endswith(".png"):
            mime = "image/png"
        else:
            mime = "application/octet-stream"

    return FileResponse(path=path, media_type=mime, filename=record.filename)


@exports_download_router.get(
    "/{export_id}/thumbnail",
    summary="Stream an owned export JPEG preview thumbnail",
)
def stream_export_thumbnail(
    export_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    record = _get_export_record_for_owner(db, export_id=export_id, owner_id=current_user.id)
    if not record.thumbnail_key:
        raise AppError(
            status_code=404,
            code="EXPORT_NOT_FOUND",
            message="Thumbnail unavailable for this export.",
        )
    storage = StorageManager(settings)
    path = storage.safe_resolve(storage.thumbnails_dir, record.thumbnail_key)
    if not path.is_file():
        raise AppError(
            status_code=404,
            code="EXPORT_NOT_FOUND",
            message="Export thumbnail file is missing from local storage.",
        )
    return FileResponse(path=path, media_type="image/jpeg")


@exports_download_router.get(
    "/{export_id}/metadata",
    summary="Download companion JSON metadata for an owned export record",
)
def download_export_metadata(
    export_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    record = _get_export_record_for_owner(db, export_id=export_id, owner_id=current_user.id)
    stem = Path(record.filename).stem or record.id
    meta_filename = f"{stem}.metadata.json"

    if record.metadata_key:
        storage = StorageManager(settings)
        path = storage.safe_resolve(storage.exports_dir, record.metadata_key)
        if path.is_file():
            return FileResponse(
                path=path,
                media_type="application/json",
                filename=meta_filename,
            )

    if record.metadata_json:
        return Response(
            content=record.metadata_json,
            media_type="application/json",
            headers={
                "Content-Disposition": f'attachment; filename="{meta_filename}"',
            },
        )

    raise AppError(
        status_code=404,
        code="EXPORT_NOT_FOUND",
        message="Metadata JSON was not generated for this export.",
    )


@exports_download_router.delete(
    "/{export_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an owned export record and its files from local storage",
)
def delete_export_record(
    export_id: str,
    current_user: User = Depends(get_current_user),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    record = _get_export_record_for_owner(db, export_id=export_id, owner_id=current_user.id)
    storage = StorageManager(settings)

    for base_dir, key in (
        (storage.exports_dir, record.storage_key),
        (storage.exports_dir, record.metadata_key),
        (storage.thumbnails_dir, record.thumbnail_key),
    ):
        if key:
            try:
                p = storage.safe_resolve(base_dir, key)
                if p.is_file():
                    p.unlink(missing_ok=True)
            except ValueError:
                pass

    db.delete(record)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
