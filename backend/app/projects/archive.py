"""Domain 3 — Versioned Zepthify Project Archive (`.zepth.zip`, schema v1.0).

Bundles and restores portable local projects containing:
- Project metadata (`name`, `description`, `media_type`, `status`, `is_favourite`)
- Source media (`media/*`)
- Cached depth predictions (`depth/*`, optional via `include_depth_cache`)
- Non-destructive adjustment settings & saved presets (`editor_settings`)
- Required AI model metadata (`model_id`, `process_res`, `normalization_mode`, `device_type`, stats)
- Optional preview & filmstrip images (`previews/*`, optional via `include_previews`)

Security guarantees on import:
- Magic-byte & ZipInfo header inspection before extracting any file bytes.
- Strict rejection of `..` traversal, leading `/`, Windows backslashes `\\`, drive letters `:`,
  null bytes, symlinks, special device nodes, encrypted entries, and unknown top-level paths.
- Streaming chunk extraction with hard per-file (`<= 550 MB`) and total (`<= 1.2 GB`)
  uncompressed byte counters + compression-ratio ceiling (zip-bomb defense).
- NumPy `.npy`/`.npz` validation with `allow_pickle=False` (zero arbitrary code execution).
- Re-verification of source media via Pillow / FFprobe.
- Fresh UUIDs and `owner_id = current_user.id` assigned to all imported records.
"""

from __future__ import annotations

import io
import json
import re
import shutil
import tempfile
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any

import cv2
import numpy as np
from sqlalchemy.orm import Session as OrmSession

from app.api.errors import AppError
from app.core.config import Settings
from app.db.models import DepthResult, EditorSettings, MediaAsset, Project
from app.inference.registry import APPROVED_MODEL_BY_ID, DEFAULT_IMAGE_MODEL_ID, DEFAULT_VIDEO_MODEL_ID
from app.processing.image.luts import SUPPORTED_COLORMAPS
from app.processing.image.media_io import (
    EXT_BY_MIME,
    IMAGE_MIME_TYPES,
    VIDEO_MIME_TYPES,
    probe_image_and_create_thumbnail,
    sniff_mime_type,
)
from app.processing.video.ffprobe_io import (
    generate_video_poster_and_strip,
    probe_and_validate_video,
)
from app.projects.service import get_project_for_owner
from app.storage.manager import StorageManager

ARCHIVE_FORMAT_ID = "zepthify-project-archive"
SUPPORTED_ARCHIVE_SCHEMA_VERSIONS = {"1.0"}
CURRENT_ARCHIVE_SCHEMA_VERSION = "1.0"

ALLOWED_TOP_DIRS = {"media", "depth", "previews"}
MAX_ARCHIVE_COMPRESSED_BYTES = 600 * 1024 * 1024  # 600 MB upload ceiling
MAX_ARCHIVE_ENTRIES = 2500
MAX_MANIFEST_BYTES = 2 * 1024 * 1024  # 2 MB JSON ceiling
MAX_SINGLE_ENTRY_UNCOMPRESSED_BYTES = 550 * 1024 * 1024  # 550 MB per member
MAX_TOTAL_UNCOMPRESSED_BYTES = 1200 * 1024 * 1024  # 1.2 GB total decompressed ceiling
MAX_COMPRESSION_RATIO = 120.0
STREAM_CHUNK_BYTES = 64 * 1024


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", value.strip()).strip("-").lower()
    return cleaned[:64] or "zepthify-project"


def _validate_safe_archive_member(info: zipfile.ZipInfo) -> str:
    """Validate a ZipInfo path & attributes, returning normalized POSIX relative path."""
    raw_name = info.filename
    if not raw_name or "\x00" in raw_name or "\\" in raw_name or ":" in raw_name:
        raise AppError(
            status_code=422,
            code="UNSAFE_ARCHIVE_PATH",
            message=f"Archive contains unsafe entry path '{raw_name[:80]}'.",
        )
    if raw_name.startswith("/") or raw_name.startswith("~"):
        raise AppError(
            status_code=422,
            code="UNSAFE_ARCHIVE_PATH",
            message=f"Archive contains absolute path '{raw_name[:80]}'.",
        )
    if info.flag_bits & 0x1:
        raise AppError(
            status_code=422,
            code="UNSAFE_ARCHIVE_ENTRY",
            message="Encrypted archive entries are not supported.",
        )

    # Reject Unix symlinks and special device/socket/FIFO files
    unix_filetype = (info.external_attr >> 16) & 0o170000
    if unix_filetype in (0o120000, 0o020000, 0o060000, 0o010000, 0o140000):
        raise AppError(
            status_code=422,
            code="UNSAFE_ARCHIVE_ENTRY",
            message=f"Archive entry '{raw_name[:80]}' uses forbidden symlink or special file attributes.",
        )

    trimmed = raw_name.rstrip("/")
    if not trimmed:
        return ""

    posix_path = PurePosixPath(trimmed)
    parts = posix_path.parts
    if not parts:
        return ""
    for part in parts:
        if part in ("", ".", ".."):
            raise AppError(
                status_code=422,
                code="UNSAFE_ARCHIVE_PATH",
                message=f"Archive contains path traversal segment in '{raw_name[:80]}'.",
            )

    normalized = "/".join(parts)
    if normalized != "manifest.json" and parts[0] not in ALLOWED_TOP_DIRS:
        raise AppError(
            status_code=422,
            code="UNSAFE_ARCHIVE_PATH",
            message=f"Unexpected top-level archive entry '{parts[0]}'.",
        )
    return normalized


