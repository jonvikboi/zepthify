"""Domain 3 — Project, media upload/ownership, depth import, and editor settings services."""

from __future__ import annotations

import io
import json
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

import cv2
import numpy as np
from PIL import Image, ImageOps
from sqlalchemy import asc, desc, func, select
from sqlalchemy.orm import Session as OrmSession
from sqlalchemy.orm import selectinload

from app.api.errors import AppError
from app.core.config import Settings
from app.db.models import (
    DepthResult,
    EditorSettings,
    ExportRecord,
    MediaAsset,
    Project,
    UserPreferences,
)
from app.processing.image.media_io import (
    EXT_BY_MIME,
    IMAGE_MIME_TYPES,
    VIDEO_MIME_TYPES,
    probe_image_and_create_thumbnail,
    sniff_mime_type,
)
from app.processing.image.pipeline import (
    MAX_DECODED_PIXELS,
    MAX_IMAGE_DIMENSION,
    normalize_proximity_percentile,
    save_depth_prediction_artifacts,
    write_png_uint8_gray,
    write_png_uint16,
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

    prefs = db.scalar(select(UserPreferences).where(UserPreferences.user_id == owner_id))
    if prefs is not None:
        default_model = (
            prefs.default_image_model_id
            if media_type == "image"
            else prefs.default_video_model_id
        )
        default_res = prefs.default_process_res
        default_device = prefs.preferred_device
        default_cmap = prefs.default_colormap
    else:
        default_model = (
            "depth-anything/DA3-BASE" if media_type == "image" else "depth-anything/DA3-SMALL"
        )
        default_res = 504
        default_device = "cuda"
        default_cmap = "grayscale"

    settings_row = EditorSettings(
        project_id=project.id,
        owner_id=owner_id,
        selected_model_id=default_model,
        process_res=default_res,
        preferred_device=default_device,
        colormap=default_cmap,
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
        "active_depth_result_id",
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


DepthConvention = Literal["near_white", "far_white", "raw_distance_z"]
ALLOWED_IMPORT_DEPTH_CONVENTIONS: set[str] = {"near_white", "far_white", "raw_distance_z"}
ALLOWED_IMPORT_NUMERIC_KINDS: set[str] = {"u", "i", "f"}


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
    depth_convention: str = "near_white",
) -> DepthResult:
    """Validate and import an existing depth map (PNG/TIFF/JPEG/WebP or NumPy .npy) into DepthResult."""
    if depth_convention not in ALLOWED_IMPORT_DEPTH_CONVENTIONS:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message=(
                f"Unsupported depth_convention '{depth_convention}'. "
                "Use 'near_white', 'far_white', or 'raw_distance_z'."
            ),
        )

    project = get_project_for_owner(
        db, project_id=project_id, owner_id=owner_id, with_details=True
    )
    if not project.media_assets:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Import a source media asset before importing a depth map.",
        )
    if not file_bytes:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Imported depth map file is empty.",
        )

    if len(file_bytes) > settings.max_image_upload_mb * 1024 * 1024:
        raise AppError(
            status_code=413,
            code="PAYLOAD_TOO_LARGE",
            message=f"Depth map exceeds {settings.max_image_upload_mb} MB limit.",
        )

    is_npy = file_bytes.startswith(b"\x93NUMPY") or filename.lower().endswith(".npy")
    arr_2d: np.ndarray

    if is_npy:
        if not file_bytes.startswith(b"\x93NUMPY"):
            raise AppError(
                status_code=415,
                code="UNSUPPORTED_MEDIA_TYPE",
                message="Invalid NumPy .npy magic header.",
            )
        try:
            loaded = np.load(io.BytesIO(file_bytes), allow_pickle=False)
        except ValueError as exc:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Rejected unsafe or corrupted NumPy depth array: {exc}",
            ) from exc
        except Exception as exc:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Failed to decode NumPy depth array: {exc}",
            ) from exc

        if not isinstance(loaded, np.ndarray) or loaded.dtype.kind not in ALLOWED_IMPORT_NUMERIC_KINDS:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=(
                    f"Unsupported NumPy data type '{getattr(loaded, 'dtype', 'unknown')}'. "
                    "Expected float16/float32/float64 or uint8/uint16 integer depth array."
                ),
            )
        if loaded.ndim == 3 and 1 in (loaded.shape[0], loaded.shape[2]):
            loaded = np.squeeze(loaded)
        if loaded.ndim != 2:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Expected a 2D (H, W) depth array, got shape {loaded.shape}.",
            )
        arr_2d = loaded
    else:
        detected_mime = sniff_mime_type(file_bytes[:64], declared_mime, filename)
        if detected_mime not in IMAGE_MIME_TYPES:
            raise AppError(
                status_code=415,
                code="UNSUPPORTED_MEDIA_TYPE",
                message="Depth map imports must be PNG, TIFF, JPEG, WebP, or NumPy (.npy).",
            )
        buf = np.frombuffer(file_bytes, dtype=np.uint8)
        decoded_cv = cv2.imdecode(buf, cv2.IMREAD_UNCHANGED)
        if decoded_cv is not None:
            if decoded_cv.dtype.kind not in ALLOWED_IMPORT_NUMERIC_KINDS:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message=f"Unsupported depth image pixel dtype '{decoded_cv.dtype}'.",
                )
            if decoded_cv.ndim == 3:
                if decoded_cv.shape[2] == 4:
                    decoded_cv = cv2.cvtColor(decoded_cv, cv2.COLOR_BGRA2GRAY)
                elif decoded_cv.shape[2] == 3:
                    decoded_cv = cv2.cvtColor(decoded_cv, cv2.COLOR_BGR2GRAY)
                else:
                    decoded_cv = decoded_cv[:, :, 0]
            arr_2d = decoded_cv
        else:
            try:
                with Image.open(io.BytesIO(file_bytes)) as pil_img:
                    oriented = ImageOps.exif_transpose(pil_img)
                    arr_2d = np.asarray(oriented.convert("L"), dtype=np.float32)
            except Exception as exc:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message=f"Unable to decode imported depth image: {exc}",
                ) from exc

    imp_h, imp_w = int(arr_2d.shape[0]), int(arr_2d.shape[1])
    if imp_w < 2 or imp_h < 2:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message=f"Imported depth dimensions ({imp_w}x{imp_h}) are too small (minimum 2x2).",
        )
    if imp_w > MAX_IMAGE_DIMENSION or imp_h > MAX_IMAGE_DIMENSION or (imp_w * imp_h) > MAX_DECODED_PIXELS:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message=f"Imported depth dimensions ({imp_w}x{imp_h}) exceed safety limits.",
        )

    primary_asset = project.media_assets[-1]
    target_w = primary_asset.width or imp_w
    target_h = primary_asset.height or imp_h
    if primary_asset.width and primary_asset.height:
        src_aspect = float(primary_asset.width) / float(max(1, primary_asset.height))
        imp_aspect = float(imp_w) / float(max(1, imp_h))
        rel_diff = abs(imp_aspect - src_aspect) / max(1e-6, src_aspect)
        if rel_diff > 0.25:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=(
                    f"Imported depth map aspect ratio ({imp_w}x{imp_h}) does not match "
                    f"source media ({primary_asset.width}x{primary_asset.height})."
                ),
            )

    arr_f64 = np.asarray(arr_2d, dtype=np.float64)
    if not np.all(np.isfinite(arr_f64)):
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Imported depth map contains NaN or infinite numeric values.",
        )

    d_min = float(np.min(arr_f64))
    d_max = float(np.max(arr_f64))
    span = d_max - d_min

    if depth_convention == "raw_distance_z" and d_min <= 0.0:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Raw relative depth Z convention requires strictly positive values (> 0).",
        )

    storage.ensure_directories()
    depth_id = str(uuid.uuid4())

    if depth_convention == "raw_distance_z":
        artifacts = save_depth_prediction_artifacts(
            depth_cache_dir=storage.depth_cache_dir,
            project_id=project.id,
            depth_id=depth_id,
            raw_depth_f32=arr_f64.astype(np.float32),
            confidence_f32=None,
            sky_mask=None,
            orig_width=target_w,
            orig_height=target_h,
        )
        raw_cache_key = artifacts.raw_cache_key
        preview_16bit_key = artifacts.preview_16bit_key
        preview_8bit_key = artifacts.preview_8bit_key
        norm_mode = "imported_raw_z"
    else:
        if span < 1e-7:
            # Fronto-parallel uniform depth plane: preserve normalized uint8/uint16 level or 0.5
            if arr_2d.dtype == np.uint8:
                flat_level = float(np.clip(d_min / 255.0, 0.0, 1.0))
            elif arr_2d.dtype == np.uint16:
                flat_level = float(np.clip(d_min / 65535.0, 0.0, 1.0))
            elif 0.0 <= d_min <= 1.0:
                flat_level = float(d_min)
            else:
                flat_level = 0.5
            if depth_convention == "far_white":
                flat_level = 1.0 - flat_level
            prox_native = np.full((imp_h, imp_w), flat_level, dtype=np.float32)
        elif depth_convention == "far_white":
            prox_native = ((d_max - arr_f64) / span).astype(np.float32)
        else:
            prox_native = ((arr_f64 - d_min) / span).astype(np.float32)

        proj_cache_dir = (storage.depth_cache_dir / project.id).resolve()
        proj_cache_dir.mkdir(parents=True, exist_ok=True)

        raw_cache_key = f"{project.id}/{depth_id}_prox.npy"
        np.save(storage.depth_cache_dir / raw_cache_key, np.clip(prox_native, 0.0, 1.0))

        if imp_w != target_w or imp_h != target_h:
            base_prox = cv2.resize(
                prox_native, (int(target_w), int(target_h)), interpolation=cv2.INTER_CUBIC
            )
            base_prox = np.clip(base_prox, 0.0, 1.0).astype(np.float32, copy=False)
        else:
            base_prox = np.clip(prox_native, 0.0, 1.0).astype(np.float32, copy=False)

        preview_16bit_key = f"{project.id}/{depth_id}_norm16.png"
        u16_arr = np.round(base_prox * 65535.0).astype(np.uint16)
        write_png_uint16(storage.depth_cache_dir / preview_16bit_key, u16_arr)

        pct_01 = normalize_proximity_percentile(base_prox, percentile_low=1.0, percentile_high=99.0)
        preview_8bit_key = f"{project.id}/{depth_id}_gray8.png"
        write_png_uint8_gray(
            storage.depth_cache_dir / preview_8bit_key,
            np.round(pct_01 * 255.0).astype(np.uint8),
        )
        norm_mode = f"imported_{depth_convention}"

    now = _utc_now()
    record = DepthResult(
        id=depth_id,
        project_id=project.id,
        media_asset_id=primary_asset.id,
        owner_id=owner_id,
        model_id="imported/user-depth-map",
        process_res=max(imp_w, imp_h),
        normalization_mode=norm_mode,
        raw_cache_key=raw_cache_key,
        preview_16bit_key=preview_16bit_key,
        preview_8bit_key=preview_8bit_key,
        device_type="imported",
        width=target_w,
        height=target_h,
        min_depth=round(d_min, 6),
        max_depth=round(d_max, 6),
        created_at=now,
        updated_at=now,
    )
    db.add(record)
    project.status = "completed"
    project.updated_at = now
    if project.editor_settings is not None:
        project.editor_settings.active_depth_result_id = depth_id
        project.editor_settings.updated_at = now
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
            _unlink_safely(storage, storage.exports_dir, export_rec.metadata_key)
            _unlink_safely(storage, storage.thumbnails_dir, export_rec.thumbnail_key)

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
        .options(selectinload(ExportRecord.project))
        .where(ExportRecord.owner_id == owner_id)
        .order_by(desc(ExportRecord.created_at))
    )
    return list(db.scalars(stmt).all())
