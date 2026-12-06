"""Core configuration loaded from environment variables and backend/.env."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_STORAGE_ROOT = (BACKEND_ROOT.parent / "storage").resolve()


class Settings(BaseSettings):
    """Typed application settings for Zepthify backend."""

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ROOT / ".env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Application
    app_name: str = "Zepthify API"
    app_env: str = "development"
    app_version: str = "0.4.0"
    debug: bool = True
    api_v1_prefix: str = "/api/v1"

    # Server & CORS
    host: str = "127.0.0.1"
    port: int = 8000
    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"]
    )

    # Security & Server-Managed Sessions
    secret_key: str = "change-me-in-local-env-zepthify-dev-secret-key-min-32-chars"
    session_cookie_name: str = "zepthify_session"
    csrf_cookie_name: str = "zepthify_csrf"
    session_ttl_hours: int = 168  # 7 days
    session_cookie_secure: bool = False  # Set true in HTTPS production deployments
    session_cookie_samesite: str = "lax"  # "lax" for same-site local/prod, "none" only with HTTPS cross-site
    session_cookie_domain: str | None = None

    # Database
    database_url: str = f"sqlite:///{(DEFAULT_STORAGE_ROOT / 'db' / 'zepthify.db').as_posix()}"

    # Storage paths
    storage_root: Path = DEFAULT_STORAGE_ROOT
    uploads_dir: Path = DEFAULT_STORAGE_ROOT / "uploads"
    thumbnails_dir: Path = DEFAULT_STORAGE_ROOT / "thumbnails"
    depth_cache_dir: Path = DEFAULT_STORAGE_ROOT / "cache" / "depth"
    exports_dir: Path = DEFAULT_STORAGE_ROOT / "exports"
    models_cache_dir: Path = DEFAULT_STORAGE_ROOT / "models"
    temp_dir: Path = DEFAULT_STORAGE_ROOT / "temp"

    # AI Inference (RTX 4050 6 GB VRAM budget)
    device: str = "cuda"
    allow_cpu_fallback: bool = True
    default_da3_model: str = "depth-anything/DA3-BASE"
    allowed_da3_models: list[str] = Field(
        default_factory=lambda: [
            "depth-anything/DA3-SMALL",
            "depth-anything/DA3-BASE",
            "depth-anything/DA3MONO-LARGE",
        ]
    )
    single_resident_model: bool = True
    default_process_resolution: int = 504
    max_process_resolution_6gb: int = 1008
    supported_process_resolutions: list[int] = Field(
        default_factory=lambda: [378, 504, 644, 756, 896, 1008]
    )
    video_chunk_size_small: int = 8
    video_chunk_size_base: int = 6
    video_chunk_size_mono_large: int = 2
    video_chunk_overlap: int = 2

    # Media & FFmpeg / FFprobe
    ffmpeg_binary: str = ""
    ffprobe_binary: str = ""
    max_image_upload_mb: int = 50
    max_video_upload_mb: int = 500
    max_video_duration_seconds: int = 60

    def resolve_path(self, path_value: Path) -> Path:
        """Resolve relative storage paths against BACKEND_ROOT."""
        if path_value.is_absolute():
            return path_value.resolve()
        return (BACKEND_ROOT / path_value).resolve()

    @property
    def resolved_database_url(self) -> str:
        """Resolve relative SQLite file URLs against BACKEND_ROOT regardless of process CWD."""
        prefix = "sqlite:///"
        if not self.database_url.startswith(prefix):
            return self.database_url
        raw_path = self.database_url[len(prefix) :]
        if raw_path == ":memory:" or not raw_path:
            return self.database_url
        candidate = Path(raw_path)
        if not candidate.is_absolute():
            candidate = (BACKEND_ROOT / candidate).resolve()
        candidate.parent.mkdir(parents=True, exist_ok=True)
        return f"{prefix}{candidate.as_posix()}"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached singleton settings instance."""
    return Settings()
