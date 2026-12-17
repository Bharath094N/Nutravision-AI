"""Water intake logging endpoints (/api/v1/water)."""

from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import parse_object_id, serialize_doc, today_utc_str, utc_now
from app.schemas.common import MessageResponse
from app.services.daily_summary_service import recompute_daily_summary

router = APIRouter(prefix="/water", tags=["Water"])


class WaterLogRequest(BaseModel):
    amount_ml: int = Field(gt=0, le=5000)
    date_str: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


@router.get("")
@router.get("/daily")
async def list_water_logs(
    date_str: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    target_date = date_str or today_utc_str()
    logs = (
        await db[Collections.WATER_LOGS]
        .find({"user_id": current_user["_id"], "date_str": target_date})
        .sort("logged_at", -1)
        .to_list(length=100)
    )
    total_ml = sum(int(l.get("amount_ml", 0)) for l in logs)
    return {
        "date_str": target_date,
        "total_ml": total_ml,
        "items": [serialize_doc(l) for l in logs],
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def log_water(
    payload: WaterLogRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    uid = current_user["_id"]
    target_date = payload.date_str or today_utc_str()
    now = utc_now()
    doc = {
        "_id": ObjectId(),
        "user_id": uid,
        "amount_ml": payload.amount_ml,
        "date_str": target_date,
        "logged_at": now,
    }
    await db[Collections.WATER_LOGS].insert_one(doc)
    summary = await recompute_daily_summary(db, uid, target_date)
    return {
        "message": f"Logged {payload.amount_ml} ml of water.",
        "log": serialize_doc(doc),
        "total_water_ml": summary["water_ml"],
    }


@router.delete("/{log_id}", response_model=MessageResponse)
async def delete_water_log(
    log_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    lid = parse_object_id(log_id, "log_id")
    uid = current_user["_id"]
    doc = await db[Collections.WATER_LOGS].find_one({"_id": lid})
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Water log not found.")
    if doc["user_id"] != uid:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")

    await db[Collections.WATER_LOGS].delete_one({"_id": lid})
    await recompute_daily_summary(db, uid, doc["date_str"])
    return MessageResponse(message="Water log deleted.")
