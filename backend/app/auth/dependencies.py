"""FastAPI dependencies enforcing HttpOnly session auth, Origin validation, and CSRF protection."""

from __future__ import annotations

from urllib.parse import urlparse

from fastapi import Depends, Request
from sqlalchemy.orm import Session as OrmSession

from app.api.errors import AppError
from app.auth.security import verify_csrf_token
from app.auth.service import resolve_active_session
from app.core.config import Settings, get_settings
from app.db.models import Session as DbSession
from app.db.models import User
from app.db.session import get_db

STATE_CHANGING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


def _extract_origin(request: Request) -> str | None:
    origin = request.headers.get("origin")
    if origin:
        return origin.rstrip("/")
    referer = request.headers.get("referer")
    if referer:
        parsed = urlparse(referer)
        if parsed.scheme and parsed.netloc:
            return f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
    return None


def verify_origin(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    """Validate Origin/Referer against explicit allowed origins on state-changing requests."""
    if request.method.upper() not in STATE_CHANGING_METHODS:
        return

    origin = _extract_origin(request)
    if origin is None:
        return

    allowed = {allowed_origin.rstrip("/") for allowed_origin in settings.cors_origins}
    if origin not in allowed:
        raise AppError(
            status_code=403,
            code="ORIGIN_NOT_ALLOWED",
            message="Cross-origin state-changing request rejected.",
        )


def get_current_session(
    request: Request,
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DbSession:
    """Resolve authenticated server session from HttpOnly cookie and enforce Origin + CSRF."""
    verify_origin(request, settings)

    raw_token = request.cookies.get(settings.session_cookie_name)
    db_session = resolve_active_session(db, raw_token)
    if db_session is None:
        raise AppError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Authentication required. Please sign in.",
        )

    if request.method.upper() in STATE_CHANGING_METHODS:
        provided_csrf = request.headers.get("x-csrf-token")
        if not verify_csrf_token(db_session.csrf_token, provided_csrf):
            raise AppError(
                status_code=403,
                code="CSRF_INVALID",
                message="Invalid or missing CSRF token.",
                hint="Include the X-CSRF-Token header matching your active session.",
            )

    return db_session


def get_current_user(
    db_session: DbSession = Depends(get_current_session),
) -> User:
    """Return the authenticated User attached to the verified server session."""
    return db_session.user
