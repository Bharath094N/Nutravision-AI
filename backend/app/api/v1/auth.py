"""User Portal authentication endpoints (/api/v1/auth)."""

import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets
from urllib.parse import quote

from bson import ObjectId
from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException, Request, Response, status
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

from app.auth.dependencies import (
    _extract_bearer,
    atomic_consume_refresh_token,
    clear_auth_cookies,
    enforce_cookie_csrf,
    get_current_user,
    issue_auth_tokens,
    persist_refresh_token,
    revoke_portal_sessions,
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
from app.database.mongodb import get_database, run_with_optional_transaction
from app.models.common import utc_now
from app.schemas.auth import (
    AuthSessionResponse,
    ChangePasswordRequest,
    EmailVerificationSendResponse,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    LogoutRequest,
    RefreshTokenRequest,
    ResetPasswordRequest,
    UserRegisterRequest,
    UserSummaryResponse,
    VerifyEmailRequest,
)
from app.schemas.common import MessageResponse
from app.services.email_service import is_email_configured, send_transactional_email

router = APIRouter(prefix="/auth", tags=["User Auth"])


def _to_user_summary(user: dict) -> UserSummaryResponse:
    verified = bool(user.get("is_verified", False) or user.get("email_verified", False))
    status_val = str(user.get("status", "active"))
    return UserSummaryResponse(
        id=str(user["_id"]),
        email=user["email"],
        full_name=user["full_name"],
        role=user["role"],
        status=status_val,
        account_status=status_val,
        is_verified=verified,
        email_verified=verified,
        phone=user.get("phone"),
        onboarding_completed=bool(user.get("onboarding_completed", False)),
    )


@router.post("/register", response_model=AuthSessionResponse, status_code=status.HTTP_201_CREATED)
async def register_user(
    payload: UserRegisterRequest,
    background_tasks: BackgroundTasks,
    request: Request,
    response: Response,
    db: AsyncDatabase = Depends(get_database),
) -> AuthSessionResponse:
    """Public user registration. Always forces role='user'."""
    settings = get_settings()
    platform_cfg = await db[Collections.AI_CONFIGURATIONS].find_one({"config_key": "platform_settings"})
    if platform_cfg and platform_cfg.get("allow_public_registration") is False:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Public registration is currently disabled by administrator settings.",
        )

    client_ip = extract_client_ip(request)
    auth_rate_limiter.check_and_record(
        f"register:{client_ip}",
        max_attempts=settings.LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
        window_seconds=settings.LOGIN_RATE_LIMIT_WINDOW_SECONDS,
    )

    email = payload.email.strip().lower()
    existing = await db[Collections.USERS].find_one({"email": email})
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    now = utc_now()
    user_id = ObjectId()
    pwd_hash = await hash_password_async(payload.password)
    user_doc = {
        "_id": user_id,
        "email": email,
        "password_hash": pwd_hash,
        "full_name": payload.full_name.strip(),
        "phone": payload.phone,
        "accepted_terms": True,
        "accepted_terms_at": now,
        "role": "user",  # Never trust client-supplied roles
        "status": "active",
        "is_verified": False,
        "email_verified": False,
        "onboarding_completed": False,
        "token_version": 0,
        "failed_login_attempts": 0,
        "locked_until": None,
        "last_login_at": now,
        "created_at": now,
        "updated_at": now,
        "deleted_at": None,
    }

    default_goal = {
        "user_id": user_id,
        "goal_type": "balanced_micronutrients",
        "daily_calories": 2000.0,
        "protein_g": 75.0,
        "carbs_g": 240.0,
        "fiber_g": 30.0,
        "fat_g": 65.0,
        "healthy_fat_g": 40.0,
        "water_ml": 2500,
        "vitamin_targets": {},
        "mineral_targets": {},
        "is_active": True,
        "created_at": now,
        "updated_at": now,
    }

    async def _create_records(session):
        await db[Collections.USERS].insert_one(user_doc, session=session)
        await db[Collections.USER_PROFILES].insert_one(
            {
                "user_id": user_id,
                "phone": payload.phone,
                "age": None,
                "gender": None,
                "height_cm": None,
                "weight_kg": None,
                "target_weight_kg": None,
                "activity_level": "moderate",
                "bmi": None,
                "bmr": None,
                "tdee": None,
                "dietary_pattern": "vegetarian",
                "cuisine_preferences": ["Indian", "International"],
                "health_conditions": [],
                "cooking_time_pref": "medium",
                "budget_pref": "moderate",
                "updated_at": now,
            },
            session=session,
        )
        await db[Collections.USER_PREFERENCES].insert_one(
            {
                "user_id": user_id,
                "allergen_ids": [],
                "disliked_foods": [],
                "preferred_units": "metric",
                "theme": "light",
                "notification_settings": {"daily_reminder": True, "weekly_report": True},
                "ai_assistant_tone": "encouraging",
                "updated_at": now,
            },
            session=session,
        )
        await db[Collections.NUTRITION_GOALS].insert_one(default_goal, session=session)

    try:
        await run_with_optional_transaction(db, _create_records)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    if settings.REQUIRE_EMAIL_VERIFICATION or is_email_configured():
        verify_code = str(secrets.randbelow(900000) + 100000)
        verify_hash = hashlib.sha256(verify_code.encode("utf-8")).hexdigest()
        await db[Collections.USERS].update_one(
            {"_id": user_id},
            {
                "$set": {
                    "email_verify_code_hash": verify_hash,
                    "email_verify_expires_at": now + timedelta(minutes=15),
                    "email_verify_attempts": 0,
                }
            },
        )
        if is_email_configured():
            deep_link = f"{settings.MOBILE_APP_SCHEME}://verify-email?code={verify_code}"
            background_tasks.add_task(
                send_transactional_email,
                to_email=email,
                subject="Verify your NutriVision AI email",
                body=(
                    f"Hello {user_doc['full_name']},\n\n"
                    f"Your NutriVision AI verification code is: {verify_code}\n"
                    f"Or tap in mobile app: {deep_link}\n"
                    "This code expires in 15 minutes."
                ),
            )

    access_token, refresh_token, csrf_token = issue_auth_tokens(
        response, str(user_id), "user", "user", token_version=0
    )
    await persist_refresh_token(db, user_id, refresh_token, "user", request)
    is_mobile = request.headers.get("x-client-type", "").lower() == "mobile"
    return AuthSessionResponse(
        user=_to_user_summary(user_doc),
        csrf_token=csrf_token,
        message="Registration successful.",
        access_token=access_token if is_mobile else None,
        refresh_token=refresh_token if is_mobile else None,
        token_type="bearer" if is_mobile else None,
    )


