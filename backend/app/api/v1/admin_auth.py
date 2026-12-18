"""Admin Portal authentication endpoints (/api/v1/admin/auth)."""

import asyncio
from datetime import timedelta

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import (
    atomic_consume_refresh_token,
    clear_auth_cookies,
    enforce_cookie_csrf,
    get_current_admin,
    issue_auth_tokens,
    persist_refresh_token,
)
from app.auth.rate_limit import auth_rate_limiter
from app.auth.security import (
    decode_access_token,
    decode_refresh_token,
    hash_password_async,
    needs_rehash,
    verify_password_async,
)
from app.core.config import get_settings
from app.core.sanitize import extract_client_ip
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import utc_now
from app.schemas.auth import AuthSessionResponse, LoginRequest, UserSummaryResponse
from app.schemas.common import MessageResponse
from app.services.audit_service import log_admin_activity

router = APIRouter(prefix="/admin/auth", tags=["Admin Auth"])


def _to_admin_summary(admin: dict) -> UserSummaryResponse:
    return UserSummaryResponse(
        id=str(admin["_id"]),
        email=admin["email"],
        full_name=admin["full_name"],
        role=admin["role"],
        status=admin["status"],
        onboarding_completed=True,
    )


@router.post("/login", response_model=AuthSessionResponse)
async def login_admin(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncDatabase = Depends(get_database),
) -> AuthSessionResponse:
    """Authenticate an administrator or staff reviewer into the Admin Portal."""
    settings = get_settings()
    email = payload.email.strip().lower()
    client_ip = extract_client_ip(request)
    auth_rate_limiter.check_and_record(
        f"admin_login:{client_ip}:{email}",
        max_attempts=settings.LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
        window_seconds=settings.LOGIN_RATE_LIMIT_WINDOW_SECONDS,
    )

    user = await db[Collections.USERS].find_one({"email": email})
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid administrator credentials.",
        )

    now = utc_now()
    is_admin_role = user.get("role") in ("admin", "staff_reviewer")
    if is_admin_role:
        locked_until = user.get("locked_until")
        if locked_until is not None:
            if locked_until.tzinfo is None:
                locked_until = locked_until.replace(tzinfo=now.tzinfo)
            if locked_until > now:
                raise HTTPException(
                    status_code=status.HTTP_423_LOCKED,
                    detail="Administrator account temporarily locked due to failed attempts.",
                )

    if not await verify_password_async(payload.password, user["password_hash"]):
        if is_admin_role:
            attempts = int(user.get("failed_login_attempts", 0)) + 1
            update_fields: dict = {"failed_login_attempts": attempts, "updated_at": now}
            if attempts >= 5:
                update_fields["locked_until"] = now + timedelta(minutes=15)
            await db[Collections.USERS].update_one({"_id": user["_id"]}, {"$set": update_fields})
            await log_admin_activity(
                db,
                admin_id=user["_id"],
                admin_email=email,
                action="admin_login_failed",
                resource_type="auth",
                request=request,
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid administrator credentials.",
        )

    if not is_admin_role:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This portal is restricted to authorized administrators.",
        )

    if user.get("status") != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator account is inactive or suspended.",
        )

    update_login: dict = {
        "failed_login_attempts": 0,
        "locked_until": None,
        "last_login_at": now,
        "updated_at": now,
    }
    if needs_rehash(user["password_hash"]):
        update_login["password_hash"] = await hash_password_async(payload.password)

    auth_rate_limiter.reset(f"admin_login:{client_ip}:{email}")
    tv = int(user.get("token_version", 0))
    _, refresh_token, csrf_token = issue_auth_tokens(response, str(user["_id"]), user["role"], "admin", token_version=tv)
    await asyncio.gather(
        db[Collections.USERS].update_one({"_id": user["_id"]}, {"$set": update_login}),
        persist_refresh_token(db, user["_id"], refresh_token, "admin", request),
        log_admin_activity(
            db,
            admin_id=user["_id"],
            admin_email=email,
            action="admin_login_success",
            resource_type="auth",
            request=request,
        ),
    )

    return AuthSessionResponse(
        user=_to_admin_summary(user),
        csrf_token=csrf_token,
        message="Administrator signed in successfully.",
    )


