"""Domain 8 — Persistent SQLite-backed Background Job Worker (Single-GPU Image & Video Queue).

Features:
- Bounded worker queue (`maxsize=32`, 1 sequential worker thread) so FastAPI's asyncio
  event loop is never blocked by image/video decoding, checkpoint loading, or CUDA passes.
- Supports both `image_depth` (stage-based indeterminate progress) and `video_depth`
  (actual `processed_frames / total_frames` determinate progress).
- Cooperative cancellation between frames/stages, terminating associated FFmpeg child
  processes safely and cleaning up incomplete temporary and cache outputs.
- Startup recovery of orphaned `queued`/`running` jobs after an unclean process exit.
"""

from __future__ import annotations

import hashlib
import json
import queue
import shutil
import threading
import time
import uuid
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import desc, select
from sqlalchemy.orm import Session as OrmSession

from app.api.errors import AppError
from app.core.config import Settings, get_settings
from app.db.models import DepthResult, EditorSettings, ExportRecord, MediaAsset, ProcessingJob, Project
from app.db.session import SessionLocal
from app.exports.image_exporter import ALL_IMAGE_EXPORT_FORMATS, render_image_export_file
from app.exports.video_exporter import (
    ALL_VIDEO_EXPORT_FORMATS,
    VideoExportCancelledError,
    render_video_export_file,
    resolve_video_export_plan,
)
from app.inference.manager import (
    InferenceCancelledError,
    InferenceError,
    ModelManager,
    get_model_manager,
)
from app.inference.registry import DEFAULT_IMAGE_MODEL_ID, DEFAULT_VIDEO_MODEL_ID
from app.processing.image.luts import DepthAdjustmentParams
from app.processing.image.pipeline import (
    ImagePipelineError,
    compute_inference_cache_signature,
    load_and_validate_source_image,
    save_depth_prediction_artifacts,
)
from app.processing.video.ffprobe_io import VideoProbeError, probe_and_validate_video
from app.processing.video.pipeline import (
    SUPPORTED_FPS_MODES,
    VideoPipelineError,
    resolve_effective_fps,
    run_streaming_video_depth_pipeline,
)
from app.storage.manager import StorageManager