def _extract_archive_to_staging(zf: zipfile.ZipFile, staging_dir: Path) -> Path:
    """Safely stream-extract validated ZipFile entries into `staging_dir` enforcing hard size limits."""
    infos = zf.infolist()
    if len(infos) == 0:
        raise AppError(status_code=422, code="VALIDATION_ERROR", message="Project archive is empty.")
    if len(infos) > MAX_ARCHIVE_ENTRIES:
        raise AppError(
            status_code=422,
            code="ARCHIVE_TOO_LARGE",
            message=f"Project archive exceeds maximum entry count ({MAX_ARCHIVE_ENTRIES}).",
        )

    total_written = 0
    seen_files: set[str] = set()
    staging_root = staging_dir.resolve()

    for info in infos:
        rel_posix = _validate_safe_archive_member(info)
        if not rel_posix or info.is_dir() or info.filename.endswith("/"):
            continue
        if rel_posix in seen_files:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Duplicate archive entry '{rel_posix}'.",
            )
        seen_files.add(rel_posix)

        # Check declared uncompressed size upfront before streaming
        if info.file_size > MAX_SINGLE_ENTRY_UNCOMPRESSED_BYTES:
            raise AppError(
                status_code=413,
                code="ARCHIVE_TOO_LARGE",
                message=f"Archive entry '{rel_posix}' exceeds single-file uncompressed limit.",
            )
        if info.compress_size > 65536 and (info.file_size / max(1, info.compress_size)) > MAX_COMPRESSION_RATIO:
            raise AppError(
                status_code=413,
                code="ARCHIVE_TOO_LARGE",
                message=f"Archive entry '{rel_posix}' exceeds safe compression ratio.",
            )

        dest = (staging_root / rel_posix).resolve()
        try:
            dest.relative_to(staging_root)
        except ValueError as exc:
            raise AppError(
                status_code=422,
                code="UNSAFE_ARCHIVE_PATH",
                message="Archive entry escaped staging root.",
            ) from exc

        dest.parent.mkdir(parents=True, exist_ok=True)
        entry_written = 0
        entry_cap = MAX_MANIFEST_BYTES if rel_posix == "manifest.json" else MAX_SINGLE_ENTRY_UNCOMPRESSED_BYTES

        with zf.open(info, mode="r") as src_stream, dest.open("wb") as out_f:
            while True:
                chunk = src_stream.read(STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                chunk_len = len(chunk)
                entry_written += chunk_len
                total_written += chunk_len
                if entry_written > entry_cap:
                    raise AppError(
                        status_code=413,
                        code="ARCHIVE_TOO_LARGE",
                        message=f"Archive entry '{rel_posix}' exceeded maximum decompressed size during extraction.",
                    )
                if total_written > MAX_TOTAL_UNCOMPRESSED_BYTES:
                    raise AppError(
                        status_code=413,
                        code="ARCHIVE_TOO_LARGE",
                        message="Archive exceeded total decompressed size limit (1.2 GB).",
                    )
                if (
                    info.compress_size > 65536
                    and (entry_written / max(1, info.compress_size)) > MAX_COMPRESSION_RATIO
                ):
                    raise AppError(
                        status_code=413,
                        code="ARCHIVE_TOO_LARGE",
                        message=f"Archive entry '{rel_posix}' exceeded safe compression ratio during streaming.",
                    )
                out_f.write(chunk)

    manifest_file = staging_root / "manifest.json"
    if not manifest_file.is_file():
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Invalid Zepthify project archive: missing manifest.json.",
        )
    return manifest_file