@router.post("/refresh", response_model=AuthSessionResponse)
async def refresh_admin_session(
    request: Request,
    response: Response,
    db: AsyncDatabase = Depends(get_database),
) -> AuthSessionResponse:
    """Rotate administrator access and refresh tokens with MongoDB revocation verification."""
    settings = get_settings()
    refresh_token = request.cookies.get(settings.ADMIN_REFRESH_COOKIE)
    enforce_cookie_csrf(request, settings.ADMIN_CSRF_COOKIE, bool(refresh_token), False)
    if not refresh_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing refresh token.")

    payload = decode_refresh_token(refresh_token)
    if not payload or payload.get("portal") != "admin":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token.")

    user_id = payload.get("sub")
    jti = payload.get("jti")
    if not user_id or not ObjectId.is_valid(user_id) or not jti:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject.")

    uid = ObjectId(user_id)
    token_rec = await atomic_consume_refresh_token(db, response, uid, str(jti), refresh_token, "admin")

    admin = await db[Collections.USERS].find_one({"_id": uid})
    if not admin or admin.get("status") != "active" or admin.get("role") not in ("admin", "staff_reviewer"):
        clear_auth_cookies(response, "admin")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Administrator access unavailable.")

    tv = int(admin.get("token_version", 0))
    _, new_refresh, csrf_token = issue_auth_tokens(response, str(admin["_id"]), admin["role"], "admin", token_version=tv)
    new_jti = await persist_refresh_token(db, uid, new_refresh, "admin", request)
    await db[Collections.REFRESH_TOKENS].update_one(
        {"_id": token_rec["_id"]},
        {"$set": {"replaced_by_jti": new_jti}},
    )
    return AuthSessionResponse(
        user=_to_admin_summary(admin),
        csrf_token=csrf_token,
        message="Administrator session refreshed.",
    )


@router.post("/logout", response_model=MessageResponse)
async def logout_admin(
    request: Request,
    response: Response,
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    """Revoke admin refresh token in MongoDB, clear Admin Portal cookies, and log audit entry."""
    settings = get_settings()
    refresh_token = request.cookies.get(settings.ADMIN_REFRESH_COOKIE)
    enforce_cookie_csrf(request, settings.ADMIN_CSRF_COOKIE, bool(refresh_token), False)
    if refresh_token:
        decoded_ref = decode_refresh_token(refresh_token)
        if decoded_ref and decoded_ref.get("jti"):
            await db[Collections.REFRESH_TOKENS].update_one(
                {"jti": str(decoded_ref["jti"]), "revoked_at": None},
                {"$set": {"revoked_at": utc_now()}},
            )

    token = request.cookies.get(settings.ADMIN_ACCESS_COOKIE)
    if token:
        payload = decode_access_token(token)
        if payload and ObjectId.is_valid(payload.get("sub", "")):
            admin = await db[Collections.USERS].find_one({"_id": ObjectId(payload["sub"])})
            if admin:
                await log_admin_activity(
                    db,
                    admin_id=admin["_id"],
                    admin_email=admin["email"],
                    action="admin_logout",
                    resource_type="auth",
                    request=request,
                )

    clear_auth_cookies(response, "admin")
    return MessageResponse(message="Administrator logged out successfully.")


@router.get("/me", response_model=AuthSessionResponse)
async def get_admin_session(
    request: Request,
    current_admin: dict = Depends(get_current_admin),
) -> AuthSessionResponse:
    """Return currently authenticated administrator session info."""
    settings = get_settings()
    csrf_token = request.cookies.get(settings.ADMIN_CSRF_COOKIE) or ""
    return AuthSessionResponse(
        user=_to_admin_summary(current_admin),
        csrf_token=csrf_token,
        message="Authenticated.",
    )
