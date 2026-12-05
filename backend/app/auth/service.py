"""Domain 2 — Account registration, login, and server-managed session lifecycle."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import Response
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.api.errors import AppError
from app.auth.security import (
    generate_csrf_token,
    generate_session_token,
    hash_password,
    hash_session_token,
    verify_dummy_password,
    verify_password,
)
from app.core.config import Settings
from app.db.models import Session as DbSession
from app.db.models import User


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def normalize_email(email: str) -> str:
    return email.strip().lower()


def create_server_session(
    db: OrmSession,
    *,
    user: User,
    settings: Settings,
    user_agent: str | None = None,
    ip_address: str | None = None,
) -> tuple[str, DbSession]:
    """Create and persist a new server-managed session returning (raw_token, DbSession)."""
    raw_token = generate_session_token()
    now = _utc_now()
    db_session = DbSession(
        user_id=user.id,
        token_hash=hash_session_token(raw_token),
        csrf_token=generate_csrf_token(),
        user_agent=(user_agent[:512] if user_agent else None),
        ip_address=(ip_address[:64] if ip_address else None),
        expires_at=now + timedelta(hours=settings.session_ttl_hours),
        last_seen_at=now,
        created_at=now,
    )
    db.add(db_session)
    db.commit()
    db.refresh(db_session)
    return raw_token, db_session


def register_user(
    db: OrmSession,
    *,
    email: str,
    display_name: str,
    password: str,
    settings: Settings,
    user_agent: str | None = None,
    ip_address: str | None = None,
) -> tuple[User, str, DbSession]:
    """Register a new local user with Argon2id hashing and open a session."""
    normalized = normalize_email(email)
    existing = db.scalar(select(User).where(User.email == normalized))
    if existing is not None:
        raise AppError(
            status_code=409,
            code="EMAIL_ALREADY_EXISTS",
            message="An account with this email address already exists.",
        )

    user = User(
        email=normalized,
        display_name=display_name.strip(),
        password_hash=hash_password(password),
        is_active=True,
    )
    db.add(user)
    db.flush()

    raw_token, db_session = create_server_session(
        db,
        user=user,
        settings=settings,
        user_agent=user_agent,
        ip_address=ip_address,
    )
    db.refresh(user)
    return user, raw_token, db_session


def authenticate_user(
    db: OrmSession,
    *,
    email: str,
    password: str,
    settings: Settings,
    user_agent: str | None = None,
    ip_address: str | None = None,
) -> tuple[User, str, DbSession]:
    """Authenticate an existing account using constant-time Argon2 verification."""
    normalized = normalize_email(email)
    user = db.scalar(select(User).where(User.email == normalized))

    if user is None:
        verify_dummy_password(password)
        raise AppError(
            status_code=401,
            code="INVALID_CREDENTIALS",
            message="Invalid email or password.",
        )

    if not verify_password(password, user.password_hash):
        raise AppError(
            status_code=401,
            code="INVALID_CREDENTIALS",
            message="Invalid email or password.",
        )

    if not user.is_active:
        raise AppError(
            status_code=403,
            code="ACCOUNT_DISABLED",
            message="This account is currently inactive.",
        )

    raw_token, db_session = create_server_session(
        db,
        user=user,
        settings=settings,
        user_agent=user_agent,
        ip_address=ip_address,
    )
    return user, raw_token, db_session


def resolve_active_session(db: OrmSession, raw_token: str | None) -> DbSession | None:
    """Look up a non-revoked, unexpired server session by hashed cookie token."""
    if not raw_token:
        return None

    token_hash = hash_session_token(raw_token)
    stmt = select(DbSession).where(DbSession.token_hash == token_hash)
    db_session = db.scalar(stmt)
    if db_session is None:
        return None

    now = _utc_now()
    if db_session.revoked_at is not None or _as_utc(db_session.expires_at) <= now:
        return None

    if db_session.user is None or not db_session.user.is_active:
        return None

    db_session.last_seen_at = now
    db.commit()
    return db_session


def revoke_session(db: OrmSession, db_session: DbSession) -> None:
    """Revoke a server-managed session immediately."""
    db_session.revoked_at = _utc_now()
    db.commit()


def set_session_cookies(
    response: Response,
    *,
    raw_token: str,
    csrf_token: str,
    settings: Settings,
) -> None:
    """Attach HttpOnly session cookie and companion CSRF token cookie."""
    max_age = settings.session_ttl_hours * 3600
    samesite = settings.session_cookie_samesite.lower()
    if samesite not in {"lax", "strict", "none"}:
        samesite = "lax"

    cookie_kwargs: dict[str, object] = {
        "max_age": max_age,
        "path": "/",
        "secure": settings.session_cookie_secure,
        "samesite": samesite,
    }
    if settings.session_cookie_domain:
        cookie_kwargs["domain"] = settings.session_cookie_domain

    response.set_cookie(
        key=settings.session_cookie_name,
        value=raw_token,
        httponly=True,
        **cookie_kwargs,  # type: ignore[arg-type]
    )
    response.set_cookie(
        key=settings.csrf_cookie_name,
        value=csrf_token,
        httponly=False,
        **cookie_kwargs,  # type: ignore[arg-type]
    )


def clear_session_cookies(response: Response, *, settings: Settings) -> None:
    """Clear both HttpOnly session and CSRF cookies on logout."""
    delete_kwargs: dict[str, object] = {"path": "/"}
    if settings.session_cookie_domain:
        delete_kwargs["domain"] = settings.session_cookie_domain

    response.delete_cookie(key=settings.session_cookie_name, **delete_kwargs)  # type: ignore[arg-type]
    response.delete_cookie(key=settings.csrf_cookie_name, **delete_kwargs)  # type: ignore[arg-type]