def build_project_archive_file(
    db: OrmSession,
    *,
    project_id: str,
    owner_id: str,
    storage: StorageManager,
    include_depth_cache: bool = True,
    include_previews: bool = True,
) -> tuple[Path, str]:
    """Create a versioned `.zepth.zip` archive in `storage/temp/` and return `(archive_path, download_filename)`."""
    project = get_project_for_owner(
        db,
        project_id=project_id,
        owner_id=owner_id,
        with_details=True,
    )
    storage.ensure_directories()

    archive_tmp_path = storage.temp_dir / f"archive_{project.id}_{uuid.uuid4().hex[:10]}.zepth.zip"
    archive_tmp_path.parent.mkdir(parents=True, exist_ok=True)
    download_filename = f"{_slugify(project.name)}.zepth.zip"

    es = project.editor_settings
    presets_list: list[Any] = []
    if es and es.presets_json:
        try:
            parsed = json.loads(es.presets_json)
            if isinstance(parsed, list):
                presets_list = parsed
        except Exception:
            presets_list = []

    asset_id_to_index: dict[str, int] = {}
    media_manifest: list[dict[str, Any]] = []
    files_to_pack: list[tuple[Path, str]] = []

    for idx, asset in enumerate(project.media_assets):
        src_path = storage.safe_resolve(storage.uploads_dir, asset.storage_key)
        if not src_path.is_file():
            continue
        asset_id_to_index[asset.id] = len(media_manifest)
        ext = src_path.suffix or EXT_BY_MIME.get(asset.mime_type, ".bin")
        arc_media_path = f"media/asset_{idx}{ext}"
        files_to_pack.append((src_path, arc_media_path))

        arc_thumb_path: str | None = None
        arc_strip_path: str | None = None
        if include_previews:
            if asset.thumbnail_key:
                t_path = storage.safe_resolve(storage.thumbnails_dir, asset.thumbnail_key)
                if t_path.is_file():
                    arc_thumb_path = f"previews/asset_{idx}_thumb.jpg"
                    files_to_pack.append((t_path, arc_thumb_path))
            if asset.strip_key:
                s_path = storage.safe_resolve(storage.thumbnails_dir, asset.strip_key)
                if s_path.is_file():
                    arc_strip_path = f"previews/asset_{idx}_strip.jpg"
                    files_to_pack.append((s_path, arc_strip_path))

        media_manifest.append(
            {
                "archive_index": len(media_manifest),
                "original_filename": asset.original_filename,
                "mime_type": asset.mime_type,
                "media_type": asset.media_type,
                "width": asset.width,
                "height": asset.height,
                "duration_seconds": asset.duration_seconds,
                "fps": asset.fps,
                "frame_count": asset.frame_count,
                "video_codec": asset.video_codec,
                "audio_codec": asset.audio_codec,
                "has_audio": asset.has_audio,
                "is_vfr": asset.is_vfr,
                "archive_media_path": arc_media_path,
                "archive_thumbnail_path": arc_thumb_path,
                "archive_strip_path": arc_strip_path,
            }
        )

    depth_manifest: list[dict[str, Any]] = []
    active_depth_archive_idx: int | None = None
    active_depth_id = es.active_depth_result_id if es else None

    if include_depth_cache:
        for d_idx, d_row in enumerate(project.depth_results):
            if d_row.media_asset_id not in asset_id_to_index:
                continue
            files_map: dict[str, str | None] = {
                "raw_cache": None,
                "preview_16bit": None,
                "preview_8bit": None,
                "color_preview": None,
                "confidence": None,
                "preview_video": None,
                "preview_raw_video": None,
                "strip": None,
                "frames_dir_prefix": None,
            }
            prefix = f"depth/depth_{d_idx}"

            if d_row.raw_cache_key:
                rp = storage.safe_resolve(storage.depth_cache_dir, d_row.raw_cache_key)
                if rp.is_file():
                    raw_name = (
                        "prox.npy"
                        if d_row.raw_cache_key.endswith("_prox.npy")
                        else f"raw{rp.suffix or '.npy'}"
                    )
                    arc_rp = f"{prefix}/{raw_name}"
                    files_to_pack.append((rp, arc_rp))
                    files_map["raw_cache"] = arc_rp

            if d_row.preview_16bit_key:
                p16 = storage.safe_resolve(storage.depth_cache_dir, d_row.preview_16bit_key)
                if p16.is_file():
                    arc_p16 = f"{prefix}/norm16{p16.suffix or '.png'}"
                    files_to_pack.append((p16, arc_p16))
                    files_map["preview_16bit"] = arc_p16

            if d_row.confidence_key:
                aux_p = storage.safe_resolve(storage.depth_cache_dir, d_row.confidence_key)
                if aux_p.is_file():
                    arc_aux = f"{prefix}/aux.npz"
                    files_to_pack.append((aux_p, arc_aux))
                    files_map["confidence"] = arc_aux

            if d_row.preview_video_key:
                pv = storage.safe_resolve(storage.depth_cache_dir, d_row.preview_video_key)
                if pv.is_file():
                    arc_pv = f"{prefix}/preview_stab.mp4"
                    files_to_pack.append((pv, arc_pv))
                    files_map["preview_video"] = arc_pv

            if d_row.preview_raw_video_key:
                prv = storage.safe_resolve(storage.depth_cache_dir, d_row.preview_raw_video_key)
                if prv.is_file():
                    arc_prv = f"{prefix}/preview_raw.mp4"
                    files_to_pack.append((prv, arc_prv))
                    files_map["preview_raw_video"] = arc_prv

            if d_row.frames_dir_key:
                f_dir = storage.safe_resolve(storage.depth_cache_dir, d_row.frames_dir_key)
                if f_dir.is_dir():
                    frames_prefix = f"{prefix}/frames"
                    for child in sorted(f_dir.iterdir()):
                        if child.is_file():
                            files_to_pack.append((child, f"{frames_prefix}/{child.name}"))
                    files_map["frames_dir_prefix"] = frames_prefix

            if include_previews:
                if d_row.preview_8bit_key:
                    p8 = storage.safe_resolve(storage.depth_cache_dir, d_row.preview_8bit_key)
                    if p8.is_file():
                        arc_p8 = f"previews/depth_{d_idx}_gray8{p8.suffix or '.png'}"
                        files_to_pack.append((p8, arc_p8))
                        files_map["preview_8bit"] = arc_p8
                if d_row.color_preview_key:
                    pc = storage.safe_resolve(storage.depth_cache_dir, d_row.color_preview_key)
                    if pc.is_file():
                        arc_pc = f"previews/depth_{d_idx}_color{pc.suffix or '.png'}"
                        files_to_pack.append((pc, arc_pc))
                        files_map["color_preview"] = arc_pc
                if d_row.strip_key:
                    ps = storage.safe_resolve(storage.depth_cache_dir, d_row.strip_key)
                    if ps.is_file():
                        arc_ps = f"previews/depth_{d_idx}_strip.jpg"
                        files_to_pack.append((ps, arc_ps))
                        files_map["strip"] = arc_ps

            if not files_map["raw_cache"] and not files_map["preview_16bit"] and not files_map["frames_dir_prefix"]:
                continue

            cur_archive_idx = len(depth_manifest)
            if active_depth_id and d_row.id == active_depth_id:
                active_depth_archive_idx = cur_archive_idx

            depth_manifest.append(
                {
                    "archive_index": cur_archive_idx,
                    "media_archive_index": asset_id_to_index[d_row.media_asset_id],
                    "model_metadata": {
                        "model_id": d_row.model_id,
                        "process_res": d_row.process_res,
                        "normalization_mode": d_row.normalization_mode,
                        "device_type": d_row.device_type,
                        "min_depth": d_row.min_depth,
                        "max_depth": d_row.max_depth,
                        "inference_ms": d_row.inference_ms,
                        "vram_peak_mb": d_row.vram_peak_mb,
                        "stabilization_mode": d_row.stabilization_mode,
                    },
                    "width": d_row.width,
                    "height": d_row.height,
                    "frame_count": d_row.frame_count,
                    "fps": d_row.fps,
                    "duration_seconds": d_row.duration_seconds,
                    "files": files_map,
                }
            )

    if active_depth_archive_idx is None and depth_manifest:
        active_depth_archive_idx = len(depth_manifest) - 1

    manifest_payload: dict[str, Any] = {
        "format": ARCHIVE_FORMAT_ID,
        "schema_version": CURRENT_ARCHIVE_SCHEMA_VERSION,
        "exported_at": _utc_now().isoformat(),
        "include_depth_cache": include_depth_cache,
        "include_previews": include_previews,
        "depth_units": "relative_uncalibrated (never physical distance in meters)",
        "project": {
            "name": project.name,
            "description": project.description,
            "media_type": project.media_type,
            "status": "completed" if depth_manifest else "draft",
            "is_favourite": project.is_favourite,
        },
        "editor_settings": {
            "selected_model_id": (
                es.selected_model_id
                if es
                else (DEFAULT_VIDEO_MODEL_ID if project.media_type == "video" else DEFAULT_IMAGE_MODEL_ID)
            ),
            "process_res": es.process_res if es else 504,
            "colormap": es.colormap if es else "grayscale",
            "invert": es.invert if es else False,
            "near_clip": es.near_clip if es else 0.0,
            "far_clip": es.far_clip if es else 1.0,
            "gamma": es.gamma if es else 1.0,
            "contrast": es.contrast if es else 1.0,
            "brightness": es.brightness if es else 0.0,
            "edge_refinement": es.edge_refinement if es else 0.0,
            "gaussian_smoothing": es.gaussian_smoothing if es else 0.0,
            "percentile_norm": es.percentile_norm if es else True,
            "preferred_device": es.preferred_device if es else "cuda",
            "temporal_smoothing": es.temporal_smoothing if es else 0.25,
            "video_fps_mode": es.video_fps_mode if es else "original",
            "stabilization_mode": es.stabilization_mode if es else "stabilized",
            "trim_start": es.trim_start if es else 0.0,
            "trim_end": es.trim_end if es else 0.0,
            "active_depth_archive_index": active_depth_archive_idx,
            "presets": presets_list,
        },
        "media_assets": media_manifest,
        "depth_results": depth_manifest,
    }

    try:
        with zipfile.ZipFile(archive_tmp_path, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json", json.dumps(manifest_payload, indent=2))
            packed_arcnames: set[str] = {"manifest.json"}
            for disk_path, arcname in files_to_pack:
                if arcname in packed_arcnames or not disk_path.is_file():
                    continue
                packed_arcnames.add(arcname)
                # Store already-compressed PNG/MP4/JPG files with ZIP_STORED for fast archiving
                comp = (
                    zipfile.ZIP_STORED
                    if disk_path.suffix.lower() in {".png", ".jpg", ".jpeg", ".mp4", ".webm", ".npz"}
                    else zipfile.ZIP_DEFLATED
                )
                zf.write(disk_path, arcname=arcname, compress_type=comp)
    except Exception:
        archive_tmp_path.unlink(missing_ok=True)
        raise

    return archive_tmp_path, download_filename


def _resolve_staged_file(staging_root: Path, rel_path: Any) -> Path | None:
    if not isinstance(rel_path, str) or not rel_path.strip():
        return None
    if "\\" in rel_path or ":" in rel_path or rel_path.startswith("/"):
        raise AppError(status_code=422, code="UNSAFE_ARCHIVE_PATH", message="Invalid path in manifest.")
    p = (staging_root / rel_path).resolve()
    try:
        p.relative_to(staging_root)
    except ValueError as exc:
        raise AppError(
            status_code=422, code="UNSAFE_ARCHIVE_PATH", message="Manifest path escaped staging root."
        ) from exc
    return p if p.is_file() else None


def import_project_archive(
    db: OrmSession,
    *,
    owner_id: str,
    archive_bytes: bytes,
    settings: Settings,
    storage: StorageManager,
) -> Project:
    """Validate and import a `.zepth.zip` archive under a new project UUID owned by `owner_id`."""
    if not archive_bytes:
        raise AppError(status_code=422, code="VALIDATION_ERROR", message="Uploaded archive is empty.")
    if len(archive_bytes) > MAX_ARCHIVE_COMPRESSED_BYTES:
        raise AppError(
            status_code=413,
            code="ARCHIVE_TOO_LARGE",
            message="Project archive exceeds 600 MB upload limit.",
        )
    if not archive_bytes.startswith(b"PK\x03\x04") and not archive_bytes.startswith(b"PK\x05\x06"):
        raise AppError(
            status_code=415,
            code="UNSUPPORTED_MEDIA_TYPE",
            message="Uploaded file is not a valid ZIP / .zepth.zip project archive.",
        )

    storage.ensure_directories()
    new_project_id = str(uuid.uuid4())
    staging_dir = Path(
        tempfile.mkdtemp(prefix=f"zepth_import_{new_project_id[:8]}_", dir=str(storage.temp_dir))
    )

    try:
        try:
            with zipfile.ZipFile(io.BytesIO(archive_bytes), mode="r") as zf:
                manifest_file = _extract_archive_to_staging(zf, staging_dir)
        except AppError:
            raise
        except zipfile.BadZipFile as exc:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Corrupted ZIP archive: {exc}",
            ) from exc

        try:
            manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
        except Exception as exc:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message="Archive manifest.json is not valid UTF-8 JSON.",
            ) from exc

        if not isinstance(manifest, dict) or manifest.get("format") != ARCHIVE_FORMAT_ID:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message="Not a valid Zepthify project archive (manifest format mismatch).",
            )

        schema_version = str(manifest.get("schema_version", ""))
        if schema_version not in SUPPORTED_ARCHIVE_SCHEMA_VERSIONS:
            raise AppError(
                status_code=422,
                code="UNSUPPORTED_ARCHIVE_VERSION",
                message=f"Unsupported Zepthify archive schema_version '{schema_version}'. Supported: 1.0.",
            )

        proj_meta = manifest.get("project")
        if not isinstance(proj_meta, dict):
            raise AppError(status_code=422, code="VALIDATION_ERROR", message="Missing project metadata.")

        media_type = str(proj_meta.get("media_type", "image"))
        if media_type not in ("image", "video"):
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message=f"Invalid project media_type '{media_type}' in archive.",
            )

        raw_name = str(proj_meta.get("name", "")).strip() or "Imported Project"
        proj_name = raw_name[:160]
        proj_desc_raw = proj_meta.get("description")
        proj_desc = str(proj_desc_raw).strip()[:1000] if isinstance(proj_desc_raw, str) and proj_desc_raw.strip() else None

        now = _utc_now()
        project = Project(
            id=new_project_id,
            owner_id=owner_id,
            name=proj_name,
            description=proj_desc,
            media_type=media_type,
            status="draft",
            is_favourite=bool(proj_meta.get("is_favourite", False)),
            last_opened_at=now,
            created_at=now,
            updated_at=now,
        )
        db.add(project)
        db.flush()

        staging_root = staging_dir.resolve()
        media_entries = manifest.get("media_assets")
        if not isinstance(media_entries, list):
            media_entries = []

        archive_idx_to_asset: dict[int, MediaAsset] = {}
        for m_entry in media_entries:
            if not isinstance(m_entry, dict):
                continue
            staged_media = _resolve_staged_file(staging_root, m_entry.get("archive_media_path"))
            if staged_media is None:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message="Archive is missing a referenced source media file.",
                )
            head_bytes = staged_media.read_bytes()[:64]
            orig_fname = Path(str(m_entry.get("original_filename") or staged_media.name)).name[:255]
            detected_mime = sniff_mime_type(head_bytes, m_entry.get("mime_type"), orig_fname)
            if media_type == "image" and detected_mime not in IMAGE_MIME_TYPES:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message="Archived image asset failed media magic-byte validation.",
                )
            if media_type == "video" and detected_mime not in VIDEO_MIME_TYPES:
                raise AppError(
                    status_code=422,
                    code="VALIDATION_ERROR",
                    message="Archived video asset failed media magic-byte validation.",
                )
            assert detected_mime is not None

            new_asset_id = str(uuid.uuid4())
            ext = EXT_BY_MIME.get(detected_mime, staged_media.suffix or ".bin")
            storage_key = f"{new_project_id}/{new_asset_id}{ext}"
            thumb_key = f"{new_project_id}/{new_asset_id}.jpg"
            strip_key = f"{new_project_id}/{new_asset_id}_strip.jpg"

            dest_media = storage.safe_resolve(storage.uploads_dir, storage_key)
            dest_thumb = storage.safe_resolve(storage.thumbnails_dir, thumb_key)
            dest_strip = storage.safe_resolve(storage.thumbnails_dir, strip_key)
            dest_media.parent.mkdir(parents=True, exist_ok=True)
            dest_thumb.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(staged_media, dest_media)

            staged_thumb = _resolve_staged_file(staging_root, m_entry.get("archive_thumbnail_path"))
            staged_strip = _resolve_staged_file(staging_root, m_entry.get("archive_strip_path"))

            if media_type == "image":
                meta = probe_image_and_create_thumbnail(dest_media, dest_thumb)
                width, height = meta.width, meta.height
                dur_s, fps, f_cnt = None, None, None
                v_codec, a_codec, has_audio, is_vfr = None, None, False, False
                thumb_ok = meta.thumbnail_generated
                strip_ok = False
            else:
                vmeta = probe_and_validate_video(
                    dest_media,
                    max_duration_seconds=float(settings.max_video_duration_seconds),
                )
                width, height = vmeta.width, vmeta.height
                dur_s, fps, f_cnt = vmeta.duration_seconds, vmeta.fps, vmeta.frame_count
                v_codec, a_codec = vmeta.video_codec, vmeta.audio_codec
                has_audio, is_vfr = vmeta.has_audio, vmeta.is_vfr
                if staged_thumb is not None:
                    shutil.copy2(staged_thumb, dest_thumb)
                    thumb_ok = True
                    if staged_strip is not None:
                        shutil.copy2(staged_strip, dest_strip)
                        strip_ok = True
                    else:
                        strip_ok = False
                else:
                    thumb_ok, strip_ok = generate_video_poster_and_strip(
                        dest_media, dest_thumb, dest_strip, duration_seconds=dur_s
                    )

            asset_row = MediaAsset(
                id=new_asset_id,
                project_id=new_project_id,
                owner_id=owner_id,
                media_type=media_type,
                original_filename=orig_fname,
                storage_key=storage_key,
                thumbnail_key=thumb_key if thumb_ok else None,
                strip_key=strip_key if strip_ok else None,
                mime_type=detected_mime,
                file_size_bytes=dest_media.stat().st_size,
                width=width,
                height=height,
                duration_seconds=dur_s,
                fps=fps,
                frame_count=f_cnt,
                video_codec=v_codec,
                audio_codec=a_codec,
                has_audio=has_audio,
                is_vfr=is_vfr,
                created_at=now,
                updated_at=now,
            )
            db.add(asset_row)
            if thumb_ok and project.thumbnail_url is None:
                project.thumbnail_url = f"/api/v1/media/{new_asset_id}/thumbnail"
            arc_idx = int(m_entry.get("archive_index", len(archive_idx_to_asset)))
            archive_idx_to_asset[arc_idx] = asset_row

        db.flush()

        depth_entries = manifest.get("depth_results")
        if not isinstance(depth_entries, list):
            depth_entries = []

        archive_idx_to_depth_id: dict[int, str] = {}
        for d_entry in depth_entries:
            if not isinstance(d_entry, dict):
                continue
            m_arc_idx = int(d_entry.get("media_archive_index", 0))
            linked_asset = archive_idx_to_asset.get(m_arc_idx)
            if linked_asset is None:
                continue

            files_info = d_entry.get("files")
            if not isinstance(files_info, dict):
                continue

            new_depth_id = str(uuid.uuid4())
            proj_depth_dir = (storage.depth_cache_dir / new_project_id).resolve()
            proj_depth_dir.mkdir(parents=True, exist_ok=True)

            new_raw_key: str | None = None
            new_p16_key: str | None = None
            new_p8_key: str | None = None
            new_col_key: str | None = None
            new_aux_key: str | None = None
            new_pv_key: str | None = None
            new_prv_key: str | None = None
            new_strip_key: str | None = None
            new_frames_dir_key: str | None = None

            staged_raw = _resolve_staged_file(staging_root, files_info.get("raw_cache"))
            if staged_raw is not None:
                if staged_raw.suffix.lower() == ".npy":
                    # Validate .npy safely without pickle execution
                    arr = np.load(staged_raw, allow_pickle=False)
                    if arr.ndim != 2 or arr.shape[0] < 2 or arr.shape[1] < 2 or not np.any(np.isfinite(arr)):
                        raise AppError(
                            status_code=422,
                            code="VALIDATION_ERROR",
                            message="Archived NumPy depth prediction failed array validation.",
                        )
                    suffix_name = "_prox.npy" if staged_raw.name == "prox.npy" else "_raw.npy"
                    new_raw_key = f"{new_project_id}/{new_depth_id}{suffix_name}"
                else:
                    new_raw_key = f"{new_project_id}/{new_depth_id}_raw{staged_raw.suffix}"
                shutil.copy2(staged_raw, storage.depth_cache_dir / new_raw_key)

            staged_p16 = _resolve_staged_file(staging_root, files_info.get("preview_16bit"))
            if staged_p16 is not None:
                decoded16 = cv2.imread(str(staged_p16), cv2.IMREAD_UNCHANGED)
                if decoded16 is None:
                    raise AppError(
                        status_code=422,
                        code="VALIDATION_ERROR",
                        message="Archived 16-bit depth preview could not be decoded.",
                    )
                new_p16_key = f"{new_project_id}/{new_depth_id}_norm16{staged_p16.suffix or '.png'}"
                shutil.copy2(staged_p16, storage.depth_cache_dir / new_p16_key)

            staged_p8 = _resolve_staged_file(staging_root, files_info.get("preview_8bit"))
            if staged_p8 is not None:
                new_p8_key = f"{new_project_id}/{new_depth_id}_gray8{staged_p8.suffix or '.png'}"
                shutil.copy2(staged_p8, storage.depth_cache_dir / new_p8_key)
            elif new_p16_key is not None:
                # Synthesize 8-bit preview if previews were omitted when archiving
                u16_img = cv2.imread(str(storage.depth_cache_dir / new_p16_key), cv2.IMREAD_UNCHANGED)
                if u16_img is not None:
                    u8_img = np.clip(np.round(u16_img.astype(np.float32) / 257.0), 0, 255).astype(np.uint8)
                    new_p8_key = f"{new_project_id}/{new_depth_id}_gray8.png"
                    cv2.imwrite(str(storage.depth_cache_dir / new_p8_key), u8_img)

            staged_col = _resolve_staged_file(staging_root, files_info.get("color_preview"))
            if staged_col is not None:
                new_col_key = f"{new_project_id}/{new_depth_id}_color{staged_col.suffix or '.png'}"
                shutil.copy2(staged_col, storage.depth_cache_dir / new_col_key)

            staged_aux = _resolve_staged_file(staging_root, files_info.get("confidence"))
            if staged_aux is not None:
                with np.load(staged_aux, allow_pickle=False) as _:
                    pass
                new_aux_key = f"{new_project_id}/{new_depth_id}_aux.npz"
                shutil.copy2(staged_aux, storage.depth_cache_dir / new_aux_key)

            staged_pv = _resolve_staged_file(staging_root, files_info.get("preview_video"))
            if staged_pv is not None:
                new_pv_key = f"{new_project_id}/{new_depth_id}_preview_stab.mp4"
                shutil.copy2(staged_pv, storage.depth_cache_dir / new_pv_key)

            staged_prv = _resolve_staged_file(staging_root, files_info.get("preview_raw_video"))
            if staged_prv is not None:
                new_prv_key = f"{new_project_id}/{new_depth_id}_preview_raw.mp4"
                shutil.copy2(staged_prv, storage.depth_cache_dir / new_prv_key)

            staged_d_strip = _resolve_staged_file(staging_root, files_info.get("strip"))
            if staged_d_strip is not None:
                new_strip_key = f"{new_project_id}/{new_depth_id}_strip.jpg"
                shutil.copy2(staged_d_strip, storage.depth_cache_dir / new_strip_key)

            frames_prefix = files_info.get("frames_dir_prefix")
            if isinstance(frames_prefix, str) and frames_prefix.strip():
                staged_frames_dir = (staging_root / frames_prefix.strip("/")).resolve()
                try:
                    staged_frames_dir.relative_to(staging_root)
                except ValueError as exc:
                    raise AppError(status_code=422, code="UNSAFE_ARCHIVE_PATH", message="Unsafe frames path.") from exc
                if staged_frames_dir.is_dir() and (staged_frames_dir / "manifest.json").is_file():
                    new_frames_dir_key = f"{new_project_id}/{new_depth_id}_frames"
                    dest_frames_dir = storage.depth_cache_dir / new_frames_dir_key
                    dest_frames_dir.mkdir(parents=True, exist_ok=True)
                    for child in staged_frames_dir.iterdir():
                        if child.is_file():
                            if child.suffix.lower() == ".npy":
                                _ = np.load(child, allow_pickle=False)
                            shutil.copy2(child, dest_frames_dir / child.name)
                    if new_raw_key is None:
                        new_raw_key = f"{new_frames_dir_key}/manifest.json"

            effective_raw_key = new_raw_key or new_p16_key
            if not effective_raw_key:
                continue

            m_meta = d_entry.get("model_metadata")
            if not isinstance(m_meta, dict):
                m_meta = {}

            depth_row = DepthResult(
                id=new_depth_id,
                project_id=new_project_id,
                media_asset_id=linked_asset.id,
                owner_id=owner_id,
                model_id=str(m_meta.get("model_id") or "imported/archive-depth")[:128],
                process_res=int(m_meta.get("process_res") or 504),
                normalization_mode=str(m_meta.get("normalization_mode") or "percentile_1_99")[:40],
                raw_cache_key=effective_raw_key,
                preview_16bit_key=new_p16_key,
                preview_8bit_key=new_p8_key,
                color_preview_key=new_col_key,
                confidence_key=new_aux_key,
                device_type=(str(m_meta["device_type"])[:16] if m_meta.get("device_type") else None),
                width=(int(d_entry["width"]) if d_entry.get("width") else linked_asset.width),
                height=(int(d_entry["height"]) if d_entry.get("height") else linked_asset.height),
                min_depth=(float(m_meta["min_depth"]) if m_meta.get("min_depth") is not None else None),
                max_depth=(float(m_meta["max_depth"]) if m_meta.get("max_depth") is not None else None),
                inference_ms=(int(m_meta["inference_ms"]) if m_meta.get("inference_ms") is not None else None),
                vram_peak_mb=(int(m_meta["vram_peak_mb"]) if m_meta.get("vram_peak_mb") is not None else None),
                frame_count=(int(d_entry["frame_count"]) if d_entry.get("frame_count") else None),
                fps=(float(d_entry["fps"]) if d_entry.get("fps") else None),
                duration_seconds=(
                    float(d_entry["duration_seconds"]) if d_entry.get("duration_seconds") else None
                ),
                stabilization_mode=(
                    str(m_meta["stabilization_mode"])[:32] if m_meta.get("stabilization_mode") else None
                ),
                preview_video_key=new_pv_key,
                preview_raw_video_key=new_prv_key,
                frames_dir_key=new_frames_dir_key,
                strip_key=new_strip_key,
                created_at=now,
                updated_at=now,
            )
            db.add(depth_row)
            d_arc_idx = int(d_entry.get("archive_index", len(archive_idx_to_depth_id)))
            archive_idx_to_depth_id[d_arc_idx] = new_depth_id

        es_meta = manifest.get("editor_settings")
        if not isinstance(es_meta, dict):
            es_meta = {}

        default_model = DEFAULT_VIDEO_MODEL_ID if media_type == "video" else DEFAULT_IMAGE_MODEL_ID
        cand_model = str(es_meta.get("selected_model_id", default_model))
        if cand_model not in APPROVED_MODEL_BY_ID:
            cand_model = default_model

        cand_cmap = str(es_meta.get("colormap", "grayscale"))
        if cand_cmap not in SUPPORTED_COLORMAPS:
            cand_cmap = "grayscale"

        cand_res = int(es_meta.get("process_res", 504))
        if cand_res not in (378, 504, 644, 756, 896, 1008):
            cand_res = 504

        req_active_idx = es_meta.get("active_depth_archive_index")
        active_new_depth_id: str | None = None
        if isinstance(req_active_idx, int) and req_active_idx in archive_idx_to_depth_id:
            active_new_depth_id = archive_idx_to_depth_id[req_active_idx]
        elif archive_idx_to_depth_id:
            active_new_depth_id = list(archive_idx_to_depth_id.values())[-1]

        raw_presets = es_meta.get("presets")
        safe_presets = raw_presets if isinstance(raw_presets, list) else []

        settings_row = EditorSettings(
            id=str(uuid.uuid4()),
            project_id=new_project_id,
            owner_id=owner_id,
            selected_model_id=cand_model,
            process_res=cand_res,
            colormap=cand_cmap,
            invert=bool(es_meta.get("invert", False)),
            near_clip=max(0.0, min(0.98, float(es_meta.get("near_clip", 0.0)))),
            far_clip=max(0.02, min(1.0, float(es_meta.get("far_clip", 1.0)))),
            gamma=max(0.1, min(4.0, float(es_meta.get("gamma", 1.0)))),
            contrast=max(0.1, min(3.0, float(es_meta.get("contrast", 1.0)))),
            brightness=max(-1.0, min(1.0, float(es_meta.get("brightness", 0.0)))),
            edge_refinement=max(0.0, min(1.0, float(es_meta.get("edge_refinement", 0.0)))),
            gaussian_smoothing=max(0.0, min(10.0, float(es_meta.get("gaussian_smoothing", 0.0)))),
            percentile_norm=bool(es_meta.get("percentile_norm", True)),
            preferred_device=("cpu" if es_meta.get("preferred_device") == "cpu" else "cuda"),
            presets_json=json.dumps(safe_presets),
            temporal_smoothing=max(0.0, min(0.85, float(es_meta.get("temporal_smoothing", 0.25)))),
            video_fps_mode=(
                str(es_meta.get("video_fps_mode"))
                if es_meta.get("video_fps_mode") in ("original", "24", "15", "12")
                else "original"
            ),
            stabilization_mode=(
                "raw" if es_meta.get("stabilization_mode") == "raw" else "stabilized"
            ),
            trim_start=max(0.0, float(es_meta.get("trim_start", 0.0))),
            trim_end=max(0.0, float(es_meta.get("trim_end", 0.0))),
            active_depth_result_id=active_new_depth_id,
            created_at=now,
            updated_at=now,
        )
        db.add(settings_row)

        if archive_idx_to_depth_id:
            project.status = "completed"

        db.commit()
        db.refresh(project)
        return project

    except Exception:
        db.rollback()
        shutil.rmtree(storage.uploads_dir / new_project_id, ignore_errors=True)
        shutil.rmtree(storage.thumbnails_dir / new_project_id, ignore_errors=True)
        shutil.rmtree(storage.depth_cache_dir / new_project_id, ignore_errors=True)
        raise
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)