@router.post("/login", response_model=AuthSessionResponse)
async def login_user(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncDatabase = Depends(get_database),
) -> AuthSessionResponse:
    """Authenticate an ordinary user account into the User Portal."""
    settings = get_settings()
    email = payload.email.strip().lower()
    client_ip = extract_client_ip(request)
    auth_rate_limiter.check_and_record(
        f"user_login:{client_ip}:{email}",
        max_attempts=settings.LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
        window_seconds=settings.LOGIN_RATE_LIMIT_WINDOW_SECONDS,
    )

    user = await db[Collections.USERS].find_one({"email": email})
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    now = utc_now()
    is_user_role = user.get("role") == "user"
    if is_user_role:
        locked_until = user.get("locked_until")
        if locked_until is not None:
            if locked_until.tzinfo is None:
                locked_until = locked_until.replace(tzinfo=now.tzinfo)
            if locked_until > now:
                raise HTTPException(
                    status_code=status.HTTP_423_LOCKED,
                    detail="Account temporarily locked due to repeated failed login attempts.",
                )

    if not await verify_password_async(payload.password, user["password_hash"]):
        if is_user_role:
            attempts = int(user.get("failed_login_attempts", 0)) + 1
            update_fields: dict = {"failed_login_attempts": attempts, "updated_at": now}
            if attempts >= 5:
                update_fields["locked_until"] = now + timedelta(minutes=15)
            await db[Collections.USERS].update_one({"_id": user["_id"]}, {"$set": update_fields})
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    if user.get("status") != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is currently suspended or deactivated.",
        )

    if not is_user_role:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrators must sign in through the Admin Portal.",
        )

    if settings.REQUIRE_EMAIL_VERIFICATION and not (user.get("is_verified") or user.get("email_verified")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Please verify your email address before signing in.",
        )

    update_login: dict = {
        "failed_login_attempts": 0,
        "locked_until": None,
        "last_login_at": now,
        "updated_at": now,
    }
    if needs_rehash(user["password_hash"]):
        update_login["password_hash"] = await hash_password_async(payload.password)

    auth_rate_limiter.reset(f"user_login:{client_ip}:{email}")
    tv = int(user.get("token_version", 0))
    access_token, refresh_token, csrf_token = issue_auth_tokens(
        response, str(user["_id"]), user["role"], "user", token_version=tv
    )
    await asyncio.gather(
        db[Collections.USERS].update_one({"_id": user["_id"]}, {"$set": update_login}),
        persist_refresh_token(db, user["_id"], refresh_token, "user", request),
    )
    is_mobile = request.headers.get("x-client-type", "").lower() == "mobile"
    return AuthSessionResponse(
        user=_to_user_summary(user),
        csrf_token=csrf_token,
        message="Signed in successfully.",
        access_token=access_token if is_mobile else None,
        refresh_token=refresh_token if is_mobile else None,
        token_type="bearer" if is_mobile else None,
    )


