"""Shared pytest fixtures: isolate the background GPU worker from the real dev database."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings, get_settings
from app.db.base import Base
from app.jobs.manager import JobManager, set_job_manager_for_testing
from tests.fakes import FakeModelManager


@pytest.fixture(autouse=True)
def isolated_job_manager(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> Iterator[JobManager]:
    """Install a JobManager bound to a throwaway SQLite DB + fake model for every test.

    Also forces local HTTP-compatible cookie settings during pytest regardless of any
    production `SESSION_COOKIE_SECURE=true` / `SameSite=none` overrides in `.env`.
    """
    monkeypatch.setenv("SESSION_COOKIE_SECURE", "false")
    monkeypatch.setenv("SESSION_COOKIE_SAMESITE", "lax")
    get_settings.cache_clear()

    db_path = tmp_path / "isolated_worker.db"
    engine = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": False},
        future=True,
    )
    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    storage_root = tmp_path / "isolated_storage"
    settings = Settings(
        database_url=f"sqlite:///{db_path.as_posix()}",
        storage_root=storage_root,
        uploads_dir=storage_root / "uploads",
        thumbnails_dir=storage_root / "thumbnails",
        depth_cache_dir=storage_root / "cache" / "depth",
        exports_dir=storage_root / "exports",
        models_cache_dir=storage_root / "models",
        temp_dir=storage_root / "temp",
    )
    manager = JobManager(
        session_factory=factory,
        settings=settings,
        model_manager=FakeModelManager(storage_root / "models"),
    )
    set_job_manager_for_testing(manager)
    yield manager
    set_job_manager_for_testing(None)
    get_settings.cache_clear()
    engine.dispose()
