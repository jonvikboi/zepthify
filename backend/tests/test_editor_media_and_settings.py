"""Integration tests for Phase 4 media upload, streaming, depth import, and editor settings persistence."""

from __future__ import annotations

import io
from collections.abc import Generator
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session as OrmSession
from sqlalchemy.orm import sessionmaker

from app.core.config import Settings, get_settings
from app.db.base import Base
from app.db.session import get_db
from app.main import create_app


def _make_png_bytes(width: int = 128, height: int = 96, color: tuple[int, int, int] = (40, 180, 120)) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", (width, height), color)
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_gray_depth_bytes(width: int = 128, height: int = 96) -> bytes:
    buf = io.BytesIO()
    img = Image.new("L", (width, height), 140)
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_media_upload_replace_depth_import_settings_and_authz(tmp_path: Path) -> None:
    db_path = tmp_path / "phase4_test.db"
    storage_root = tmp_path / "storage"

    engine = create_engine(
        f"sqlite:///{db_path.as_posix()}",
        connect_args={"check_same_thread": False},
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _pragmas(dbapi_connection, _record):  # type: ignore[no-untyped-def]
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON;")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    test_settings = Settings(
        database_url=f"sqlite:///{db_path.as_posix()}",
        storage_root=storage_root,
        uploads_dir=storage_root / "uploads",
        thumbnails_dir=storage_root / "thumbnails",
        depth_cache_dir=storage_root / "cache" / "depth",
        exports_dir=storage_root / "exports",
        models_cache_dir=storage_root / "models",
        temp_dir=storage_root / "temp",
    )

    def _build_client() -> TestClient:
        app = create_app()

        def _override_db() -> Generator[OrmSession, None, None]:
            db = factory()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = _override_db
        app.dependency_overrides[get_settings] = lambda: test_settings
        return TestClient(app)

    with _build_client() as client_a, _build_client() as client_b:
        reg_a = client_a.post(
            "/api/v1/auth/register",
            json={"email": "editor_a@zepthify.local", "display_name": "Editor A", "password": "Password123!"},
            headers={"Origin": "http://localhost:3000"},
        )
        assert reg_a.status_code == 201
        hdrs_a = {"Origin": "http://localhost:3000", "X-CSRF-Token": reg_a.json()["csrf_token"]}

        reg_b = client_b.post(
            "/api/v1/auth/register",
            json={"email": "editor_b@zepthify.local", "display_name": "Editor B", "password": "Password123!"},
            headers={"Origin": "http://localhost:3000"},
        )
        assert reg_b.status_code == 201
        hdrs_b = {"Origin": "http://localhost:3000", "X-CSRF-Token": reg_b.json()["csrf_token"]}

        # Create image project
        proj = client_a.post(
            "/api/v1/projects",
            json={"name": "Studio Grade Test", "media_type": "image"},
            headers=hdrs_a,
        )
        assert proj.status_code == 201
        project_id = proj.json()["id"]

        # Reject invalid magic bytes
        bad_upload = client_a.post(
            f"/api/v1/projects/{project_id}/media",
            files={"file": ("fake.png", b"not-a-real-image", "image/png")},
            headers=hdrs_a,
        )
        assert bad_upload.status_code == 415

        # Upload real PNG image
        up1 = client_a.post(
            f"/api/v1/projects/{project_id}/media",
            files={"file": ("plate1.png", _make_png_bytes(160, 120), "image/png")},
            headers=hdrs_a,
        )
        assert up1.status_code == 201
        asset1 = up1.json()
        assert asset1["width"] == 160
        assert asset1["height"] == 120
        asset1_id = asset1["id"]

        # Owner can stream source & thumbnail; other user gets 403
        assert client_a.get(f"/api/v1/media/{asset1_id}/source").status_code == 200
        assert client_a.get(f"/api/v1/media/{asset1_id}/thumbnail").status_code == 200
        assert client_b.get(f"/api/v1/media/{asset1_id}/source").status_code == 403
        assert client_b.get(f"/api/v1/media/{asset1_id}/thumbnail").status_code == 403

        # Replace source image
        up2 = client_a.post(
            f"/api/v1/projects/{project_id}/media?replace=true",
            files={"file": ("plate2.png", _make_png_bytes(200, 100), "image/png")},
            headers=hdrs_a,
        )
        assert up2.status_code == 201
        assert up2.json()["width"] == 200

        # Import external grayscale depth map
        dep = client_a.post(
            f"/api/v1/projects/{project_id}/depth-results/import",
            files={"file": ("depth_imported.png", _make_gray_depth_bytes(200, 100), "image/png")},
            headers=hdrs_a,
        )
        assert dep.status_code == 201
        depth_id = dep.json()["id"]
        assert dep.json()["model_id"] == "imported/user-depth-map"

        assert client_a.get(f"/api/v1/depth-results/{depth_id}/preview").status_code == 200
        assert client_b.get(f"/api/v1/depth-results/{depth_id}/preview").status_code == 403

        # Persist non-destructive editor settings & saved presets
        put_res = client_a.put(
            f"/api/v1/projects/{project_id}/settings",
            json={
                "selected_model_id": "depth-anything/DA3-BASE",
                "process_res": 756,
                "preferred_device": "cuda",
                "colormap": "coolwarm",
                "invert": True,
                "near_clip": 0.12,
                "far_clip": 0.88,
                "gamma": 1.35,
                "contrast": 1.2,
                "brightness": 0.05,
                "percentile_norm": False,
                "gaussian_smoothing": 1.5,
                "edge_refinement": 0.4,
                "presets": [
                    {
                        "id": "preset_1",
                        "name": "Cinema Warm",
                        "colormap": "coolwarm",
                        "invert": True,
                        "near_clip": 0.12,
                        "far_clip": 0.88,
                        "gamma": 1.35,
                        "contrast": 1.2,
                        "brightness": 0.05,
                        "percentile_norm": False,
                        "gaussian_smoothing": 1.5,
                        "edge_refinement": 0.4,
                    }
                ],
            },
            headers=hdrs_a,
        )
        assert put_res.status_code == 200
        saved = put_res.json()
        assert saved["colormap"] == "coolwarm"
        assert saved["gaussian_smoothing"] == 1.5
        assert saved["percentile_norm"] is False
        assert len(saved["presets"]) == 1
        assert saved["presets"][0]["name"] == "Cinema Warm"

        # User B cannot overwrite User A's settings
        assert (
            client_b.put(
                f"/api/v1/projects/{project_id}/settings",
                json={"colormap": "turbo"},
                headers=hdrs_b,
            ).status_code
            == 403
        )

        # Verify GET project detail returns everything persisted
        detail = client_a.get(f"/api/v1/projects/{project_id}")
        assert detail.status_code == 200
        djson = detail.json()
        assert len(djson["media_assets"]) == 1
        assert len(djson["depth_results"]) == 1
        assert djson["editor_settings"]["colormap"] == "coolwarm"
        assert djson["editor_settings"]["presets"][0]["name"] == "Cinema Warm"
