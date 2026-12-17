"""Audit logging and API usage telemetry helpers."""

from typing import Any

from bson import ObjectId
from fastapi import Request
from pymongo.asynchronous.database import AsyncDatabase

from app.database.collections import Collections
from app.models.common import utc_now


async def log_admin_activity(
    db: AsyncDatabase,
    admin_id: ObjectId,
    admin_email: str,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    details: dict[str, Any] | None = None,
    request: Request | None = None,
) -> None:
    """Record sensitive administrator action in admin_activity_logs."""
    ip_address = None
    user_agent = None
    if request is not None:
        ip_address = request.client.host if request.client else None
        user_agent = request.headers.get("user-agent")

    await db[Collections.ADMIN_ACTIVITY_LOGS].insert_one(
        {
            "admin_id": admin_id,
            "admin_email": admin_email,
            "action": action,
            "resource_type": resource_type,
            "resource_id": resource_id,
            "details": details or {},
            "ip_address": ip_address,
            "user_agent": user_agent,
            "created_at": utc_now(),
        }
    )


async def log_api_usage(
    db: AsyncDatabase,
    service: str,
    endpoint: str,
    success: bool,
    status_code: int | None = None,
    latency_ms: float | None = None,
    tokens_used: int | None = None,
    user_id: ObjectId | None = None,
    error_detail: str | None = None,
) -> None:
    """Record external AI or nutrition API consumption and errors."""
    await db[Collections.API_USAGE_LOGS].insert_one(
        {
            "user_id": user_id,
            "service": service,
            "endpoint": endpoint,
            "status_code": status_code,
            "success": success,
            "latency_ms": latency_ms,
            "tokens_used": tokens_used,
            "error_detail": error_detail,
            "created_at": utc_now(),
        }
    )
