"""FastAPI authentication, CSRF, refresh rotation, and RBAC dependencies."""

from datetime import datetime, timedelta, timezone
import hmac
from typing import Any

from bson import ObjectId
from fastapi import Depends, HTTPException, Request, Response, status
from pymongo import ReturnDocument
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.security import (
    PortalType,
    create_access_token,
    create_refresh_token,
    decode_access_token,
    decode_refresh_token,
    generate_csrf_token,
    hash_token,
)
from app.core.config import get_settings
from app.core.sanitize import extract_client_ip
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import utc_now


def _extract_bearer(request: Request) -> str | None:
    auth_header = request.headers.get("authorization")
    if auth_header and auth_header.lower().startswith("bearer "):
        return auth_header.split(" ", 1)[1].strip()
    return None


def issue_auth_tokens(
    response: Response,
    user_id: str,
    role: str,
    portal: PortalType,
    token_version: int = 0,
) -> tuple[str, str, str]:
    """Create access/refresh JWTs, set HTTP-only cookies, and return (access_token, refresh_token, csrf_token)."""
    settings = get_settings()
    access_token = create_access_token(subject=user_id, role=role, portal=portal, token_version=token_version)
    refresh_token = create_refresh_token(subject=user_id, role=role, portal=portal, token_version=token_version)
    csrf_token = generate_csrf_token()

    if portal == "admin":
        access_cookie = settings.ADMIN_ACCESS_COOKIE
        refresh_cookie = settings.ADMIN_REFRESH_COOKIE
        csrf_cookie = settings.ADMIN_CSRF_COOKIE
    else:
        access_cookie = settings.USER_ACCESS_COOKIE
        refresh_cookie = settings.USER_REFRESH_COOKIE
        csrf_cookie = settings.USER_CSRF_COOKIE

    cookie_kwargs: dict[str, Any] = {
        "httponly": True,
        "secure": settings.COOKIE_SECURE,
        "samesite": settings.COOKIE_SAMESITE,
        "path": "/",
    }
    if settings.COOKIE_DOMAIN:
        cookie_kwargs["domain"] = settings.COOKIE_DOMAIN

    response.set_cookie(
        key=access_cookie,
        value=access_token,
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        **cookie_kwargs,
    )
    response.set_cookie(
        key=refresh_cookie,
        value=refresh_token,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        **cookie_kwargs,
    )
    csrf_kwargs = dict(cookie_kwargs)
    csrf_kwargs["httponly"] = False
    response.set_cookie(
        key=csrf_cookie,
        value=csrf_token,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        **csrf_kwargs,
    )
    return access_token, refresh_token, csrf_token


def set_auth_cookies(
    response: Response,
    user_id: str,
    role: str,
    portal: PortalType,
) -> str:
    """Issue HTTP-only access/refresh JWT cookies and CSRF token for the given portal."""
    _, _, csrf_token = issue_auth_tokens(response, user_id, role, portal)
    return csrf_token


def clear_auth_cookies(response: Response, portal: PortalType) -> None:
    """Delete authentication and CSRF cookies for the given portal."""
    settings = get_settings()
    if portal == "admin":
        keys = (settings.ADMIN_ACCESS_COOKIE, settings.ADMIN_REFRESH_COOKIE, settings.ADMIN_CSRF_COOKIE)
    else:
        keys = (settings.USER_ACCESS_COOKIE, settings.USER_REFRESH_COOKIE, settings.USER_CSRF_COOKIE)

    kwargs: dict[str, Any] = {"path": "/"}
    if settings.COOKIE_DOMAIN:
        kwargs["domain"] = settings.COOKIE_DOMAIN
    for key in keys:
        response.delete_cookie(key=key, **kwargs)


def _check_csrf(request: Request, csrf_cookie_name: str) -> None:
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    cookie_val = request.cookies.get(csrf_cookie_name)
    header_val = request.headers.get("x-csrf-token")
    if not cookie_val or not header_val or not hmac.compare_digest(cookie_val, header_val):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CSRF verification failed. Missing or invalid X-CSRF-Token.",
        )


def enforce_cookie_csrf(
    request: Request,
    csrf_cookie_name: str,
    has_cookie_token: bool,
    has_explicit_token: bool,
) -> None:
    """Enforce X-CSRF-Token double-submit when request authenticates via cookie rather than explicit Bearer/body token."""
    if has_cookie_token and not has_explicit_token:
        _check_csrf(request, csrf_cookie_name)


