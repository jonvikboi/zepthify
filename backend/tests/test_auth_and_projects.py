"""Comprehensive integration tests for Argon2 auth, HttpOnly sessions, CSRF/Origin, Project CRUD, and authorization."""

from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session as OrmSession
from sqlalchemy.orm import sessionmaker

from app.core.config import get_settings
from app.db.base import Base
from app.db.models import MediaAsset, User
from app.db.session import get_db
from app.main import create_app


def _make_sqlite_session_factory(db_path: Path) -> sessionmaker[OrmSession]:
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
    return sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


@pytest.fixture()
def isolated_env(tmp_path: Path) -> Generator[tuple[sessionmaker[OrmSession], Path], None, None]:
    db_path = tmp_path / "test_zepthify.db"
    factory = _make_sqlite_session_factory(db_path)
    yield factory, db_path


def _build_client(factory: sessionmaker[OrmSession]) -> TestClient:
    app = create_app()

    def _override_db() -> Generator[OrmSession, None, None]:
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_db
    return TestClient(app)


def test_registration_argon2_httponly_session_and_logout(
    isolated_env: tuple[sessionmaker[OrmSession], Path],
) -> None:
    factory, _ = isolated_env
    settings = get_settings()

    with _build_client(factory) as client:
        # 1. Register user
        res = client.post(
            "/api/v1/auth/register",
            json={
                "email": "Studio@Example.com",
                "display_name": "Elena Vance",
                "password": "StrongPassword123!",
            },
            headers={"Origin": "http://localhost:3000"},
        )
        assert res.status_code == 201
        body = res.json()
        assert body["user"]["email"] == "studio@example.com"
        assert body["user"]["display_name"] == "Elena Vance"
        csrf_token = body["csrf_token"]
        assert len(csrf_token) >= 32

        # Verify HttpOnly flag on session cookie
        set_cookie_headers = res.headers.get_list("set-cookie")
        session_cookie_hdr = next(
            h for h in set_cookie_headers if h.startswith(f"{settings.session_cookie_name}=")
        )
        assert "HttpOnly" in session_cookie_hdr
        assert "SameSite=lax" in session_cookie_hdr or "samesite=lax" in session_cookie_hdr.lower()

        # Verify password stored as Argon2 hash (never plaintext)
        with factory() as db:
            user = db.scalar(select(User).where(User.email == "studio@example.com"))
            assert user is not None
            assert user.password_hash.startswith("$argon2")
            assert "StrongPassword123!" not in user.password_hash

        # 2. Duplicate registration rejected
        dup = client.post(
            "/api/v1/auth/register",
            json={
                "email": "studio@example.com",
                "display_name": "Dup",
                "password": "StrongPassword123!",
            },
            headers={"Origin": "http://localhost:3000"},
        )
        assert dup.status_code == 409
        assert dup.json()["error"]["code"] == "EMAIL_ALREADY_EXISTS"

        # 3. /auth/me works with HttpOnly cookie
        me = client.get("/api/v1/auth/me")
        assert me.status_code == 200
        assert me.json()["user"]["email"] == "studio@example.com"

        # 4. State-changing request without CSRF fails
        bad_logout = client.post(
            "/api/v1/auth/logout",
            headers={"Origin": "http://localhost:3000"},
        )
        assert bad_logout.status_code == 403
        assert bad_logout.json()["error"]["code"] == "CSRF_INVALID"

        # 5. State-changing request from disallowed Origin fails
        evil_origin = client.post(
            "/api/v1/auth/logout",
            headers={"Origin": "https://evil.example", "X-CSRF-Token": csrf_token},
        )
        assert evil_origin.status_code == 403
        assert evil_origin.json()["error"]["code"] == "ORIGIN_NOT_ALLOWED"

        # 6. Proper logout revokes session server-side
        ok_logout = client.post(
            "/api/v1/auth/logout",
            headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf_token},
        )
        assert ok_logout.status_code == 200
        assert client.get("/api/v1/auth/me").status_code == 401

        # 7. Wrong password rejected, correct password logs back in
        bad_login = client.post(
            "/api/v1/auth/login",
            json={"email": "studio@example.com", "password": "WrongPassword!"},
            headers={"Origin": "http://localhost:3000"},
        )
        assert bad_login.status_code == 401

        good_login = client.post(
            "/api/v1/auth/login",
            json={"email": "studio@example.com", "password": "StrongPassword123!"},
            headers={"Origin": "http://localhost:3000"},
        )
        assert good_login.status_code == 200


