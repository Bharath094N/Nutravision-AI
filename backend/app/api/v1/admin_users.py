"""Admin User Governance & Support Management (/api/v1/admin/users).

Enforces privacy by default: personal food histories are NOT exposed to administrators
unless a user submits a support ticket with explicit allow_data_inspection=True, and all
admin inspections and account actions are logged to admin_activity_logs.
"""

import asyncio
import math
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_admin, require_admin_only, revoke_portal_sessions
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import parse_object_id, serialize_doc, utc_now
from app.schemas.common import MessageResponse
from app.services.audit_service import log_admin_activity

router = APIRouter(prefix="/admin/users", tags=["Admin Users"])


class UserStatusChangeRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=300)


class UserRoleChangeRequest(BaseModel):
    role: str = Field(pattern="^(user|staff_reviewer|admin)$")


class SupportReplyRequest(BaseModel):
    status: str = Field(pattern="^(open|in_progress|resolved|closed)$")
    admin_response: str = Field(min_length=2, max_length=2000)


@router.get("")
async def list_users_admin(
    q: str = Query(default="", max_length=120),
    role: str | None = Query(default=None),
    user_status: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """List registered user summaries without exposing personal meal logs."""
    query: dict[str, Any] = {}
    if q.strip():
        escaped = re.escape(q.strip())
        query["$or"] = [
            {"email": {"$regex": escaped, "$options": "i"}},
            {"full_name": {"$regex": escaped, "$options": "i"}},
        ]
    if role and role.lower() != "all":
        query["role"] = role.lower()
    if user_status and user_status.lower() != "all":
        query["status"] = user_status.lower()

    total = await db[Collections.USERS].count_documents(query)
    skip = (page - 1) * page_size
    docs = (
        await db[Collections.USERS]
        .find(
            query,
            {
                "password_hash": 0,
                "password_reset_code_hash": 0,
                "password_reset_expires_at": 0,
                "password_reset_attempts": 0,
                "email_verify_code_hash": 0,
                "email_verify_expires_at": 0,
                "email_verify_attempts": 0,
            },
        )
        .sort("created_at", -1)
        .skip(skip)
        .limit(page_size)
        .to_list(length=page_size)
    )
    user_ids = [u["_id"] for u in docs]
    meal_counts: dict[Any, int] = {}
    scan_counts: dict[Any, int] = {}
    if user_ids:
        meal_agg_cursor, scan_agg_cursor = await asyncio.gather(
            db[Collections.MEALS].aggregate(
                [{"$match": {"user_id": {"$in": user_ids}}}, {"$group": {"_id": "$user_id", "cnt": {"$sum": 1}}}]
            ),
            db[Collections.FOOD_SCANS].aggregate(
                [{"$match": {"user_id": {"$in": user_ids}}}, {"$group": {"_id": "$user_id", "cnt": {"$sum": 1}}}]
            ),
        )
        meal_rows, scan_rows = await asyncio.gather(meal_agg_cursor.to_list(length=len(user_ids)), scan_agg_cursor.to_list(length=len(user_ids)))
        meal_counts = {row["_id"]: int(row["cnt"]) for row in meal_rows}
        scan_counts = {row["_id"]: int(row["cnt"]) for row in scan_rows}

    items = []
    for u in docs:
        serialized = serialize_doc(u)
        serialized["meal_count"] = meal_counts.get(u["_id"], 0)
        serialized["scan_count"] = scan_counts.get(u["_id"], 0)
        items.append(serialized)

    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": math.ceil(total / page_size) if total else 0,
    }