@router.post("/refresh", response_model=AuthSessionResponse)
async def refresh_user_session(
    request: Request,
    response: Response,
    payload_body: RefreshTokenRequest | None = Body(default=None),
    db: AsyncDatabase = Depends(get_database),
) -> AuthSessionResponse:
    """Rotate user access and refresh tokens after verifying MongoDB revocation state."""
    settings = get_settings()
    body_token = payload_body.refresh_token if payload_body else None
    cookie_token = request.cookies.get(settings.USER_REFRESH_COOKIE)
    enforce_cookie_csrf(request, settings.USER_CSRF_COOKIE, bool(cookie_token), bool(body_token))
    refresh_token = body_token or cookie_token
    if not refresh_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing refresh token.")

    payload = decode_refresh_token(refresh_token)
    if not payload or payload.get("portal") != "user":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token.")

    user_id = payload.get("sub")
    jti = payload.get("jti")
    if not user_id or not ObjectId.is_valid(user_id) or not jti:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject.")

    uid = ObjectId(user_id)
    token_rec = await atomic_consume_refresh_token(db, response, uid, str(jti), refresh_token, "user")

    user = await db[Collections.USERS].find_one({"_id": uid})
    if not user or user.get("status") != "active" or user.get("role") != "user":
        clear_auth_cookies(response, "user")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="User account unavailable.")

    tv = int(user.get("token_version", 0))
    access_token, new_refresh, csrf_token = issue_auth_tokens(
        response, str(user["_id"]), user["role"], "user", token_version=tv
    )
    new_jti = await persist_refresh_token(db, uid, new_refresh, "user", request)
    await db[Collections.REFRESH_TOKENS].update_one(
        {"_id": token_rec["_id"]},
        {"$set": {"replaced_by_jti": new_jti}},
    )

    is_mobile = request.headers.get("x-client-type", "").lower() == "mobile" or bool(body_token)
    return AuthSessionResponse(
        user=_to_user_summary(user),
        csrf_token=csrf_token,
        message="Session refreshed.",
        access_token=access_token if is_mobile else None,
        refresh_token=new_refresh if is_mobile else None,
        token_type="bearer" if is_mobile else None,
    )