def test_projects_crud_authorization_and_persistence_across_restart(
    isolated_env: tuple[sessionmaker[OrmSession], Path],
) -> None:
    factory, db_path = isolated_env
    settings = get_settings()

    with _build_client(factory) as client_a, _build_client(factory) as client_b:
        # Unauthenticated access blocked
        assert client_a.get("/api/v1/projects").status_code == 401

        # Register User A & User B
        reg_a = client_a.post(
            "/api/v1/auth/register",
            json={"email": "alice@zepthify.local", "display_name": "Alice", "password": "Password123!"},
            headers={"Origin": "http://localhost:3000"},
        )
        csrf_a = reg_a.json()["csrf_token"]
        user_a_id = reg_a.json()["user"]["id"]
        cookie_a = client_a.cookies.get(settings.session_cookie_name)
        assert cookie_a is not None

        reg_b = client_b.post(
            "/api/v1/auth/register",
            json={"email": "bob@zepthify.local", "display_name": "Bob", "password": "Password123!"},
            headers={"Origin": "http://localhost:3000"},
        )
        csrf_b = reg_b.json()["csrf_token"]

        hdrs_a = {"Origin": "http://localhost:3000", "X-CSRF-Token": csrf_a}
        hdrs_b = {"Origin": "http://localhost:3000", "X-CSRF-Token": csrf_b}

        # Create Image and Video projects for Alice
        p1 = client_a.post(
            "/api/v1/projects",
            json={"name": "Brutalist Hallway", "media_type": "image", "description": "Architecture study"},
            headers=hdrs_a,
        )
        assert p1.status_code == 201
        p1_id = p1.json()["id"]
        assert p1.json()["status"] == "draft"
        assert p1.json()["media_type"] == "image"

        p2 = client_a.post(
            "/api/v1/projects",
            json={"name": "Rain Street Sequence", "media_type": "video"},
            headers=hdrs_a,
        )
        assert p2.status_code == 201
        p2_id = p2.json()["id"]

        # Seed a private MediaAsset owned by Alice to test media authorization
        with factory() as db:
            asset = MediaAsset(
                project_id=p1_id,
                owner_id=user_a_id,
                media_type="image",
                original_filename="corridor.png",
                storage_key="alice/corridor.png",
                mime_type="image/png",
                file_size_bytes=12345,
            )
            db.add(asset)
            db.commit()
            db.refresh(asset)
            asset_id = asset.id

        # Rename & favourite p1
        renamed = client_a.patch(
            f"/api/v1/projects/{p1_id}",
            json={"name": "Brutalist Hallway v2", "is_favourite": True, "status": "completed"},
            headers=hdrs_a,
        )
        assert renamed.status_code == 200
        assert renamed.json()["name"] == "Brutalist Hallway v2"
        assert renamed.json()["is_favourite"] is True
        assert renamed.json()["status"] == "completed"

        # Search, filter & sort
        search_res = client_a.get("/api/v1/projects?search=hallway")
        assert search_res.status_code == 200
        assert search_res.json()["total"] == 1
        assert search_res.json()["items"][0]["id"] == p1_id

        video_res = client_a.get("/api/v1/projects?media_type=video")
        assert video_res.json()["total"] == 1
        assert video_res.json()["items"][0]["id"] == p2_id

        fav_res = client_a.get("/api/v1/projects?favourite_only=true")
        assert fav_res.json()["total"] == 1

        sorted_name = client_a.get("/api/v1/projects?sort_by=name&sort_order=asc")
        names = [item["name"] for item in sorted_name.json()["items"]]
        assert names == ["Brutalist Hallway v2", "Rain Street Sequence"]

        # Duplicate p1
        dup = client_a.post(f"/api/v1/projects/{p1_id}/duplicate", headers=hdrs_a)
        assert dup.status_code == 201
        assert dup.json()["name"] == "Brutalist Hallway v2 (Copy)"
        assert dup.json()["status"] == "draft"
        dup_id = dup.json()["id"]

        # Strict Cross-User Authorization checks: Bob cannot read/edit/duplicate/delete Alice's project or media
        assert client_b.get("/api/v1/projects").json()["total"] == 0
        assert client_b.get(f"/api/v1/projects/{p1_id}").status_code == 403
        assert client_b.patch(f"/api/v1/projects/{p1_id}", json={"name": "Hijack"}, headers=hdrs_b).status_code == 403
        assert client_b.post(f"/api/v1/projects/{p1_id}/duplicate", headers=hdrs_b).status_code == 403
        assert client_b.delete(f"/api/v1/projects/{p1_id}", headers=hdrs_b).status_code == 403
        assert client_b.get(f"/api/v1/projects/{p1_id}/media").status_code == 403
        assert client_b.get(f"/api/v1/media/{asset_id}").status_code == 403

        # Alice CAN read her own project detail & media asset
        assert client_a.get(f"/api/v1/projects/{p1_id}").status_code == 200
        assert client_a.get(f"/api/v1/media/{asset_id}").status_code == 200

        # Delete duplicated project
        assert client_a.delete(f"/api/v1/projects/{dup_id}", headers=hdrs_a).status_code == 204
        assert client_a.get(f"/api/v1/projects/{dup_id}").status_code == 404

    # Simulate backend restart with a brand-new SQLAlchemy engine & FastAPI app against the same SQLite DB
    restarted_factory = _make_sqlite_session_factory(db_path)
    with _build_client(restarted_factory) as restarted_client:
        restarted_client.cookies.set(settings.session_cookie_name, cookie_a)
        me_after_restart = restarted_client.get("/api/v1/auth/me")
        assert me_after_restart.status_code == 200
        assert me_after_restart.json()["user"]["email"] == "alice@zepthify.local"

        projects_after_restart = restarted_client.get("/api/v1/projects")
        assert projects_after_restart.status_code == 200
        assert projects_after_restart.json()["total"] == 2