@router.get("/support-requests")
async def list_support_requests_admin(
    ticket_status: str | None = Query(default=None, alias="status"),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    query: dict[str, Any] = {}
    if ticket_status and ticket_status.lower() != "all":
        query["status"] = ticket_status.lower()
    tickets = await db[Collections.SUPPORT_REQUESTS].find(query).sort("created_at", -1).limit(50).to_list(length=50)
    t_user_ids = list({t["user_id"] for t in tickets if t.get("user_id")})
    user_map: dict[Any, dict] = {}
    if t_user_ids:
        u_docs = await db[Collections.USERS].find({"_id": {"$in": t_user_ids}}, {"email": 1, "full_name": 1}).to_list(length=len(t_user_ids))
        user_map = {u["_id"]: u for u in u_docs}
    enriched = []
    for t in tickets:
        u = user_map.get(t.get("user_id"), {})
        item = serialize_doc(t)
        item["user_email"] = u.get("email")
        item["user_name"] = u.get("full_name")
        enriched.append(item)
    return {"items": enriched}


@router.post("/support-requests/{ticket_id}/respond")
async def respond_to_support_request(
    ticket_id: str,
    payload: SupportReplyRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    tid = parse_object_id(ticket_id, "ticket_id")
    ticket = await db[Collections.SUPPORT_REQUESTS].find_one({"_id": tid})
    if not ticket:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Support request not found.")

    now = utc_now()
    await db[Collections.SUPPORT_REQUESTS].update_one(
        {"_id": tid},
        {
            "$set": {
                "status": payload.status,
                "admin_response": payload.admin_response.strip(),
                "handled_by": current_admin["_id"],
                "updated_at": now,
            }
        },
    )
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="respond_support_request",
        resource_type="support_requests",
        resource_id=ticket_id,
        details={"status": payload.status},
        request=request,
    )
    updated = await db[Collections.SUPPORT_REQUESTS].find_one({"_id": tid})
    return {"message": "Support response recorded.", "ticket": serialize_doc(updated)}


@router.get("/support-requests/{ticket_id}/inspect-user-summary")
async def inspect_consented_user_support_context(
    ticket_id: str,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Allow authorized support staff to inspect minimal diagnostic summary ONLY if user granted consent."""
    tid = parse_object_id(ticket_id, "ticket_id")
    ticket = await db[Collections.SUPPORT_REQUESTS].find_one({"_id": tid})
    if not ticket:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Support request not found.")
    if not ticket.get("allow_data_inspection"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User did not authorize support data inspection on this request.",
        )

    uid = ticket["user_id"]
    recent_scans = await db[Collections.FOOD_SCANS].find(
        {"user_id": uid}, {"status": 1, "overall_confidence": 1, "warnings": 1, "created_at": 1}
    ).sort("created_at", -1).limit(5).to_list(length=5)

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="inspect_consented_support_context",
        resource_type="support_requests",
        resource_id=ticket_id,
        details={"target_user_id": str(uid)},
        request=request,
    )
    return {
        "ticket_id": ticket_id,
        "recent_scan_diagnostics": [serialize_doc(s) for s in recent_scans],
    }


@router.post("/{user_id}/suspend", response_model=MessageResponse)
async def suspend_user(
    user_id: str,
    payload: UserStatusChangeRequest,
    request: Request,
    current_admin: dict = Depends(require_admin_only),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    uid = parse_object_id(user_id, "user_id")
    if uid == current_admin["_id"]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot suspend your own account.")

    res = await db[Collections.USERS].update_one(
        {"_id": uid},
        {"$set": {"status": "suspended", "updated_at": utc_now()}},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    await revoke_portal_sessions(db, uid)

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="suspend_user",
        resource_type="users",
        resource_id=user_id,
        details={"reason": payload.reason},
        request=request,
    )
    return MessageResponse(message="User account suspended.")


@router.post("/{user_id}/reactivate", response_model=MessageResponse)
async def reactivate_user(
    user_id: str,
    request: Request,
    current_admin: dict = Depends(require_admin_only),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    uid = parse_object_id(user_id, "user_id")
    res = await db[Collections.USERS].update_one(
        {"_id": uid},
        {"$set": {"status": "active", "failed_login_attempts": 0, "locked_until": None, "updated_at": utc_now()}},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="reactivate_user",
        resource_type="users",
        resource_id=user_id,
        request=request,
    )
    return MessageResponse(message="User account reactivated.")


@router.patch("/{user_id}/role", response_model=MessageResponse)
async def update_user_role(
    user_id: str,
    payload: UserRoleChangeRequest,
    request: Request,
    current_admin: dict = Depends(require_admin_only),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    uid = parse_object_id(user_id, "user_id")
    if uid == current_admin["_id"] and payload.role != "admin":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot downgrade your own admin role.")

    res = await db[Collections.USERS].update_one(
        {"_id": uid},
        {"$set": {"role": payload.role, "updated_at": utc_now()}},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    await revoke_portal_sessions(db, uid, bump_token_version=True)

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="change_user_role",
        resource_type="users",
        resource_id=user_id,
        details={"new_role": payload.role},
        request=request,
    )
    return MessageResponse(message=f"User role updated to {payload.role}.")


@router.delete("/{user_id}", response_model=MessageResponse)
async def delete_user_workflow(
    user_id: str,
    request: Request,
    current_admin: dict = Depends(require_admin_only),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    """Soft-delete & anonymize user account while preserving audit trail."""
    uid = parse_object_id(user_id, "user_id")
    if uid == current_admin["_id"]:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot delete your own admin account.")

    user = await db[Collections.USERS].find_one({"_id": uid})
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    now = utc_now()
    await asyncio.gather(
        db[Collections.USERS].update_one(
            {"_id": uid},
            {
                "$set": {
                    "status": "deleted",
                    "email": f"deleted_{user_id}@deleted.nutrivision.local",
                    "full_name": "Deleted Account",
                    "phone": None,
                    "deleted_at": now,
                    "updated_at": now,
                }
            },
        ),
        revoke_portal_sessions(db, uid, bump_token_version=True),
    )
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="delete_user_account",
        resource_type="users",
        resource_id=user_id,
        request=request,
    )
    return MessageResponse(message="User account marked deleted and anonymized.")
