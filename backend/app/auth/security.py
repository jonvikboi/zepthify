"""Argon2id password hashing and cryptographically strong session/CSRF tokens."""

from __future__ import annotations

import hashlib
import hmac
import secrets

from pwdlib import PasswordHash

_password_hasher = PasswordHash.recommended()

# Precomputed Argon2id hash used to equalize timing when login email does not exist
_DUMMY_PASSWORD_HASH: str = _password_hasher.hash("zepthify-dummy-timing-guard-password")


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify plaintext password against an Argon2id hash."""
    try:
        return bool(_password_hasher.verify(password, password_hash))
    except Exception:
        return False


def verify_dummy_password(password: str) -> None:
    """Execute a dummy Argon2 verification to mitigate email enumeration timing leaks."""
    try:
        _password_hasher.verify(password, _DUMMY_PASSWORD_HASH)
    except Exception:
        pass


def generate_session_token() -> str:
    """Generate a high-entropy URL-safe session token (256 bits)."""
    return secrets.token_urlsafe(32)


def hash_session_token(raw_token: str) -> str:
    """Hash raw session token with SHA-256 before database lookup or storage."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_csrf_token() -> str:
    """Generate a 256-bit hex CSRF token bound to a server session."""
    return secrets.token_hex(32)


def verify_csrf_token(expected: str, provided: str | None) -> bool:
    """Constant-time CSRF token comparison."""
    if not provided or not expected:
        return False
    return hmac.compare_digest(expected, provided)