@router.post("/logout", response_model=MessageResponse)
async def logout_user(
    request: Request,
    response: Response,
    payload_body: LogoutRequest | None = Body(default=None),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    """Revoke active mobile refresh token in MongoDB and clear HTTP-only cookies."""
    settings = get_settings()
    body_token = payload_body.refresh_token if payload_body else None
    cookie_token = request.cookies.get(settings.USER_REFRESH_COOKIE)
    enforce_cookie_csrf(request, settings.USER_CSRF_COOKIE, bool(cookie_token), bool(body_token))
    refresh_token = body_token or cookie_token
    all_devices = bool(payload_body and payload_body.all_devices)
    revoked_uid: ObjectId | None = None
    if refresh_token:
        decoded = decode_refresh_token(refresh_token)
        if decoded:
            if decoded.get("sub") and ObjectId.is_valid(str(decoded["sub"])):
                revoked_uid = ObjectId(str(decoded["sub"]))
            if decoded.get("jti"):
                await db[Collections.REFRESH_TOKENS].update_one(
                    {"jti": str(decoded["jti"]), "revoked_at": None},
                    {"$set": {"revoked_at": utc_now()}},
                )
    if all_devices:
        if revoked_uid is None:
            bearer = _extract_bearer(request) or request.cookies.get(settings.USER_ACCESS_COOKIE)
            acc_payload = decode_access_token(bearer) if bearer else None
            if acc_payload and ObjectId.is_valid(str(acc_payload.get("sub", ""))):
                revoked_uid = ObjectId(str(acc_payload["sub"]))
        if revoked_uid is not None:
            await revoke_portal_sessions(db, revoked_uid, portal="user", bump_token_version=True)
    clear_auth_cookies(response, "user")
    return MessageResponse(
        message="Signed out of all devices cleanly." if all_devices else "Logged out successfully."
    )


@router.post("/logout-all", response_model=MessageResponse)
async def logout_all_devices(
    response: Response,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    """Revoke every active session (access + refresh tokens) across all devices for this user."""
    await revoke_portal_sessions(db, current_user["_id"], portal="user", bump_token_version=True)
    clear_auth_cookies(response, "user")
    return MessageResponse(message="Signed out of all devices cleanly.")


@router.get("/me", response_model=AuthSessionResponse)
async def get_user_session(
    request: Request,
    current_user: dict = Depends(get_current_user),
) -> AuthSessionResponse:
    """Return currently authenticated user session info."""
    settings = get_settings()
    csrf_token = request.cookies.get(settings.USER_CSRF_COOKIE) or ""
    return AuthSessionResponse(
        user=_to_user_summary(current_user),
        csrf_token=csrf_token,
        message="Authenticated.",
    )


@router.post("/send-verification", response_model=EmailVerificationSendResponse)
async def send_email_verification(
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> EmailVerificationSendResponse:
    """Issue a 15-minute email verification code and send via SMTP if configured."""
    settings = get_settings()
    auth_rate_limiter.check_and_record(
        f"verify_send:{current_user['_id']}",
        max_attempts=5,
        window_seconds=300,
    )
    if current_user.get("is_verified"):
        return EmailVerificationSendResponse(
            message="Email address is already verified.",
            expires_in_minutes=0,
            email_delivery_configured=is_email_configured(),
            dev_verification_code=None,
        )

    raw_code = str(secrets.randbelow(900000) + 100000)
    code_hash = hashlib.sha256(raw_code.encode("utf-8")).hexdigest()
    now = utc_now()
    await db[Collections.USERS].update_one(
        {"_id": current_user["_id"]},
        {
            "$set": {
                "email_verify_code_hash": code_hash,
                "email_verify_expires_at": now + timedelta(minutes=15),
                "email_verify_attempts": 0,
                "updated_at": now,
            }
        },
    )

    configured = is_email_configured()
    if configured:
        deep_link = f"{settings.MOBILE_APP_SCHEME}://verify-email?code={raw_code}"
        background_tasks.add_task(
            send_transactional_email,
            to_email=current_user["email"],
            subject="Verify your NutriVision AI email",
            body=(
                f"Hello {current_user.get('full_name', '')},\n\n"
                f"Your NutriVision AI verification code is: {raw_code}\n"
                f"Or tap in mobile app: {deep_link}\n"
                "This code expires in 15 minutes."
            ),
        )
    dev_code = raw_code if settings.APP_ENV in ("development", "test") else None
    msg = (
        "Verification code sent to your email address."
        if configured
        else (
            "Verification code issued for local development (SMTP email provider is not configured on backend)."
            if dev_code
            else "Email delivery provider is not configured on this server; verification email could not be dispatched."
        )
    )
    return EmailVerificationSendResponse(
        message=msg,
        expires_in_minutes=15,
        email_delivery_configured=configured,
        dev_verification_code=dev_code,
    )


@router.post("/verify-email", response_model=AuthSessionResponse)
async def verify_user_email(
    payload: VerifyEmailRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> AuthSessionResponse:
    """Verify the user's email address using their 6-digit single-use verification code."""
    auth_rate_limiter.check_and_record(
        f"verify_attempt:{current_user['_id']}",
        max_attempts=10,
        window_seconds=300,
    )
    if not current_user.get("email_verify_code_hash") or not current_user.get("email_verify_expires_at"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No active verification code found.")

    now = utc_now()
    expires_at = current_user["email_verify_expires_at"]
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=now.tzinfo)
    if expires_at < now:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Verification code expired.")

    attempt_guard = await db[Collections.USERS].update_one(
        {
            "_id": current_user["_id"],
            "$or": [
                {"email_verify_attempts": {"$lt": 5}},
                {"email_verify_attempts": {"$exists": False}},
            ],
        },
        {"$inc": {"email_verify_attempts": 1}, "$set": {"updated_at": now}},
    )
    if attempt_guard.matched_count == 0:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many invalid attempts. Request a new verification code.",
        )

    candidate_hash = hashlib.sha256(payload.code.strip().encode("utf-8")).hexdigest()
    if not hmac.compare_digest(candidate_hash, current_user["email_verify_code_hash"]):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid verification code.")

    await db[Collections.USERS].update_one(
        {"_id": current_user["_id"]},
        {
            "$set": {
                "is_verified": True,
                "email_verified": True,
                "verified_at": now,
                "updated_at": now,
            },
            "$unset": {
                "email_verify_code_hash": "",
                "email_verify_expires_at": "",
                "email_verify_attempts": "",
            },
        },
    )
    updated_user = await db[Collections.USERS].find_one({"_id": current_user["_id"]})
    settings = get_settings()
    csrf_token = request.cookies.get(settings.USER_CSRF_COOKIE) or ""
    return AuthSessionResponse(
        user=_to_user_summary(updated_user),
        csrf_token=csrf_token,
        message="Email verified successfully.",
    )


@router.post("/change-password", response_model=MessageResponse)
async def change_user_password(
    payload: ChangePasswordRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    """Update authenticated user password after verifying current password and revoke old refresh tokens."""
    auth_rate_limiter.check_and_record(
        f"change_pwd:{current_user['_id']}",
        max_attempts=5,
        window_seconds=300,
    )
    if not await verify_password_async(payload.current_password, current_user["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )
    new_hash = await hash_password_async(payload.new_password)
    await asyncio.gather(
        db[Collections.USERS].update_one(
            {"_id": current_user["_id"]},
            {"$set": {"password_hash": new_hash, "updated_at": utc_now()}},
        ),
        revoke_portal_sessions(db, current_user["_id"], bump_token_version=True),
    )
    return MessageResponse(message="Password updated successfully.")


@router.post("/forgot-password", response_model=ForgotPasswordResponse)
async def forgot_user_password(
    payload: ForgotPasswordRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: AsyncDatabase = Depends(get_database),
) -> ForgotPasswordResponse:
    """Issue a 15-minute password reset code and dispatch email asynchronously when SMTP is configured."""
    settings = get_settings()
    email = payload.email.strip().lower()
    client_ip = extract_client_ip(request)
    auth_rate_limiter.check_and_record(
        f"forgot:{client_ip}:{email}",
        max_attempts=5,
        window_seconds=300,
    )

    user = await db[Collections.USERS].find_one({"email": email, "role": "user", "status": "active"})
    dev_code: str | None = None
    configured = is_email_configured()
    if user:
        raw_code = str(secrets.randbelow(900000) + 100000)
        code_hash = hashlib.sha256(raw_code.encode("utf-8")).hexdigest()
        now = utc_now()
        await db[Collections.USERS].update_one(
            {"_id": user["_id"]},
            {
                "$set": {
                    "password_reset_code_hash": code_hash,
                    "password_reset_expires_at": now + timedelta(minutes=15),
                    "password_reset_attempts": 0,
                    "updated_at": now,
                }
            },
        )
        if configured:
            deep_link = f"{settings.MOBILE_APP_SCHEME}://reset-password?email={quote(user['email'])}&code={raw_code}"
            background_tasks.add_task(
                send_transactional_email,
                to_email=user["email"],
                subject="NutriVision AI Password Reset Code",
                body=(
                    f"Hello {user.get('full_name', '')},\n\n"
                    f"Use this 6-digit password reset code within 15 minutes: {raw_code}\n"
                    f"Or open directly in NutriVision AI mobile app: {deep_link}"
                ),
            )
        if settings.APP_ENV in ("development", "test"):
            dev_code = raw_code

    msg = (
        "If an active user account matches that email, password reset instructions have been sent."
        if configured
        else (
            "If an active user account matches that email, a 6-digit password reset code has been issued "
            "(email delivery provider is not configured on backend)."
        )
    )
    return ForgotPasswordResponse(
        message=msg,
        expires_in_minutes=15,
        email_delivery_configured=configured,
        dev_reset_code=dev_code,
    )


@router.post("/reset-password", response_model=MessageResponse)
async def reset_user_password(
    payload: ResetPasswordRequest,
    request: Request,
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    """Verify the 6-digit reset code, update password with Argon2id, and revoke active sessions."""
    email = payload.email.strip().lower()
    client_ip = extract_client_ip(request)
    auth_rate_limiter.check_and_record(
        f"reset:{client_ip}:{email}",
        max_attempts=10,
        window_seconds=300,
    )

    user = await db[Collections.USERS].find_one({"email": email, "role": "user", "status": "active"})
    if not user or not user.get("password_reset_code_hash") or not user.get("password_reset_expires_at"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired password reset code.",
        )

    now = utc_now()
    expires_at = user["password_reset_expires_at"]
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=now.tzinfo)
    if expires_at < now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Reset code has expired. Please request a new one.",
        )

    attempt_guard = await db[Collections.USERS].update_one(
        {
            "_id": user["_id"],
            "$or": [
                {"password_reset_attempts": {"$lt": 5}},
                {"password_reset_attempts": {"$exists": False}},
            ],
        },
        {"$inc": {"password_reset_attempts": 1}, "$set": {"updated_at": now}},
    )
    if attempt_guard.matched_count == 0:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed reset code attempts. Please request a new code.",
        )

    candidate_hash = hashlib.sha256(payload.code.strip().encode("utf-8")).hexdigest()
    if not hmac.compare_digest(candidate_hash, user["password_reset_code_hash"]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired password reset code.",
        )

    new_hash = await hash_password_async(payload.new_password)
    await asyncio.gather(
        db[Collections.USERS].update_one(
            {"_id": user["_id"]},
            {
                "$set": {
                    "password_hash": new_hash,
                    "failed_login_attempts": 0,
                    "locked_until": None,
                    "updated_at": now,
                },
                "$unset": {
                    "password_reset_code_hash": "",
                    "password_reset_expires_at": "",
                    "password_reset_attempts": "",
                },
            },
        ),
        revoke_portal_sessions(db, user["_id"], bump_token_version=True),
    )
    return MessageResponse(message="Password has been reset successfully. You can now sign in.")
