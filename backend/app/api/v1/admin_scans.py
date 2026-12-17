"""Admin AI Food Scan Review Queue (/api/v1/admin/scans)."""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_admin
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import parse_object_id, serialize_doc, utc_now
from app.services.audit_service import log_admin_activity

router = APIRouter(prefix="/admin/scans", tags=["Admin Scan Reviews"])


class ScanReviewResolutionRequest(BaseModel):
    review_status: str = Field(pattern="^(resolved|dismissed)$")
    admin_review_notes: str = Field(default="", max_length=600)
    add_alias_to_food_id: str | None = None
    new_alias: str | None = Field(default=None, max_length=120)


@router.get("/review-queue")
async def list_scan_review_queue(
    filter_type: str = Query(default="pending"),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """List failed, low-confidence, unmatched, or user-reported scans for staff quality review."""
    query: dict[str, Any] = {}
    if filter_type == "pending":
        query["$or"] = [
            {"admin_review_status": "pending"},
            {"status": {"$in": ["failed", "low_confidence"]}},
            {"user_reported_incorrect": True, "admin_review_status": {"$ne": "resolved"}},
        ]
    elif filter_type == "failed":
        query["status"] = "failed"
    elif filter_type == "reported":
        query["user_reported_incorrect"] = True
    elif filter_type == "resolved":
        query["admin_review_status"] = "resolved"

    scans = (
        await db[Collections.FOOD_SCANS]
        .find(query)
        .sort("created_at", -1)
        .limit(60)
        .to_list(length=60)
    )
    items = []
    for s in scans:
        doc = serialize_doc(s)
        ai_doc = None
        if s.get("ai_analysis_id"):
            ai_doc = await db[Collections.AI_ANALYSES].find_one({"_id": s["ai_analysis_id"]})
        doc["ai_analysis_summary"] = {
            "provider": (ai_doc or {}).get("provider"),
            "model_name": (ai_doc or {}).get("model_name"),
            "status": (ai_doc or {}).get("status"),
            "error_message": (ai_doc or {}).get("error_message"),
            "latency_ms": (ai_doc or {}).get("latency_ms"),
        }
        items.append(doc)
    return {"items": items}


@router.post("/{scan_id}/resolve")
async def resolve_scan_review(
    scan_id: str,
    payload: ScanReviewResolutionRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Resolve scan review and optionally attach a search alias to a verified food (never overwriting nutrients)."""
    sid = parse_object_id(scan_id, "scan_id")
    scan = await db[Collections.FOOD_SCANS].find_one({"_id": sid})
    if not scan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food scan not found.")

    now = utc_now()
    if payload.add_alias_to_food_id and payload.new_alias and payload.new_alias.strip():
        fid = parse_object_id(payload.add_alias_to_food_id, "add_alias_to_food_id")
        alias = payload.new_alias.strip()
        res = await db[Collections.FOODS].update_one(
            {"_id": fid},
            {"$addToSet": {"aliases": alias}, "$set": {"updated_at": now}},
        )
        if res.matched_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target food not found.")

    await db[Collections.FOOD_SCANS].update_one(
        {"_id": sid},
        {
            "$set": {
                "admin_review_status": payload.review_status,
                "admin_review_notes": payload.admin_review_notes.strip(),
                "reviewed_by": current_admin["_id"],
                "updated_at": now,
            }
        },
    )

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="resolve_scan_review",
        resource_type="food_scans",
        resource_id=scan_id,
        details={
            "review_status": payload.review_status,
            "added_alias": payload.new_alias,
            "target_food_id": payload.add_alias_to_food_id,
        },
        request=request,
    )
    updated = await db[Collections.FOOD_SCANS].find_one({"_id": sid})
    return {"message": "Scan review updated.", "scan": serialize_doc(updated)}
