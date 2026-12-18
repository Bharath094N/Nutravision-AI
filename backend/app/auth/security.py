"""Argon2id password hashing, JWT token management, and CSRF helpers."""

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

import anyio
import jwt
from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from jwt import InvalidTokenError

from app.core.config import get_settings

# Explicitly configure Argon2id per OWASP recommendations
_password_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=65536,  # 64 MiB
    parallelism=4,
    hash_len=32,
    salt_len=16,
    type=Type.ID,
)

PortalType = Literal["user", "admin"]


def hash_password(plain_password: str) -> str:
    """Hash a password using Argon2id."""
    return _password_hasher.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a password against an Argon2id hash."""
    try:
        return _password_hasher.verify(password_hash, plain_password)
    except (VerifyMismatchError, InvalidHashError):
        return False


async def hash_password_async(plain_password: str) -> str:
    """Run Argon2id hashing on worker thread so the async event loop never stalls."""
    return await anyio.to_thread.run_sync(hash_password, plain_password)


async def verify_password_async(plain_password: str, password_hash: str) -> bool:
    """Run Argon2id verification on worker thread so the async event loop never stalls."""
    return await anyio.to_thread.run_sync(verify_password, plain_password, password_hash)


def needs_rehash(password_hash: str) -> bool:
    """Check if Argon2id hash parameters should be upgraded."""
    try:
        return _password_hasher.check_needs_rehash(password_hash)
    except InvalidHashError:
        return False


def create_access_token(
    subject: str,
    role: str,
    portal: PortalType,
    expires_delta: timedelta | None = None,
    token_version: int = 0,
) -> str:
    """Create signed JWT access token scoped to portal and role."""
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expire = now + (expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES))
    payload: dict[str, Any] = {
        "sub": subject,
        "role": role,
        "portal": portal,
        "type": "access",
        "tv": int(token_version),
        "jti": secrets.token_hex(16),
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(
    subject: str,
    role: str,
    portal: PortalType,
    expires_delta: timedelta | None = None,
    token_version: int = 0,
) -> str:
    """Create signed JWT refresh token scoped to portal and role."""
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expire = now + (expires_delta or timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS))
    payload: dict[str, Any] = {
        "sub": subject,
        "role": role,
        "portal": portal,
        "type": "refresh",
        "tv": int(token_version),
        "jti": secrets.token_hex(16),
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(payload, settings.JWT_REFRESH_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any] | None:
    """Decode and validate an access JWT."""
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
        )
        if payload.get("type") != "access":
            return None
        return payload
    except InvalidTokenError:
        return None


def decode_refresh_token(token: str) -> dict[str, Any] | None:
    """Decode and validate a refresh JWT."""
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.JWT_REFRESH_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
        )
        if payload.get("type") != "refresh":
            return None
        return payload
    except InvalidTokenError:
        return None


def generate_csrf_token() -> str:
    """Generate a cryptographically random CSRF token."""
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Compute SHA-256 hex digest for securely storing refresh/reset tokens in MongoDB."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