MAX_QUEUE_SIZE = 32


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _sha256_file_stream(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _cleanup_partial_depth_files(
    storage: StorageManager, project_id: str, depth_id: str, job_id: str | None = None
) -> None:
    if job_id:
        shutil.rmtree(storage.temp_dir / job_id, ignore_errors=True)
    proj_dir = storage.depth_cache_dir / project_id
    if not proj_dir.is_dir():
        return
    for candidate in proj_dir.glob(f"{depth_id}*"):
        try:
            if candidate.is_dir():
                shutil.rmtree(candidate, ignore_errors=True)
            else:
                candidate.unlink(missing_ok=True)
        except Exception:
            pass


class JobManager:
    """Bounded single-worker background job manager for serialized GPU depth processing."""

    def __init__(
        self,
        *,
        session_factory: Callable[[], OrmSession] = SessionLocal,
        settings: Settings | None = None,
        model_manager: ModelManager | None = None,
    ) -> None:
        self._session_factory = session_factory
        self._settings = settings or get_settings()
        self._storage = StorageManager(self._settings)
        self._model_manager = model_manager or get_model_manager(self._storage.models_cache_dir)

        self._queue: queue.Queue[str | None] = queue.Queue(maxsize=MAX_QUEUE_SIZE)
        self._cancel_lock = threading.Lock()
        self._cancel_events: dict[str, threading.Event] = {}
        self._worker_thread: threading.Thread | None = None
        self._started = False
        self._stop_event = threading.Event()

    @property
    def model_manager(self) -> ModelManager:
        return self._model_manager

    def start(self) -> None:
        """Recover orphaned jobs and launch the single sequential worker thread."""
        if self._started and self._worker_thread and self._worker_thread.is_alive():
            return
        self._stop_event.clear()
        self.recover_orphaned_jobs()
        self._worker_thread = threading.Thread(
            target=self._worker_loop,
            name="zepthify-gpu-worker",
            daemon=True,
        )
        self._started = True
        self._worker_thread.start()

    def stop(self, timeout: float = 3.0) -> None:
        """Cooperatively stop the background worker thread."""
        if not self._started:
            return
        self._stop_event.set()
        with self._cancel_lock:
            for evt in self._cancel_events.values():
                evt.set()
        try:
            self._queue.put_nowait(None)
        except queue.Full:
            pass
        if self._worker_thread and self._worker_thread.is_alive():
            self._worker_thread.join(timeout=timeout)
        self._started = False
        self._worker_thread = None

    def recover_orphaned_jobs(self) -> int:
        """Mark any interrupted `queued`/`running` jobs from a previous run as failed."""
        now = _utc_now()
        with self._session_factory() as db:
            orphans = list(
                db.scalars(
                    select(ProcessingJob).where(ProcessingJob.status.in_(("queued", "running")))
                ).all()
            )
            if not orphans:
                return 0

            affected_project_ids: set[str] = set()
            for job in orphans:
                shutil.rmtree(self._storage.temp_dir / job.id, ignore_errors=True)
                job.status = "failed"
                job.stage = "failed"
                job.error_code = "WORKER_RESTARTED"
                job.error_message = (
                    "Backend restarted while this job was queued or running. Start inference again."
                )
                job.completed_at = now
                job.updated_at = now
                if job.job_type in ("image_depth", "video_depth"):
                    affected_project_ids.add(job.project_id)

            for pid in affected_project_ids:
                proj = db.scalar(select(Project).where(Project.id == pid))
                if proj and proj.status == "processing":
                    has_depth = (
                        db.scalar(
                            select(DepthResult.id)
                            .where(DepthResult.project_id == pid)
                            .limit(1)
                        )
                        is not None
                    )
                    proj.status = "completed" if has_depth else "draft"
                    proj.updated_at = now

            db.commit()
            return len(orphans)

    def enqueue_depth_job(
        self,
        db: OrmSession,
        *,
        project_id: str,
        owner_id: str,
        media_asset_id: str | None,
        model_id: str | None = None,
        process_res: int = 504,
        requested_device: str = "cuda",
        percentile_low: float = 1.0,
        percentile_high: float = 99.0,
        colorize_preview_colormap: str | None = None,
        fps_mode: str = "original",
        stabilization_mode: str = "stabilized",
        temporal_smoothing: float = 0.25,
        scene_cut_threshold: float = 0.28,
        trim_start: float = 0.0,
        trim_end: float | None = None,
        force_recompute: bool = False,
    ) -> ProcessingJob:
        """Validate request, persist a `queued` ProcessingJob (image or video), and submit."""
        self.start()

        project = db.scalar(select(Project).where(Project.id == project_id))
        if project is None:
            raise AppError(status_code=404, code="PROJECT_NOT_FOUND", message="Project not found.")
        if project.owner_id != owner_id:
            raise AppError(
                status_code=403,
                code="FORBIDDEN",
                message="You do not have permission to run inference on this project.",
            )

        if media_asset_id:
            asset = db.scalar(
                select(MediaAsset).where(
                    MediaAsset.id == media_asset_id,
                    MediaAsset.project_id == project.id,
                )
            )
        else:
            asset = db.scalar(
                select(MediaAsset)
                .where(MediaAsset.project_id == project.id)
                .order_by(desc(MediaAsset.created_at))
                .limit(1)
            )

        if asset is None:
            raise AppError(
                status_code=422,
                code="MEDIA_NOT_FOUND",
                message=f"Upload a source {project.media_type} to this project before generating depth.",
            )

        resolved_model_id = model_id or (
            DEFAULT_VIDEO_MODEL_ID if project.media_type == "video" else DEFAULT_IMAGE_MODEL_ID
        )

        # Enforce AGENTS.md 2.4 video VRAM ceiling for DA3MONO-LARGE (<= 756px on video frames)
        if (
            project.media_type == "video"
            and resolved_model_id == "depth-anything/DA3MONO-LARGE"
            and process_res > 756
        ):
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message="DA3Mono-Large video processing resolution is capped at 756px on 6 GB VRAM.",
                hint="Select 504px, 644px, or 756px, or use DA3-Small / DA3-Base.",
            )

        try:
            self._model_manager.validate_inference_params(
                model_id=resolved_model_id,
                process_res=process_res,
                requested_device=requested_device,
            )
        except InferenceError as exc:
            status_map = {
                "VALIDATION_ERROR": 422,
                "CUDA_UNAVAILABLE": 503,
                "VRAM_EXHAUSTED": 507,
            }
            details = (
                {"suggested_retry": exc.suggested_retry} if exc.suggested_retry else None
            )
            raise AppError(
                status_code=status_map.get(exc.code, 400),
                code=exc.code,
                message=exc.message,
                hint=exc.hint,
                details=details,
            ) from exc

        if percentile_low < 0.0 or percentile_high > 100.0 or percentile_low >= percentile_high:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message="Percentile bounds must satisfy 0 <= percentile_low < percentile_high <= 100.",
            )

        clean_fps_mode = fps_mode.lower().replace("fps", "").strip() or "original"
        if project.media_type == "video" and clean_fps_mode not in SUPPORTED_FPS_MODES:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Unsupported video FPS mode '{fps_mode}'. Use original, 24, 15, or 12.",
            )

        clean_stab_mode = "raw" if stabilization_mode == "raw" else "stabilized"

        estimated_total_frames = 1
        if project.media_type == "video":
            src_dur = asset.duration_seconds or 1.0
            src_fps = asset.fps or 30.0
            t0 = max(0.0, float(trim_start))
            t1 = min(src_dur, float(trim_end)) if (trim_end and trim_end > 0) else src_dur
            if t1 <= t0:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message="Trim end must be greater than trim start.",
                )
            if (t1 - t0) > float(self._settings.max_video_duration_seconds) + 0.05:
                raise AppError(
                    status_code=422,
                    code="VIDEO_TOO_LONG",
                    message=(
                        f"Selected video segment ({t1 - t0:.1f}s) exceeds "
                        f"{self._settings.max_video_duration_seconds}s maximum."
                    ),
                )
            eff_fps = resolve_effective_fps(src_fps, clean_fps_mode)
            estimated_total_frames = max(1, int(round((t1 - t0) * eff_fps)))

        now = _utc_now()
        job_id = str(uuid.uuid4())
        job_type = "video_depth" if project.media_type == "video" else "image_depth"
        params_dict = {
            "model_id": resolved_model_id,
            "process_res": process_res,
            "device": requested_device,
            "percentile_low": percentile_low,
            "percentile_high": percentile_high,
            "colorize_preview_colormap": colorize_preview_colormap,
            "fps_mode": clean_fps_mode,
            "stabilization_mode": clean_stab_mode,
            "temporal_smoothing": float(temporal_smoothing),
            "scene_cut_threshold": float(scene_cut_threshold),
            "trim_start": float(trim_start),
            "trim_end": float(trim_end) if trim_end is not None else None,
            "force_recompute": force_recompute,
            "cache_hit": False,
        }

        job = ProcessingJob(
            id=job_id,
            project_id=project.id,
            media_asset_id=asset.id,
            owner_id=owner_id,
            job_type=job_type,
            status="queued",
            stage="queued",
            progress_pct=0.0,
            processed_frames=0,
            total_frames=estimated_total_frames,
            params_json=json.dumps(params_dict),
            created_at=now,
            updated_at=now,
        )
        project.status = "processing"
        project.updated_at = now

        db.add(job)
        db.commit()
        db.refresh(job)

        cancel_evt = threading.Event()
        with self._cancel_lock:
            self._cancel_events[job.id] = cancel_evt

        try:
            self._queue.put_nowait(job.id)
        except queue.Full as exc:
            job.status = "failed"
            job.stage = "failed"
            job.error_code = "QUEUE_FULL"
            job.error_message = "Local GPU worker queue is full. Wait for active jobs to complete."
            job.completed_at = _utc_now()
            project.status = "failed"
            db.commit()
            with self._cancel_lock:
                self._cancel_events.pop(job.id, None)
            raise AppError(
                status_code=429,
                code="QUEUE_FULL",
                message="Local GPU processing queue is full. Try again once active jobs finish.",
            ) from exc

        return job

    # Backwards-compatible alias
    enqueue_image_depth_job = enqueue_depth_job

    def enqueue_export_job(
        self,
        db: OrmSession,
        *,
        project_id: str,
        owner_id: str,
        export_params: dict[str, Any],
    ) -> ProcessingJob:
        """Validate and enqueue a cancellable background image or video export job."""
        self.start()

        project = db.scalar(select(Project).where(Project.id == project_id))
        if project is None:
            raise AppError(status_code=404, code="PROJECT_NOT_FOUND", message="Project not found.")
        if project.owner_id != owner_id:
            raise AppError(
                status_code=403,
                code="FORBIDDEN",
                message="You do not have permission to export this project.",
            )

        depth_result_id = export_params.get("depth_result_id")
        if depth_result_id:
            depth_row = db.scalar(
                select(DepthResult).where(
                    DepthResult.id == str(depth_result_id),
                    DepthResult.project_id == project.id,
                    DepthResult.owner_id == owner_id,
                )
            )
        else:
            es = db.scalar(select(EditorSettings).where(EditorSettings.project_id == project.id))
            preferred_depth_id = es.active_depth_result_id if es else None
            depth_row = None
            if preferred_depth_id:
                depth_row = db.scalar(
                    select(DepthResult).where(
                        DepthResult.id == preferred_depth_id,
                        DepthResult.project_id == project.id,
                        DepthResult.owner_id == owner_id,
                    )
                )
            if depth_row is None:
                depth_row = db.scalar(
                    select(DepthResult)
                    .where(
                        DepthResult.project_id == project.id,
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

        asset = db.scalar(
            select(MediaAsset).where(
                MediaAsset.id == depth_row.media_asset_id,
                MediaAsset.owner_id == owner_id,
            )
        )
        if asset is None:
            raise AppError(
                status_code=404,
                code="MEDIA_NOT_FOUND",
                message="Original source media for this depth result could not be found.",
            )

        is_video = project.media_type == "video"
        export_format = str(export_params.get("export_format", "mp4_h264" if is_video else "png_16bit"))
        estimated_frames = 1

        if is_video:
            if export_format not in ALL_VIDEO_EXPORT_FORMATS:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message=f"Unsupported video export format '{export_format}'.",
                )
            if not depth_row.frames_dir_key:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message="Run Depth Anything 3 video inference before exporting video deliverables.",
                )
            manifest_path = (
                self._storage.safe_resolve(self._storage.depth_cache_dir, depth_row.frames_dir_key)
                / "manifest.json"
            )
            if not manifest_path.is_file():
                raise AppError(
                    status_code=422,
                    code="DEPTH_RESULT_NOT_FOUND",
                    message="Cached video depth frames are missing on disk.",
                )
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                plan = resolve_video_export_plan(
                    manifest=manifest,
                    layout=export_params.get("layout", "depth_only"),
                    target_width=export_params.get("target_width"),
                    target_height=export_params.get("target_height"),
                    target_fps=export_params.get("target_fps"),
                    export_trim_start=export_params.get("trim_start"),
                    export_trim_end=export_params.get("trim_end"),
                )
                estimated_frames = max(1, int(plan["out_frame_count"]))
            except VideoPipelineError as exc:
                raise AppError(status_code=422, code=exc.code, message=exc.message) from exc
        else:
            if export_format not in ALL_IMAGE_EXPORT_FORMATS:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message=f"Unsupported image export format '{export_format}'.",
                )

        resolved_params = dict(export_params)
        resolved_params["depth_result_id"] = depth_row.id
        resolved_params["export_format"] = export_format

        now = _utc_now()
        job = ProcessingJob(
            id=str(uuid.uuid4()),
            project_id=project.id,
            media_asset_id=asset.id,
            owner_id=owner_id,
            job_type="video_export" if is_video else "image_export",
            status="queued",
            stage="queued",
            progress_pct=0.0,
            processed_frames=0,
            total_frames=estimated_frames,
            params_json=json.dumps(resolved_params),
            created_at=now,
            updated_at=now,
        )
        db.add(job)
        db.commit()
        db.refresh(job)

        cancel_evt = threading.Event()
        with self._cancel_lock:
            self._cancel_events[job.id] = cancel_evt

        try:
            self._queue.put_nowait(job.id)
        except queue.Full as exc:
            job.status = "failed"
            job.stage = "failed"
            job.error_code = "QUEUE_FULL"
            job.error_message = "Local worker queue is full. Wait for active jobs to complete."
            job.completed_at = _utc_now()
            db.commit()
            with self._cancel_lock:
                self._cancel_events.pop(job.id, None)
            raise AppError(
                status_code=429,
                code="QUEUE_FULL",
                message="Local processing queue is full. Try again once active jobs finish.",
            ) from exc

        return job

    def get_job_for_owner(
        self,
        db: OrmSession,
        *,
        job_id: str,
        owner_id: str,
    ) -> ProcessingJob:
        """Fetch a ProcessingJob and enforce strict ownership."""
        job = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
        if job is None:
            raise AppError(status_code=404, code="JOB_NOT_FOUND", message="Processing job not found.")
        if job.owner_id != owner_id:
            raise AppError(
                status_code=403,
                code="FORBIDDEN",
                message="You do not have permission to view this job.",
            )
        return job

    def request_cancel(
        self,
        db: OrmSession,
        *,
        job_id: str,
        owner_id: str,
    ) -> ProcessingJob:
        """Request cooperative cancellation of a queued or running job."""
        job = self.get_job_for_owner(db, job_id=job_id, owner_id=owner_id)
        if job.status in ("completed", "failed", "cancelled"):
            return job

        with self._cancel_lock:
            evt = self._cancel_events.get(job.id)
            if evt is None:
                evt = threading.Event()
                self._cancel_events[job.id] = evt
            evt.set()

        now = _utc_now()
        if job.status == "queued":
            job.status = "cancelled"
            job.stage = "cancelled"
            job.error_code = "JOB_CANCELLED"
            job.error_message = "Cancelled before execution started."
            job.completed_at = now
            job.updated_at = now
            if job.job_type in ("image_depth", "video_depth"):
                self._restore_project_status_after_abort(db, job.project_id, now)
            db.commit()
            db.refresh(job)
        else:
            job.stage = "cancelling"
            job.updated_at = now
            db.commit()
            db.refresh(job)

        return job

    def _is_job_cancelled(self, job_id: str) -> bool:
        with self._cancel_lock:
            evt = self._cancel_events.get(job_id)
            return bool(evt and evt.is_set())

    def _set_job_stage(self, job_id: str, stage: str) -> None:
        with self._session_factory() as db:
            job = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
            if job is None or job.status not in ("queued", "running"):
                return
            if self._is_job_cancelled(job_id):
                return
            job.stage = stage
            job.updated_at = _utc_now()
            db.commit()

    def _update_frame_progress(
        self, job_id: str, processed: int, total: int, stage: str = "inferring_frames"
    ) -> None:
        with self._session_factory() as db:
            job = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
            if job is None or job.status not in ("queued", "running"):
                return
            if self._is_job_cancelled(job_id):
                return
            safe_total = max(1, total)
            job.processed_frames = processed
            job.total_frames = safe_total
            job.progress_pct = round(min(99.5, (processed / safe_total) * 100.0), 1)
            job.stage = stage
            job.updated_at = _utc_now()
            db.commit()

    def _restore_project_status_after_abort(
        self, db: OrmSession, project_id: str, now: datetime
    ) -> None:
        project = db.scalar(select(Project).where(Project.id == project_id))
        if project is None:
            return
        has_depth = (
            db.scalar(
                select(DepthResult.id)
                .where(DepthResult.project_id == project_id)
                .limit(1)
            )
            is not None
        )
        project.status = "completed" if has_depth else "draft"
        project.updated_at = now

    def _worker_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                job_id = self._queue.get(timeout=0.5)
            except queue.Empty:
                continue

            if job_id is None:
                self._queue.task_done()
                break

            try:
                self._run_single_job(job_id)
            finally:
                with self._cancel_lock:
                    self._cancel_events.pop(job_id, None)
                self._queue.task_done()

    def _try_reuse_cached_image_depth(
        self,
        db: OrmSession,
        *,
        owner_id: str,
        project_id: str,
        media_asset_id: str,
        cache_signature: str,
    ) -> DepthResult | None:
        """Check whether an identical cached image prediction already exists on disk."""
        candidates = list(
            db.scalars(
                select(DepthResult)
                .where(
                    DepthResult.owner_id == owner_id,
                    DepthResult.cache_signature == cache_signature,
                )
                .order_by(desc(DepthResult.created_at))
            ).all()
        )

        for cand in candidates:
            raw_path = self._storage.safe_resolve(self._storage.depth_cache_dir, cand.raw_cache_key)
            norm16_path = (
                self._storage.safe_resolve(self._storage.depth_cache_dir, cand.preview_16bit_key)
                if cand.preview_16bit_key
                else None
            )
            gray8_path = (
                self._storage.safe_resolve(self._storage.depth_cache_dir, cand.preview_8bit_key)
                if cand.preview_8bit_key
                else None
            )
            if not raw_path.is_file() or not (norm16_path and norm16_path.is_file()):
                continue

            if cand.project_id == project_id and cand.media_asset_id == media_asset_id:
                return cand

            new_depth_id = str(uuid.uuid4())
            proj_dir = self._storage.depth_cache_dir / project_id
            proj_dir.mkdir(parents=True, exist_ok=True)

            new_raw_key = f"{project_id}/{new_depth_id}_raw.npy"
            shutil.copy2(raw_path, self._storage.depth_cache_dir / new_raw_key)

            new_norm16_key = f"{project_id}/{new_depth_id}_norm16.png"
            shutil.copy2(norm16_path, self._storage.depth_cache_dir / new_norm16_key)

            new_gray8_key: str | None = None
            if gray8_path and gray8_path.is_file():
                new_gray8_key = f"{project_id}/{new_depth_id}_gray8.png"
                shutil.copy2(gray8_path, self._storage.depth_cache_dir / new_gray8_key)

            new_aux_key: str | None = None
            if cand.confidence_key:
                src_aux = self._storage.safe_resolve(
                    self._storage.depth_cache_dir, cand.confidence_key
                )
                if src_aux.is_file():
                    new_aux_key = f"{project_id}/{new_depth_id}_aux.npz"
                    shutil.copy2(src_aux, self._storage.depth_cache_dir / new_aux_key)

            now = _utc_now()
            cloned = DepthResult(
                id=new_depth_id,
                project_id=project_id,
                media_asset_id=media_asset_id,
                owner_id=owner_id,
                model_id=cand.model_id,
                process_res=cand.process_res,
                normalization_mode=cand.normalization_mode,
                raw_cache_key=new_raw_key,
                preview_16bit_key=new_norm16_key,
                preview_8bit_key=new_gray8_key,
                color_preview_key=None,
                confidence_key=new_aux_key,
                cache_signature=cache_signature,
                device_type=cand.device_type,
                width=cand.width,
                height=cand.height,
                min_depth=cand.min_depth,
                max_depth=cand.max_depth,
                inference_ms=0,
                vram_peak_mb=cand.vram_peak_mb,
                created_at=now,
                updated_at=now,
            )
            db.add(cloned)
            db.flush()
            return cloned

        return None

    def _try_reuse_cached_video_depth(
        self,
        db: OrmSession,
        *,
        owner_id: str,
        project_id: str,
        media_asset_id: str,
        cache_signature: str,
    ) -> DepthResult | None:
        """Reuse an existing cached video DepthResult in the same project if intact on disk."""
        cand = db.scalar(
            select(DepthResult)
            .where(
                DepthResult.owner_id == owner_id,
                DepthResult.project_id == project_id,
                DepthResult.media_asset_id == media_asset_id,
                DepthResult.cache_signature == cache_signature,
            )
            .order_by(desc(DepthResult.created_at))
            .limit(1)
        )
        if cand is None or not cand.frames_dir_key or not cand.preview_video_key:
            return None
        frames_dir = self._storage.safe_resolve(self._storage.depth_cache_dir, cand.frames_dir_key)
        prev_vid = self._storage.safe_resolve(self._storage.depth_cache_dir, cand.preview_video_key)
        if (frames_dir / "manifest.json").is_file() and prev_vid.is_file():
            return cand
        return None

    def _run_single_job(self, job_id: str) -> None:
        self._storage.ensure_directories()

        with self._session_factory() as db:
            job = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
            if job is None or job.status != "queued":
                return

            if self._is_job_cancelled(job_id):
                now = _utc_now()
                job.status = "cancelled"
                job.stage = "cancelled"
                job.error_code = "JOB_CANCELLED"
                job.error_message = "Job cancelled by user."
                job.completed_at = now
                job.updated_at = now
                if job.job_type in ("image_depth", "video_depth"):
                    self._restore_project_status_after_abort(db, job.project_id, now)
                db.commit()
                return

            params: dict[str, Any] = json.loads(job.params_json or "{}")
            job_type = job.job_type
            is_export_job = job_type in ("video_export", "image_export")
            project_id = job.project_id
            owner_id = job.owner_id
            media_asset_id = job.media_asset_id

            asset = (
                db.scalar(select(MediaAsset).where(MediaAsset.id == media_asset_id))
                if media_asset_id
                else None
            )
            if asset is None:
                now = _utc_now()
                job.status = "failed"
                job.stage = "failed"
                job.error_code = "MEDIA_NOT_FOUND"
                job.error_message = "Source media asset no longer exists."
                job.completed_at = now
                job.updated_at = now
                if not is_export_job:
                    self._restore_project_status_after_abort(db, project_id, now)
                db.commit()
                return

            source_path = self._storage.safe_resolve(self._storage.uploads_dir, asset.storage_key)
            asset_id: str = asset.id
            now = _utc_now()
            job.status = "running"
            job.stage = "encoding_frames" if is_export_job else "validating_input"
            job.started_at = now
            job.updated_at = now
            db.commit()

        depth_id = str(uuid.uuid4())

        try:
            if is_export_job:
                self._execute_export_job(
                    job_id=job_id,
                    job_type=job_type,
                    project_id=project_id,
                    owner_id=owner_id,
                    source_path=source_path,
                    params=params,
                )
            elif job_type == "video_depth":
                self._execute_video_depth_job(
                    job_id=job_id,
                    depth_id=depth_id,
                    project_id=project_id,
                    owner_id=owner_id,
                    asset_id=asset_id,
                    source_path=source_path,
                    params=params,
                )
            else:
                self._execute_image_depth_job(
                    job_id=job_id,
                    depth_id=depth_id,
                    project_id=project_id,
                    owner_id=owner_id,
                    asset_id=asset_id,
                    source_path=source_path,
                    params=params,
                )

        except (InferenceCancelledError, VideoExportCancelledError):
            if not is_export_job:
                _cleanup_partial_depth_files(self._storage, project_id, depth_id, job_id=job_id)
            with self._session_factory() as db:
                now = _utc_now()
                job_row = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
                if job_row is not None:
                    job_row.status = "cancelled"
                    job_row.stage = "cancelled"
                    job_row.error_code = "JOB_CANCELLED"
                    job_row.error_message = (
                        "Export cancelled by user."
                        if is_export_job
                        else "Inference job cancelled by user."
                    )
                    job_row.completed_at = now
                    job_row.updated_at = now
                if not is_export_job:
                    self._restore_project_status_after_abort(db, project_id, now)
                db.commit()

        except InferenceError as exc:
            if not is_export_job:
                _cleanup_partial_depth_files(self._storage, project_id, depth_id, job_id=job_id)
            with self._session_factory() as db:
                now = _utc_now()
                job_row = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
                proj_row = db.scalar(select(Project).where(Project.id == project_id))
                if job_row is not None:
                    job_row.status = "failed"
                    job_row.stage = "failed"
                    job_row.error_code = exc.code
                    job_row.error_message = exc.message
                    if exc.suggested_retry is not None:
                        job_row.suggestion_json = json.dumps(exc.suggested_retry)
                    job_row.completed_at = now
                    job_row.updated_at = now
                if not is_export_job and proj_row is not None:
                    proj_row.status = "failed"
                    proj_row.updated_at = now
                db.commit()

        except (ImagePipelineError, VideoPipelineError, VideoProbeError) as exc:
            if not is_export_job:
                _cleanup_partial_depth_files(self._storage, project_id, depth_id, job_id=job_id)
            with self._session_factory() as db:
                now = _utc_now()
                job_row = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
                proj_row = db.scalar(select(Project).where(Project.id == project_id))
                if job_row is not None:
                    job_row.status = "failed"
                    job_row.stage = "failed"
                    job_row.error_code = exc.code
                    job_row.error_message = exc.message
                    job_row.completed_at = now
                    job_row.updated_at = now
                if not is_export_job and proj_row is not None:
                    proj_row.status = "failed"
                    proj_row.updated_at = now
                db.commit()

        except Exception as exc:
            if not is_export_job:
                _cleanup_partial_depth_files(self._storage, project_id, depth_id, job_id=job_id)
            with self._session_factory() as db:
                now = _utc_now()
                job_row = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
                proj_row = db.scalar(select(Project).where(Project.id == project_id))
                if job_row is not None:
                    job_row.status = "failed"
                    job_row.stage = "failed"
                    job_row.error_code = "INTERNAL_ERROR"
                    job_row.error_message = f"Unexpected processing failure: {exc}"
                    job_row.completed_at = now
                    job_row.updated_at = now
                if not is_export_job and proj_row is not None:
                    proj_row.status = "failed"
                    proj_row.updated_at = now
                db.commit()

    def _execute_image_depth_job(
        self,
        *,
        job_id: str,
        depth_id: str,
        project_id: str,
        owner_id: str,
        asset_id: str,
        source_path: Path,
        params: dict[str, Any],
    ) -> None:
        model_id = str(params.get("model_id", DEFAULT_IMAGE_MODEL_ID))
        process_res = int(params.get("process_res", 504))
        requested_device = str(params.get("device", "cuda"))
        percentile_low = float(params.get("percentile_low", 1.0))
        percentile_high = float(params.get("percentile_high", 99.0))
        colorize_preview = params.get("colorize_preview_colormap")
        force_recompute = bool(params.get("force_recompute", False))

        decoded = load_and_validate_source_image(
            source_path,
            max_upload_mb=self._settings.max_image_upload_mb,
        )
        if self._is_job_cancelled(job_id):
            raise InferenceCancelledError()

        self._set_job_stage(job_id, "checking_cache")
        cache_sig = compute_inference_cache_signature(
            file_sha256=decoded.file_sha256,
            model_id=model_id,
            process_res=process_res,
            device_type=requested_device,
            percentile_low=percentile_low,
            percentile_high=percentile_high,
        )

        if not force_recompute:
            with self._session_factory() as db:
                cached = self._try_reuse_cached_image_depth(
                    db,
                    owner_id=owner_id,
                    project_id=project_id,
                    media_asset_id=asset_id,
                    cache_signature=cache_sig,
                )
                if cached is not None:
                    now = _utc_now()
                    job_row = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
                    proj_row = db.scalar(select(Project).where(Project.id == project_id))
                    if job_row is not None:
                        params["cache_hit"] = True
                        job_row.params_json = json.dumps(params)
                        job_row.status = "completed"
                        job_row.stage = "completed"
                        job_row.progress_pct = 100.0
                        job_row.processed_frames = 1
                        job_row.result_depth_id = cached.id
                        job_row.completed_at = now
                        job_row.updated_at = now
                    if proj_row is not None:
                        proj_row.status = "completed"
                        proj_row.updated_at = now
                    es_row = db.scalar(
                        select(EditorSettings).where(EditorSettings.project_id == project_id)
                    )
                    if es_row is not None:
                        es_row.active_depth_result_id = cached.id
                        es_row.updated_at = now
                    db.commit()
                    return

        prediction = self._model_manager.predict_image(
            decoded.rgb_uint8,
            model_id=model_id,
            process_res=process_res,
            requested_device=requested_device,
            on_stage=lambda stg: self._set_job_stage(job_id, stg),
            is_cancelled=lambda: self._is_job_cancelled(job_id),
        )

        if self._is_job_cancelled(job_id):
            raise InferenceCancelledError()

        self._set_job_stage(job_id, "postprocessing")
        artifacts = save_depth_prediction_artifacts(
            depth_cache_dir=self._storage.depth_cache_dir,
            project_id=project_id,
            depth_id=depth_id,
            raw_depth_f32=prediction.depth_f32,
            confidence_f32=prediction.confidence_f32,
            sky_mask=prediction.sky_mask,
            orig_width=decoded.width,
            orig_height=decoded.height,
            percentile_low=percentile_low,
            percentile_high=percentile_high,
            colorize_colormap=colorize_preview,
        )

        if self._is_job_cancelled(job_id):
            _cleanup_partial_depth_files(self._storage, project_id, depth_id)
            raise InferenceCancelledError()

        self._set_job_stage(job_id, "saving_artifacts")
        with self._session_factory() as db:
            if self._is_job_cancelled(job_id):
                _cleanup_partial_depth_files(self._storage, project_id, depth_id)
                raise InferenceCancelledError()

            now = _utc_now()
            depth_record = DepthResult(
                id=depth_id,
                project_id=project_id,
                media_asset_id=asset_id,
                owner_id=owner_id,
                model_id=prediction.model_id,
                process_res=prediction.process_res,
                normalization_mode=artifacts.normalization_mode,
                raw_cache_key=artifacts.raw_cache_key,
                preview_16bit_key=artifacts.preview_16bit_key,
                preview_8bit_key=artifacts.preview_8bit_key,
                color_preview_key=artifacts.color_preview_key,
                confidence_key=artifacts.aux_key,
                cache_signature=cache_sig,
                device_type=prediction.device_used,
                width=artifacts.width,
                height=artifacts.height,
                min_depth=artifacts.min_depth,
                max_depth=artifacts.max_depth,
                inference_ms=prediction.inference_ms,
                vram_peak_mb=prediction.vram_allocated_peak_mb,
                created_at=now,
                updated_at=now,
            )
            db.add(depth_record)

            job_row = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
            proj_row = db.scalar(select(Project).where(Project.id == project_id))
            if job_row is not None:
                params["cache_hit"] = False
                params["model_load_ms"] = prediction.model_load_ms
                params["inference_ms"] = prediction.inference_ms
                params["vram_allocated_peak_mb"] = prediction.vram_allocated_peak_mb
                params["vram_reserved_peak_mb"] = prediction.vram_reserved_peak_mb
                job_row.params_json = json.dumps(params)
                job_row.status = "completed"
                job_row.stage = "completed"
                job_row.progress_pct = 100.0
                job_row.processed_frames = 1
                job_row.result_depth_id = depth_record.id
                job_row.completed_at = now
                job_row.updated_at = now

            if proj_row is not None:
                proj_row.status = "completed"
                proj_row.updated_at = now
            es_row = db.scalar(
                select(EditorSettings).where(EditorSettings.project_id == project_id)
            )
            if es_row is not None:
                es_row.active_depth_result_id = depth_record.id
                es_row.updated_at = now

            db.commit()

    def _execute_video_depth_job(
        self,
        *,
        job_id: str,
        depth_id: str,
        project_id: str,
        owner_id: str,
        asset_id: str,
        source_path: Path,
        params: dict[str, Any],
    ) -> None:
        model_id = str(params.get("model_id", DEFAULT_VIDEO_MODEL_ID))
        process_res = int(params.get("process_res", 504))
        requested_device = str(params.get("device", "cuda"))
        percentile_low = float(params.get("percentile_low", 1.0))
        percentile_high = float(params.get("percentile_high", 99.0))
        fps_mode = str(params.get("fps_mode", "original"))
        stabilization_mode = str(params.get("stabilization_mode", "stabilized"))
        temporal_smoothing = float(params.get("temporal_smoothing", 0.25))
        scene_cut_threshold = float(params.get("scene_cut_threshold", 0.28))
        trim_start = float(params.get("trim_start", 0.0))
        raw_trim_end = params.get("trim_end")
        trim_end = float(raw_trim_end) if raw_trim_end is not None else None
        force_recompute = bool(params.get("force_recompute", False))

        if not source_path.is_file():
            raise VideoPipelineError("MEDIA_NOT_FOUND", "Source video file is missing from disk.")

        vmeta = probe_and_validate_video(
            source_path,
            max_duration_seconds=float(self._settings.max_video_duration_seconds),
        )
        if self._is_job_cancelled(job_id):
            raise InferenceCancelledError()

        self._set_job_stage(job_id, "checking_cache")
        file_sha = _sha256_file_stream(source_path)
        eff_end = (
            min(vmeta.duration_seconds, trim_end)
            if (trim_end is not None and trim_end > 0)
            else vmeta.duration_seconds
        )
        cache_sig = hashlib.sha256(
            (
                f"v1_video|{file_sha}|{model_id}|{process_res}|{requested_device.lower()}|"
                f"{fps_mode}|{trim_start:.3f}|{eff_end:.3f}|"
                f"{percentile_low:.2f}|{percentile_high:.2f}"
            ).encode("utf-8")
        ).hexdigest()

        if not force_recompute:
            with self._session_factory() as db:
                cached = self._try_reuse_cached_video_depth(
                    db,
                    owner_id=owner_id,
                    project_id=project_id,
                    media_asset_id=asset_id,
                    cache_signature=cache_sig,
                )
                if cached is not None:
                    now = _utc_now()
                    job_row = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
                    proj_row = db.scalar(select(Project).where(Project.id == project_id))
                    if job_row is not None:
                        params["cache_hit"] = True
                        job_row.params_json = json.dumps(params)
                        job_row.status = "completed"
                        job_row.stage = "completed"
                        job_row.progress_pct = 100.0
                        job_row.processed_frames = cached.frame_count or job_row.total_frames
                        job_row.total_frames = cached.frame_count or job_row.total_frames
                        job_row.result_depth_id = cached.id
                        job_row.completed_at = now
                        job_row.updated_at = now
                    if proj_row is not None:
                        proj_row.status = "completed"
                        proj_row.updated_at = now
                    es_row = db.scalar(
                        select(EditorSettings).where(EditorSettings.project_id == project_id)
                    )
                    if es_row is not None:
                        es_row.active_depth_result_id = cached.id
                        es_row.updated_at = now
                    db.commit()
                    return

        last_commit_t = 0.0

        def _throttled_frame_progress(done: int, total: int) -> None:
            nonlocal last_commit_t
            now_t = time.monotonic()
            if done == 1 or done >= total or (now_t - last_commit_t) >= 0.12:
                last_commit_t = now_t
                self._update_frame_progress(job_id, done, total)

        artifacts = run_streaming_video_depth_pipeline(
            source_video_path=source_path,
            depth_cache_dir=self._storage.depth_cache_dir,
            temp_dir=self._storage.temp_dir,
            project_id=project_id,
            depth_id=depth_id,
            job_id=job_id,
            model_manager=self._model_manager,
            model_id=model_id,
            process_res=process_res,
            requested_device=requested_device,
            fps_mode=fps_mode,
            stabilization_mode=stabilization_mode,
            temporal_smoothing=temporal_smoothing,
            percentile_low=percentile_low,
            percentile_high=percentile_high,
            scene_cut_threshold=scene_cut_threshold,
            trim_start=trim_start,
            trim_end=trim_end,
            max_duration_seconds=float(self._settings.max_video_duration_seconds),
            on_stage=lambda stg: self._set_job_stage(job_id, stg),
            on_frame_progress=_throttled_frame_progress,
            is_cancelled=lambda: self._is_job_cancelled(job_id),
        )

        if self._is_job_cancelled(job_id):
            _cleanup_partial_depth_files(self._storage, project_id, depth_id, job_id=job_id)
            raise InferenceCancelledError()

        self._set_job_stage(job_id, "saving_artifacts")
        with self._session_factory() as db:
            if self._is_job_cancelled(job_id):
                _cleanup_partial_depth_files(self._storage, project_id, depth_id, job_id=job_id)
                raise InferenceCancelledError()

            now = _utc_now()
            depth_record = DepthResult(
                id=depth_id,
                project_id=project_id,
                media_asset_id=asset_id,
                owner_id=owner_id,
                model_id=model_id,
                process_res=process_res,
                normalization_mode=f"video_{stabilization_mode}",
                raw_cache_key=artifacts.manifest_key,
                preview_16bit_key=None,
                preview_8bit_key=artifacts.poster_gray8_key,
                color_preview_key=None,
                confidence_key=None,
                cache_signature=cache_sig,
                device_type=requested_device.lower(),
                width=artifacts.orig_width,
                height=artifacts.orig_height,
                min_depth=None,
                max_depth=None,
                inference_ms=artifacts.total_inference_ms,
                vram_peak_mb=artifacts.vram_peak_mb,
                frame_count=artifacts.frame_count,
                fps=artifacts.effective_fps,
                duration_seconds=artifacts.duration_seconds,
                stabilization_mode=stabilization_mode,
                preview_video_key=artifacts.preview_stab_video_key,
                preview_raw_video_key=artifacts.preview_raw_video_key,
                frames_dir_key=artifacts.frames_dir_key,
                strip_key=artifacts.strip_key,
                created_at=now,
                updated_at=now,
            )
            db.add(depth_record)

            job_row = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
            proj_row = db.scalar(select(Project).where(Project.id == project_id))
            if job_row is not None:
                params["cache_hit"] = False
                params["inference_ms"] = artifacts.total_inference_ms
                params["vram_allocated_peak_mb"] = artifacts.vram_peak_mb
                params["was_vfr_converted"] = artifacts.was_vfr_converted
                params["scene_cuts"] = artifacts.scene_cut_frames
                job_row.params_json = json.dumps(params)
                job_row.status = "completed"
                job_row.stage = "completed"
                job_row.progress_pct = 100.0
                job_row.processed_frames = artifacts.frame_count
                job_row.total_frames = artifacts.frame_count
                job_row.result_depth_id = depth_record.id
                job_row.completed_at = now
                job_row.updated_at = now

            if proj_row is not None:
                proj_row.status = "completed"
                proj_row.updated_at = now
            es_row = db.scalar(
                select(EditorSettings).where(EditorSettings.project_id == project_id)
            )
            if es_row is not None:
                es_row.active_depth_result_id = depth_record.id
                es_row.updated_at = now

            db.commit()

    def _execute_export_job(
        self,
        *,
        job_id: str,
        job_type: str,
        project_id: str,
        owner_id: str,
        source_path: Path,
        params: dict[str, Any],
    ) -> None:
        with self._session_factory() as db:
            proj = db.scalar(select(Project).where(Project.id == project_id))
            depth_id = params.get("depth_result_id")
            depth_row = db.scalar(
                select(DepthResult).where(
                    DepthResult.id == str(depth_id),
                    DepthResult.project_id == project_id,
                    DepthResult.owner_id == owner_id,
                )
            )
            es = db.scalar(select(EditorSettings).where(EditorSettings.project_id == project_id))
            if proj is None or depth_row is None:
                raise ImagePipelineError("DEPTH_RESULT_NOT_FOUND", "Depth result not found for export.")
            project_name = proj.name
            raw_cache_key = depth_row.raw_cache_key
            aux_key = depth_row.confidence_key
            preview_16bit_key = depth_row.preview_16bit_key
            frames_dir_key = depth_row.frames_dir_key
            depth_result_id = depth_row.id
            model_meta = {
                "model_id": depth_row.model_id,
                "process_res": depth_row.process_res,
                "device_type": depth_row.device_type,
                "normalization_mode": depth_row.normalization_mode,
                "min_raw_prediction": depth_row.min_depth,
                "max_raw_prediction": depth_row.max_depth,
            }
            raw_adj = params.get("adjustments")
            if isinstance(raw_adj, dict):
                adj = DepthAdjustmentParams(
                    colormap=str(raw_adj.get("colormap", "grayscale")),
                    invert=bool(raw_adj.get("invert", False)),
                    near_clip=float(raw_adj.get("near_clip", 0.0)),
                    far_clip=float(raw_adj.get("far_clip", 1.0)),
                    gamma=float(raw_adj.get("gamma", 1.0)),
                    contrast=float(raw_adj.get("contrast", 1.0)),
                    brightness=float(raw_adj.get("brightness", 0.0)),
                    percentile_norm=bool(raw_adj.get("percentile_norm", True)),
                    percentile_low=float(raw_adj.get("percentile_low", 1.0)),
                    percentile_high=float(raw_adj.get("percentile_high", 99.0)),
                    gaussian_smoothing=float(raw_adj.get("gaussian_smoothing", 0.0)),
                    edge_refinement=float(raw_adj.get("edge_refinement", 0.0)),
                )
            elif es is not None:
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

        export_format = str(params.get("export_format", "mp4_h264" if job_type == "video_export" else "png_16bit"))
        layout = str(params.get("layout", "depth_only"))
        include_meta = bool(params.get("include_metadata_json", False))
        output_filename = params.get("output_filename")

        if self._is_job_cancelled(job_id):
            raise VideoExportCancelledError()

        if job_type == "video_export":
            if not frames_dir_key:
                raise VideoPipelineError("DEPTH_RESULT_NOT_FOUND", "Video depth frames missing.")
            last_commit_t = 0.0

            def _throttled_export_progress(done: int, total: int) -> None:
                nonlocal last_commit_t
                now_t = time.monotonic()
                if done == 1 or done >= total or (now_t - last_commit_t) >= 0.10:
                    last_commit_t = now_t
                    self._update_frame_progress(job_id, done, total, stage="encoding_frames")

            rendered_v = render_video_export_file(
                exports_dir=self._storage.exports_dir,
                depth_cache_dir=self._storage.depth_cache_dir,
                thumbnails_dir=self._storage.thumbnails_dir,
                project_id=project_id,
                project_name=project_name,
                source_video_path=source_path,
                frames_dir_key=frames_dir_key,
                adjustments=adj,
                export_format=export_format,  # type: ignore[arg-type]
                layout=layout,  # type: ignore[arg-type]
                output_mode=str(params.get("output_mode", "stabilized")),  # type: ignore[arg-type]
                temporal_smoothing=float(params.get("temporal_smoothing", 0.25)),
                preserve_audio=bool(params.get("preserve_audio", True)),
                quality_preset=str(params.get("quality_preset", "balanced")),  # type: ignore[arg-type]
                crf=(int(params["crf"]) if params.get("crf") is not None else None),
                target_width=(
                    int(params["target_width"]) if params.get("target_width") else None
                ),
                target_height=(
                    int(params["target_height"]) if params.get("target_height") else None
                ),
                target_fps=(
                    float(params["target_fps"]) if params.get("target_fps") else None
                ),
                export_trim_start=(
                    float(params["trim_start"]) if params.get("trim_start") is not None else None
                ),
                export_trim_end=(
                    float(params["trim_end"]) if params.get("trim_end") is not None else None
                ),
                output_filename=output_filename,
                include_metadata_json=include_meta,
                model_metadata=model_meta,
                on_frame_progress=_throttled_export_progress,
                is_cancelled=lambda: self._is_job_cancelled(job_id),
            )
            export_id = rendered_v.export_id
            storage_key = rendered_v.storage_key
            filename = rendered_v.filename
            mime_type = rendered_v.mime_type
            file_size = rendered_v.file_size_bytes
            out_w = rendered_v.width
            out_h = rendered_v.height
            dur_s = rendered_v.duration_seconds
            f_cnt = rendered_v.frame_count
            thumb_key = rendered_v.thumbnail_key
            meta_key = rendered_v.metadata_key
            meta_dict = rendered_v.metadata_dict
        else:
            rendered_i = render_image_export_file(
                exports_dir=self._storage.exports_dir,
                depth_cache_dir=self._storage.depth_cache_dir,
                thumbnails_dir=self._storage.thumbnails_dir,
                project_id=project_id,
                project_name=project_name,
                source_image_path=source_path,
                raw_cache_key=raw_cache_key,
                aux_key=aux_key,
                preview_16bit_key=preview_16bit_key,
                adjustments=adj,
                export_format=export_format,  # type: ignore[arg-type]
                layout=layout,  # type: ignore[arg-type]
                jpeg_quality=int(params.get("jpeg_quality", 92)),
                target_width=(
                    int(params["target_width"]) if params.get("target_width") else None
                ),
                target_height=(
                    int(params["target_height"]) if params.get("target_height") else None
                ),
                output_filename=output_filename,
                include_metadata_json=include_meta,
                model_metadata=model_meta,
            )
            export_id = rendered_i.export_id
            storage_key = rendered_i.storage_key
            filename = rendered_i.filename
            mime_type = rendered_i.mime_type
            file_size = rendered_i.file_size_bytes
            out_w = rendered_i.width
            out_h = rendered_i.height
            dur_s = None
            f_cnt = 1
            thumb_key = rendered_i.thumbnail_key
            meta_key = rendered_i.metadata_key
            meta_dict = rendered_i.metadata_dict

        with self._session_factory() as db:
            if self._is_job_cancelled(job_id):
                (self._storage.exports_dir / storage_key).unlink(missing_ok=True)
                if meta_key:
                    (self._storage.exports_dir / meta_key).unlink(missing_ok=True)
                if thumb_key:
                    (self._storage.thumbnails_dir / thumb_key).unlink(missing_ok=True)
                raise VideoExportCancelledError()

            now = _utc_now()
            record = ExportRecord(
                id=export_id,
                project_id=project_id,
                depth_result_id=depth_result_id,
                job_id=job_id,
                owner_id=owner_id,
                export_format=export_format,
                layout=layout,
                mime_type=mime_type,
                storage_key=storage_key,
                filename=filename,
                file_size_bytes=file_size,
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
            job_row = db.scalar(select(ProcessingJob).where(ProcessingJob.id == job_id))
            if job_row is not None:
                job_row.status = "completed"
                job_row.stage = "completed"
                job_row.progress_pct = 100.0
                job_row.processed_frames = f_cnt or 1
                job_row.total_frames = max(1, f_cnt or 1)
                job_row.result_export_id = record.id
                job_row.completed_at = now
                job_row.updated_at = now
            db.commit()


_job_manager_lock = threading.Lock()
_job_manager_instance: JobManager | None = None


def get_job_manager() -> JobManager:
    """Return active JobManager singleton."""
    global _job_manager_instance
    with _job_manager_lock:
        if _job_manager_instance is None:
            _job_manager_instance = JobManager()
        return _job_manager_instance


def set_job_manager_for_testing(manager: JobManager | None) -> None:
    """Override or reset the JobManager singleton inside isolated test suites."""
    global _job_manager_instance
    with _job_manager_lock:
        if _job_manager_instance is not None and _job_manager_instance is not manager:
            _job_manager_instance.stop(timeout=2.0)
        _job_manager_instance = manager