async def persist_refresh_token(
    db: AsyncDatabase,
    user_id: ObjectId,
    refresh_token: str,
    portal: PortalType,
    request: Request,
) -> str | None:
    """Store hashed refresh token metadata in MongoDB for rotation & revocation."""
    payload = decode_refresh_token(refresh_token)
    if not payload or not payload.get("jti"):
        return None
    jti = str(payload["jti"])
    exp_ts = int(payload.get("exp", 0))
    now = utc_now()
    expires_at = (
        datetime.fromtimestamp(exp_ts, tz=timezone.utc)
        if exp_ts > 0
        else now + timedelta(days=7)
    )
    await db[Collections.REFRESH_TOKENS].insert_one(
        {
            "_id": ObjectId(),
            "user_id": user_id,
            "jti": jti,
            "token_hash": hash_token(refresh_token),
            "portal": portal,
            "expires_at": expires_at,
            "revoked_at": None,
            "replaced_by_jti": None,
            "ip_address": extract_client_ip(request),
            "user_agent": (request.headers.get("user-agent") or "")[:200],
            "created_at": now,
        }
    )
    return jti


async def revoke_portal_sessions(
    db: AsyncDatabase,
    user_id: ObjectId,
    portal: PortalType | None = None,
    bump_token_version: bool = False,
) -> None:
    """Revoke all active refresh sessions and optionally bump token_version to invalidate active access JWTs."""
    flt: dict[str, Any] = {"user_id": user_id, "revoked_at": None}
    if portal is not None:
        flt["portal"] = portal
    await db[Collections.REFRESH_TOKENS].update_many(flt, {"$set": {"revoked_at": utc_now()}})
    if bump_token_version:
        await db[Collections.USERS].update_one(
            {"_id": user_id},
            {"$inc": {"token_version": 1}, "$set": {"updated_at": utc_now()}},
        )


async def atomic_consume_refresh_token(
    db: AsyncDatabase,
    response: Response,
    user_id: ObjectId,
    jti: str,
    raw_refresh_token: str,
    portal: PortalType,
) -> dict[str, Any]:
    """Atomically mark a refresh token revoked so concurrent rotations cannot double-mint sessions."""
    now = utc_now()
    token_rec = await db[Collections.REFRESH_TOKENS].find_one_and_update(
        {"jti": str(jti), "user_id": user_id, "portal": portal, "revoked_at": None},
        {"$set": {"revoked_at": now}},
        return_document=ReturnDocument.BEFORE,
    )
    if not token_rec:
        existed = await db[Collections.REFRESH_TOKENS].find_one({"jti": str(jti), "portal": portal})
        if existed and existed.get("revoked_at") is not None:
            await revoke_portal_sessions(db, user_id, portal, bump_token_version=True)
            clear_auth_cookies(response, portal)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token has been revoked.",
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh session not found or revoked.",
        )

    if not hmac.compare_digest(token_rec.get("token_hash", ""), hash_token(raw_refresh_token)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token signature.",
        )
    return token_rec


async def get_current_user(
    request: Request,
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Authenticate an active User Portal session."""
    settings = get_settings()
    cookie_token = request.cookies.get(settings.USER_ACCESS_COOKIE)
    bearer_token = _extract_bearer(request)
    token = bearer_token or cookie_token

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    if cookie_token and not bearer_token:
        _check_csrf(request, settings.USER_CSRF_COOKIE)

    payload = decode_access_token(token)
    if not payload or payload.get("portal") != "user":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired user session.",
        )

    user_id = payload.get("sub")
    if not user_id or not ObjectId.is_valid(user_id):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject.")

    user = await db[Collections.USERS].find_one({"_id": ObjectId(user_id)})
    if not user or user.get("status") != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is suspended or inactive.",
        )
    if int(payload.get("tv", 0)) < int(user.get("token_version", 0)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has been revoked. Please sign in again.",
        )
    return user


async def get_current_admin(
    request: Request,
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Authenticate an active Admin Portal session (admin or staff_reviewer)."""
    settings = get_settings()
    cookie_token = request.cookies.get(settings.ADMIN_ACCESS_COOKIE)
    bearer_token = _extract_bearer(request)
    token = bearer_token or cookie_token

    if not token:
        if request.cookies.get(settings.USER_ACCESS_COOKIE):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrator privileges required.",
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Administrator authentication required.",
        )

    if cookie_token and not bearer_token:
        _check_csrf(request, settings.ADMIN_CSRF_COOKIE)

    payload = decode_access_token(token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired administrator session.",
        )

    if payload.get("portal") != "admin" or payload.get("role") not in ("admin", "staff_reviewer"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator role required for this endpoint.",
        )

    user_id = payload.get("sub")
    if not user_id or not ObjectId.is_valid(user_id):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject.")

    admin = await db[Collections.USERS].find_one({"_id": ObjectId(user_id)})
    if not admin or admin.get("status") != "active" or admin.get("role") not in ("admin", "staff_reviewer"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access revoked or inactive.",
        )
    if int(payload.get("tv", 0)) < int(admin.get("token_version", 0)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Administrator session has been revoked.",
        )
    return admin


async def require_admin_only(
    admin: dict[str, Any] = Depends(get_current_admin),
) -> dict[str, Any]:
    """Restrict sensitive endpoints strictly to full 'admin' role."""
    if admin.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Full administrator role required for this operation.",
        )
    return admin
