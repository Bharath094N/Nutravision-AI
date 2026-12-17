"""User Workout Log CRUD, Training Volume & Personal Record endpoints (/api/v1/workouts)."""

import asyncio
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

router = APIRouter(prefix="/workouts", tags=["Workouts"])


class WorkoutCreateRequest(BaseModel):
    workout_name: str = Field(min_length=1, max_length=160)
    exercise_name: str = Field(min_length=1, max_length=160)
    sets: int = Field(default=3, ge=1, le=50)
    repetitions: int = Field(default=10, ge=1, le=500)
    weight: float = Field(default=0.0, ge=0.0, le=2000.0)
    duration: float = Field(default=30.0, ge=1.0, le=600.0)
    workout_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    notes: str | None = Field(default=None, max_length=500)


class WorkoutUpdateRequest(BaseModel):
    workout_name: str | None = Field(default=None, min_length=1, max_length=160)
    exercise_name: str | None = Field(default=None, min_length=1, max_length=160)
    sets: int | None = Field(default=None, ge=1, le=50)
    repetitions: int | None = Field(default=None, ge=1, le=500)
    weight: float | None = Field(default=None, ge=0.0, le=2000.0)
    duration: float | None = Field(default=None, ge=1.0, le=600.0)
    workout_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    notes: str | None = Field(default=None, max_length=500)


def _compute_volume(sets: int, reps: int, weight: float) -> float:
    return round(float(sets) * float(reps) * float(weight), 2)


def _serialize_workout(doc: dict[str, Any]) -> dict[str, Any]:
    out = serialize_doc(doc)
    if out.get("volume_kg") is None:
        out["volume_kg"] = _compute_volume(
            int(doc.get("sets") or 0),
            int(doc.get("repetitions") or 0),
            float(doc.get("weight") or 0.0),
        )
    return out


def _compute_workout_stats(all_docs: list[dict[str, Any]]) -> dict[str, Any]:
    total_volume = 0.0
    total_duration = 0.0
    records_by_ex: dict[str, dict[str, Any]] = {}

    for doc in all_docs:
        sets = int(doc.get("sets") or 0)
        reps = int(doc.get("repetitions") or 0)
        weight = float(doc.get("weight") or 0.0)
        dur = float(doc.get("duration") or 0.0)
        vol = doc.get("volume_kg")
        if vol is None:
            vol = _compute_volume(sets, reps, weight)
        total_volume += float(vol)
        total_duration += dur

        ex_name = str(doc.get("exercise_name") or "").strip()
        if not ex_name:
            continue
        key = ex_name.lower()
        existing = records_by_ex.get(key)
        if not existing:
            records_by_ex[key] = {
                "exercise_name": ex_name,
                "max_weight_kg": round(weight, 2),
                "best_volume_kg": round(float(vol), 2),
                "max_reps": reps,
                "best_date": doc.get("workout_date"),
            }
        else:
            if weight > existing["max_weight_kg"]:
                existing["max_weight_kg"] = round(weight, 2)
                existing["best_date"] = doc.get("workout_date")
            if float(vol) > existing["best_volume_kg"]:
                existing["best_volume_kg"] = round(float(vol), 2)
            if reps > existing["max_reps"]:
                existing["max_reps"] = reps

    prs = sorted(records_by_ex.values(), key=lambda x: (-x["max_weight_kg"], -x["best_volume_kg"]))
    return {
        "total_workouts": len(all_docs),
        "total_volume_kg": round(total_volume, 1),
        "total_duration_min": round(total_duration, 1),
        "personal_records": prs[:15],
    }


@router.get("")
async def list_workouts(
    workout_date: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    start_date: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    end_date: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    q: dict[str, Any] = {"user_id": current_user["_id"]}
    if workout_date:
        q["workout_date"] = workout_date
    elif start_date or end_date:
        bounds: dict[str, str] = {}
        if start_date:
            bounds["$gte"] = start_date
        if end_date:
            bounds["$lte"] = end_date
        q["workout_date"] = bounds

    docs, total, all_for_stats = await asyncio.gather(
        db[Collections.WORKOUTS]
        .find(q)
        .sort([("workout_date", -1), ("created_at", -1)])
        .skip(skip)
        .limit(limit)
        .to_list(length=limit),
        db[Collections.WORKOUTS].count_documents(q),
        db[Collections.WORKOUTS]
        .find(q, {"exercise_name": 1, "sets": 1, "repetitions": 1, "weight": 1, "duration": 1, "volume_kg": 1, "workout_date": 1})
        .sort("workout_date", -1)
        .limit(500)
        .to_list(length=500),
    )
    return {
        "items": [_serialize_workout(d) for d in docs],
        "total": total,
        "skip": skip,
        "limit": limit,
        "has_more": (skip + len(docs)) < total,
        "stats": _compute_workout_stats(all_for_stats),
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_workout(
    payload: WorkoutCreateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    w_kg = round(float(payload.weight), 2)
    doc = {
        "_id": ObjectId(),
        "user_id": current_user["_id"],
        "workout_name": payload.workout_name.strip(),
        "exercise_name": payload.exercise_name.strip(),
        "sets": payload.sets,
        "repetitions": payload.repetitions,
        "weight": w_kg,
        "volume_kg": _compute_volume(payload.sets, payload.repetitions, w_kg),
        "duration": round(float(payload.duration), 1),
        "workout_date": payload.workout_date or today_utc_str(),
        "notes": payload.notes.strip() if payload.notes else None,
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.WORKOUTS].insert_one(doc)
    return {"message": "Workout saved.", "workout": _serialize_workout(doc)}


@router.put("/{workout_id}")
async def update_workout(
    workout_id: str,
    payload: WorkoutUpdateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    wid = parse_object_id(workout_id, "workout_id")
    doc = await db[Collections.WORKOUTS].find_one({"_id": wid})
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout not found.")
    if doc["user_id"] != current_user["_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to this workout.")

    updates: dict[str, Any] = {"updated_at": utc_now()}
    for field, val in payload.model_dump(exclude_none=True).items():
        if isinstance(val, str):
            updates[field] = val.strip()
        elif field == "weight":
            updates[field] = round(float(val), 2)
        elif field == "duration":
            updates[field] = round(float(val), 1)
        else:
            updates[field] = val

    merged_sets = int(updates.get("sets", doc.get("sets", 0)))
    merged_reps = int(updates.get("repetitions", doc.get("repetitions", 0)))
    merged_weight = float(updates.get("weight", doc.get("weight", 0.0)))
    updates["volume_kg"] = _compute_volume(merged_sets, merged_reps, merged_weight)

    await db[Collections.WORKOUTS].update_one({"_id": wid}, {"$set": updates})
    updated = await db[Collections.WORKOUTS].find_one({"_id": wid})
    return {"message": "Workout updated.", "workout": _serialize_workout(updated)}


@router.delete("/{workout_id}", response_model=MessageResponse)
async def delete_workout(
    workout_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    wid = parse_object_id(workout_id, "workout_id")
    doc = await db[Collections.WORKOUTS].find_one({"_id": wid})
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout not found.")
    if doc["user_id"] != current_user["_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to this workout.")

    await db[Collections.WORKOUTS].delete_one({"_id": wid})
    return MessageResponse(message="Workout deleted.")
