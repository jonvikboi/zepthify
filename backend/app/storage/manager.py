"""Domain 3 — Safe local storage path management & initialization."""

from __future__ import annotations

from pathlib import Path

from app.core.config import Settings, get_settings


class StorageManager:
    """Manages structured local directories and guards against path traversal."""

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self.root: Path = self._settings.resolve_path(self._settings.storage_root)
        self.db_dir: Path = self.root / "db"
        self.uploads_dir: Path = self._settings.resolve_path(self._settings.uploads_dir)
        self.thumbnails_dir: Path = self._settings.resolve_path(self._settings.thumbnails_dir)
        self.depth_cache_dir: Path = self._settings.resolve_path(self._settings.depth_cache_dir)
        self.exports_dir: Path = self._settings.resolve_path(self._settings.exports_dir)
        self.models_cache_dir: Path = self._settings.resolve_path(self._settings.models_cache_dir)
        self.temp_dir: Path = self._settings.resolve_path(self._settings.temp_dir)

    def ensure_directories(self) -> None:
        """Create required storage directories if absent."""
        for directory in (
            self.root,
            self.db_dir,
            self.uploads_dir,
            self.thumbnails_dir,
            self.depth_cache_dir,
            self.exports_dir,
            self.models_cache_dir,
            self.temp_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)

    def safe_resolve(self, base_dir: Path, relative_name: str) -> Path:
        """Resolve a child path safely within base_dir, rejecting path traversal."""
        resolved_base = base_dir.resolve()
        candidate = (resolved_base / relative_name).resolve()
        if not candidate.is_relative_to(resolved_base):
            raise ValueError(f"Unsafe storage path rejected: {relative_name}")
        return candidate
