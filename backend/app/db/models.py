"""SQLAlchemy 2.0 ORM models for Zepthify (SQLite WAL persistence)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


def _uuid_str() -> str:
    return str(uuid.uuid4())


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    """Registered local Zepthify studio account."""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False
    )

    sessions: Mapped[list[Session]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    projects: Mapped[list[Project]] = relationship(
        back_populates="owner", cascade="all, delete-orphan"
    )
    preferences: Mapped[UserPreferences | None] = relationship(
        back_populates="user", cascade="all, delete-orphan", uselist=False
    )


class UserPreferences(Base):
    """Per-user default inference, grading, export, and preset preferences."""

    __tablename__ = "user_preferences"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        index=True,
        nullable=False,
    )
    default_image_model_id: Mapped[str] = mapped_column(
        String(128), default="depth-anything/DA3-BASE", nullable=False
    )
    default_video_model_id: Mapped[str] = mapped_column(
        String(128), default="depth-anything/DA3-SMALL", nullable=False
    )
    default_process_res: Mapped[int] = mapped_column(Integer, default=504, nullable=False)
    preferred_device: Mapped[str] = mapped_column(String(16), default="cuda", nullable=False)
    default_colormap: Mapped[str] = mapped_column(String(32), default="grayscale", nullable=False)
    default_image_export_format: Mapped[str] = mapped_column(
        String(32), default="png_16bit", nullable=False
    )
    default_video_export_format: Mapped[str] = mapped_column(
        String(32), default="mp4_h264", nullable=False
    )
    default_jpeg_quality: Mapped[int] = mapped_column(Integer, default=92, nullable=False)
    default_video_quality: Mapped[str] = mapped_column(
        String(24), default="balanced", nullable=False
    )
    default_include_metadata: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    default_preserve_audio: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    saved_presets_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False
    )

    user: Mapped[User] = relationship(back_populates="preferences")


class Session(Base):
    """Persistent server-managed authentication session (stores SHA-256 token hash only)."""

    __tablename__ = "sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    csrf_token: Mapped[str] = mapped_column(String(64), nullable=False)
    user_agent: Mapped[str | None] = mapped_column(String(512), nullable=True)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )

    user: Mapped[User] = relationship(back_populates="sessions")


class Project(Base):
    """Top-level image or video depth estimation workspace owned by a user."""

    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    owner_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    name: Mapped[str] = mapped_column(String(160), index=True, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    media_type: Mapped[str] = mapped_column(
        String(16), index=True, nullable=False, default="image"
    )  # "image" | "video"
    status: Mapped[str] = mapped_column(
        String(24), index=True, nullable=False, default="draft"
    )  # "draft" | "processing" | "completed" | "failed"
    is_favourite: Mapped[bool] = mapped_column(Boolean, index=True, default=False, nullable=False)
    thumbnail_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    last_opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, index=True, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, index=True, nullable=False
    )

    owner: Mapped[User] = relationship(back_populates="projects")
    media_assets: Mapped[list[MediaAsset]] = relationship(
        back_populates="project", cascade="all, delete-orphan"
    )
    depth_results: Mapped[list[DepthResult]] = relationship(
        back_populates="project", cascade="all, delete-orphan"
    )
    editor_settings: Mapped[EditorSettings | None] = relationship(
        back_populates="project", cascade="all, delete-orphan", uselist=False
    )
    processing_jobs: Mapped[list[ProcessingJob]] = relationship(
        back_populates="project", cascade="all, delete-orphan"
    )
    export_records: Mapped[list[ExportRecord]] = relationship(
        back_populates="project", cascade="all, delete-orphan"
    )


class MediaAsset(Base):
    """Uploaded local source image or video linked to a project."""

    __tablename__ = "media_assets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False
    )
    owner_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    media_type: Mapped[str] = mapped_column(String(16), nullable=False)  # "image" | "video"
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(512), unique=True, nullable=False)
    thumbnail_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    mime_type: Mapped[str] = mapped_column(String(128), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    fps: Mapped[float | None] = mapped_column(Float, nullable=True)
    frame_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    video_codec: Mapped[str | None] = mapped_column(String(64), nullable=True)
    audio_codec: Mapped[str | None] = mapped_column(String(64), nullable=True)
    has_audio: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_vfr: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    strip_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False
    )

    project: Mapped[Project] = relationship(back_populates="media_assets")
    depth_results: Mapped[list[DepthResult]] = relationship(
        back_populates="media_asset", cascade="all, delete-orphan"
    )


class DepthResult(Base):
    """Canonical cached Depth Anything 3 inference output for a MediaAsset."""

    __tablename__ = "depth_results"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False
    )
    media_asset_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("media_assets.id", ondelete="CASCADE"), index=True, nullable=False
    )
    owner_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    model_id: Mapped[str] = mapped_column(String(128), nullable=False)
    process_res: Mapped[int] = mapped_column(Integer, default=504, nullable=False)
    normalization_mode: Mapped[str] = mapped_column(
        String(40), default="percentile_1_99", nullable=False
    )
    raw_cache_key: Mapped[str] = mapped_column(String(512), nullable=False)
    preview_16bit_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    preview_8bit_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    color_preview_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    confidence_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    cache_signature: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    device_type: Mapped[str | None] = mapped_column(String(16), nullable=True)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    min_depth: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_depth: Mapped[float | None] = mapped_column(Float, nullable=True)
    inference_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    vram_peak_mb: Mapped[int | None] = mapped_column(Integer, nullable=True)
    frame_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fps: Mapped[float | None] = mapped_column(Float, nullable=True)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    stabilization_mode: Mapped[str | None] = mapped_column(String(32), nullable=True)
    preview_video_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    preview_raw_video_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    frames_dir_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    strip_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False
    )

    project: Mapped[Project] = relationship(back_populates="depth_results")
    media_asset: Mapped[MediaAsset] = relationship(back_populates="depth_results")


class EditorSettings(Base):
    """Non-destructive visual grading and inference preferences per project."""

    __tablename__ = "editor_settings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    project_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("projects.id", ondelete="CASCADE"),
        unique=True,
        index=True,
        nullable=False,
    )
    owner_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    selected_model_id: Mapped[str] = mapped_column(
        String(128), default="depth-anything/DA3-BASE", nullable=False
    )
    process_res: Mapped[int] = mapped_column(Integer, default=504, nullable=False)
    colormap: Mapped[str] = mapped_column(String(32), default="grayscale", nullable=False)
    invert: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    near_clip: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    far_clip: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    gamma: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    contrast: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    brightness: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    edge_refinement: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    gaussian_smoothing: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    percentile_norm: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    preferred_device: Mapped[str] = mapped_column(String(16), default="cuda", nullable=False)
    presets_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    temporal_smoothing: Mapped[float] = mapped_column(Float, default=0.25, nullable=False)
    video_fps_mode: Mapped[str] = mapped_column(String(24), default="original", nullable=False)
    stabilization_mode: Mapped[str] = mapped_column(
        String(24), default="stabilized", nullable=False
    )
    trim_start: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    trim_end: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    active_depth_result_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False
    )

    project: Mapped[Project] = relationship(back_populates="editor_settings")


class ProcessingJob(Base):
    """Persistent background inference or export job record."""

    __tablename__ = "processing_jobs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False
    )
    media_asset_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("media_assets.id", ondelete="SET NULL"), nullable=True
    )
    owner_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    job_type: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), index=True, default="queued", nullable=False
    )  # "queued" | "running" | "completed" | "failed" | "cancelled"
    stage: Mapped[str] = mapped_column(String(64), default="queued", nullable=False)
    progress_pct: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    processed_frames: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_frames: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    params_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    result_depth_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    result_export_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    suggestion_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False
    )

    project: Mapped[Project] = relationship(back_populates="processing_jobs")


class ExportRecord(Base):
    """Rendered depth image, video, or archive export deliverable."""

    __tablename__ = "export_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False
    )
    depth_result_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("depth_results.id", ondelete="SET NULL"), nullable=True
    )
    job_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("processing_jobs.id", ondelete="SET NULL"), nullable=True
    )
    owner_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    export_format: Mapped[str] = mapped_column(String(32), nullable=False)
    layout: Mapped[str] = mapped_column(String(32), default="depth_only", nullable=False)
    mime_type: Mapped[str] = mapped_column(
        String(128), default="application/octet-stream", nullable=False
    )
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    frame_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    thumbnail_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    metadata_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    metadata_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utc_now, onupdate=_utc_now, nullable=False
    )

    project: Mapped[Project] = relationship(back_populates="export_records")
