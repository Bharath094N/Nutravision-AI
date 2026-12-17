"""Weight and body progress tracking endpoints (/api/v1/progress)."""

from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import parse_object_id, serialize_doc, utc_now
from app.schemas.common import MessageResponse

router = APIRouter(prefix="/progress", tags=["Progress"])


class WeightLogCreateRequest(BaseModel):
    weight_kg: float = Field(gt=20, le=400)
    body_fat_pct: float | None = Field(default=None, ge=3, le=70)
    notes: str | None = Field(default=None, max_length=250)


@router.get("/weight")
async def get_weight_progress(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    uid = current_user["_id"]
    logs = (
        await db[Collections.WEIGHT_LOGS]
        .find({"user_id": uid})
        .sort("logged_at", -1)
        .limit(90)
        .to_list(length=90)
    )
    profile = await db[Collections.USER_PROFILES].find_one({"user_id": uid}) or {}
    return {
        "items": [serialize_doc(l) for l in logs],
        "current_weight_kg": profile.get("weight_kg"),
        "target_weight_kg": profile.get("target_weight_kg"),
        "bmi": profile.get("bmi"),
    }


@router.post("/weight", status_code=status.HTTP_201_CREATED)
async def log_weight(
    payload: WeightLogCreateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    uid = current_user["_id"]
    now = utc_now()
    doc = {
        "_id": ObjectId(),
        "user_id": uid,
        "weight_kg": round(payload.weight_kg, 2),
        "body_fat_pct": payload.body_fat_pct,
        "notes": payload.notes,
        "logged_at": now,
        "created_at": now,
    }
    await db[Collections.WEIGHT_LOGS].insert_one(doc)

    profile = await db[Collections.USER_PROFILES].find_one({"user_id": uid}) or {}
    height_cm = profile.get("height_cm")
    bmi = None
    if height_cm and height_cm > 0:
        bmi = round(payload.weight_kg / ((height_cm / 100.0) ** 2), 1)
    await db[Collections.USER_PROFILES].update_one(
        {"user_id": uid},
        {"$set": {"weight_kg": round(payload.weight_kg, 2), "bmi": bmi, "updated_at": now}},
        upsert=True,
    )
    return {"message": "Weight logged.", "log": serialize_doc(doc), "bmi": bmi}


@router.delete("/weight/{log_id}", response_model=MessageResponse)
async def delete_weight_log(
    log_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    lid = parse_object_id(log_id, "log_id")
    doc = await db[Collections.WEIGHT_LOGS].find_one({"_id": lid})
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Weight log not found.")
    if doc["user_id"] != current_user["_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    await db[Collections.WEIGHT_LOGS].delete_one({"_id": lid})
    return MessageResponse(message="Weight log deleted.")
