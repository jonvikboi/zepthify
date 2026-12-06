"""Authentication endpoints (/api/v1/auth/*)."""

from __future__ import annotations

import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.api.errors import AppError
from app.auth.dependencies import get_current_session, verify_origin
from app.auth.security import hash_password, verify_password
from app.auth.service import (
    authenticate_user,
    clear_session_cookies,
    register_user,
    revoke_session,
    set_session_cookies,
)
from app.core.config import Settings, get_settings
from app.db.models import Session as DbSession
from app.db.session import get_db

router = APIRouter(prefix="/auth", tags=["auth"])

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: str
    display_name: str
    created_at: datetime


class AuthSessionResponse(BaseModel):
    user: UserRead
    csrf_token: str


class RegisterRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    display_name: str = Field(..., min_length=1, max_length=120)
    password: str = Field(..., min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not EMAIL_REGEX.match(cleaned):
            raise ValueError("Enter a valid email address.")
        return cleaned

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Display name must be at least 2 characters.")
        return cleaned


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not EMAIL_REGEX.match(cleaned):
            raise ValueError("Enter a valid email address.")
        return cleaned


class LogoutResponse(BaseModel):
    ok: bool


class UpdateAccountRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=2, max_length=120)
    current_password: str | None = Field(default=None, min_length=1, max_length=128)
    new_password: str | None = Field(default=None, min_length=8, max_length=128)


class RevokeSessionsResponse(BaseModel):
    revoked_count: int


@router.post(
    "/register",
    response_model=AuthSessionResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(verify_origin)],
    summary="Register a new local account and start a server-managed session",
)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthSessionResponse:
    user, raw_token, db_session = register_user(
        db,
        email=payload.email,
        display_name=payload.display_name,
        password=payload.password,
        settings=settings,
        user_agent=request.headers.get("user-agent"),
        ip_address=request.client.host if request.client else None,
    )
    set_session_cookies(
        response,
        raw_token=raw_token,
        csrf_token=db_session.csrf_token,
        settings=settings,
    )
    return AuthSessionResponse(
        user=UserRead.model_validate(user),
        csrf_token=db_session.csrf_token,
    )


@router.post(
    "/login",
    response_model=AuthSessionResponse,
    dependencies=[Depends(verify_origin)],
    summary="Authenticate with email and password and issue HttpOnly session cookie",
)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> AuthSessionResponse:
    user, raw_token, db_session = authenticate_user(
        db,
        email=payload.email,
        password=payload.password,
        settings=settings,
        user_agent=request.headers.get("user-agent"),
        ip_address=request.client.host if request.client else None,
    )
    set_session_cookies(
        response,
        raw_token=raw_token,
        csrf_token=db_session.csrf_token,
        settings=settings,
    )
    return AuthSessionResponse(
        user=UserRead.model_validate(user),
        csrf_token=db_session.csrf_token,
    )


@router.post(
    "/logout",
    response_model=LogoutResponse,
    summary="Revoke current server session and clear cookies",
)
def logout(
    response: Response,
    db_session: DbSession = Depends(get_current_session),
    db: OrmSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> LogoutResponse:
    revoke_session(db, db_session)
    clear_session_cookies(response, settings=settings)
    return LogoutResponse(ok=True)


@router.get(
    "/me",
    response_model=AuthSessionResponse,
    summary="Return the currently authenticated user and active CSRF token",
)
def get_me(
    db_session: DbSession = Depends(get_current_session),
) -> AuthSessionResponse:
    return AuthSessionResponse(
        user=UserRead.model_validate(db_session.user),
        csrf_token=db_session.csrf_token,
    )


@router.patch(
    "/account",
    response_model=UserRead,
    summary="Update display name and/or change password for the authenticated account",
)
def patch_account(
    payload: UpdateAccountRequest,
    db_session: DbSession = Depends(get_current_session),
    db: OrmSession = Depends(get_db),
) -> UserRead:
    user = db_session.user
    now = datetime.now(timezone.utc)

    if payload.display_name is not None:
        cleaned = payload.display_name.strip()
        if len(cleaned) < 2:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message="Display name must be at least 2 characters.",
            )
        user.display_name = cleaned

    if payload.new_password is not None:
        if not payload.current_password:
            raise AppError(
                status_code=422,
                code="VALIDATION_ERROR",
                message="Enter your current password to set a new password.",
            )
        if not verify_password(payload.current_password, user.password_hash):
            raise AppError(
                status_code=401,
                code="INVALID_CREDENTIALS",
                message="Current password is incorrect.",
            )
        user.password_hash = hash_password(payload.new_password)
        # Revoke all other sessions on password rotation while keeping current session active
        other_sessions = list(
            db.scalars(
                select(DbSession).where(
                    DbSession.user_id == user.id,
                    DbSession.id != db_session.id,
                    DbSession.revoked_at.is_(None),
                )
            ).all()
        )
        for s in other_sessions:
            s.revoked_at = now

    user.updated_at = now
    db.commit()
    db.refresh(user)
    return UserRead.model_validate(user)


@router.post(
    "/sessions/revoke-others",
    response_model=RevokeSessionsResponse,
    summary="Revoke all other active sessions for the authenticated user",
)
def post_revoke_other_sessions(
    db_session: DbSession = Depends(get_current_session),
    db: OrmSession = Depends(get_db),
) -> RevokeSessionsResponse:
    now = datetime.now(timezone.utc)
    other_sessions = list(
        db.scalars(
            select(DbSession).where(
                DbSession.user_id == db_session.user_id,
                DbSession.id != db_session.id,
                DbSession.revoked_at.is_(None),
            )
        ).all()
    )
    for s in other_sessions:
        s.revoked_at = now
    db.commit()
    return RevokeSessionsResponse(revoked_count=len(other_sessions))
