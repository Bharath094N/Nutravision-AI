"""Admin Fitness, Exercise Library, 3D Animations, Media, Weekly Workout Planner & Analytics (/api/v1/admin)."""

import re
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_admin
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.integrations.storage import StorageService, read_upload_bounded, validate_workout_media
from app.models.common import parse_object_id, serialize_doc, slugify, utc_now
from app.schemas.common import MessageResponse
from app.services.audit_service import log_admin_activity
from app.services.fitness_service import DAYS_OF_WEEK, estimate_workout_calories, hydrate_plan_schedule

router = APIRouter(prefix="/admin", tags=["Admin Fitness & Workouts"])


class ExerciseUpsertRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    category: str = Field(default="Strength", min_length=2, max_length=60)
    muscle_groups: list[str] = Field(min_length=1)
    difficulty: str = Field(default="beginner", pattern="^(beginner|intermediate|advanced)$")
    equipment: str = Field(default="bodyweight", max_length=80)
    instructions: list[str] = Field(default_factory=list)
    posture_cues: list[str] = Field(default_factory=list)
    breathing_guidance: str = Field(default="", max_length=400)
    common_mistakes: list[str] = Field(default_factory=list)
    safety_tips: list[str] = Field(default_factory=list)
    animation_clip_key: str = Field(default="squats", max_length=80)
    animation_id: str | None = None
    media_ids: list[str] = Field(default_factory=list)
    calories_per_10_min: float = Field(default=65.0, ge=5, le=400)
    is_published: bool = True


class ExerciseCategoryRequest(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=300)
    icon: str = Field(default="dumbbell", max_length=40)


class AnimationUpsertRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    clip_key: str = Field(min_length=2, max_length=80)
    source_type: str = Field(default="procedural_rig", pattern="^(procedural_rig|glb_asset)$")
    status: str = Field(default="active", pattern="^(active|placeholder|draft)$")
    model_media_id: str | None = None
    default_camera_view: str = Field(default="three_quarter", pattern="^(front|side|three_quarter)$")
    muscle_highlights: list[str] = Field(default_factory=list)
    notes: str = Field(default="", max_length=400)


class WorkoutExerciseItemInput(BaseModel):
    exercise_id: str
    sets: int = Field(default=3, ge=1, le=20)
    reps: str = Field(default="10-12", min_length=1, max_length=40)
    rest_seconds: int = Field(default=45, ge=0, le=600)
    order_index: int = Field(default=0, ge=0, le=100)
    section: str = Field(default="main", pattern="^(warmup|main|cooldown)$")
    notes: str = Field(default="", max_length=300)


class DayScheduleInput(BaseModel):
    day_of_week: str = Field(pattern="^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$")
    title: str = Field(min_length=2, max_length=120)
    focus_area: str = Field(default="Full Body", max_length=120)
    is_rest_day: bool = False
    warmup_notes: str = Field(default="5 min dynamic warm-up.", max_length=400)
    cooldown_notes: str = Field(default="5 min stretching and hydration.", max_length=400)
    estimated_duration_min: int | None = Field(default=None, ge=0, le=240)
    exercises: list[WorkoutExerciseItemInput] = Field(default_factory=list)


class WorkoutPlanUpsertRequest(BaseModel):
    title: str = Field(min_length=3, max_length=140)
    description: str = Field(default="", max_length=800)
    goal_type: str = Field(default="general_fitness", max_length=60)
    difficulty: str = Field(default="beginner", pattern="^(beginner|intermediate|advanced)$")
    duration_weeks: int = Field(default=4, ge=1, le=52)
    is_default: bool = False
    days: list[DayScheduleInput] = Field(default_factory=list)


class WorkoutAssignmentRequest(BaseModel):
    plan_id: str
    user_ids: list[str] = Field(default_factory=list)
    assign_to_all: bool = False
    notes: str = Field(default="", max_length=300)


@router.get("/exercise-categories")
async def list_exercise_categories_admin(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    docs = await db[Collections.EXERCISE_CATEGORIES].find().sort("name", 1).to_list(length=100)
    return {"items": [serialize_doc(d) for d in docs]}


@router.post("/exercise-categories", status_code=status.HTTP_201_CREATED)
async def create_exercise_category_admin(
    payload: ExerciseCategoryRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    cid = ObjectId()
    doc = {
        "_id": cid,
        "name": payload.name,
        "slug": slugify(payload.name),
        "description": payload.description,
        "icon": payload.icon,
        "is_active": True,
        "created_at": utc_now(),
    }
    await db[Collections.EXERCISE_CATEGORIES].insert_one(doc)
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="create_exercise_category",
        resource_type="exercise_categories",
        resource_id=str(cid),
        details={"name": payload.name},
        request=request,
    )
    return {"category": serialize_doc(doc)}


@router.get("/exercises")
async def list_exercises_admin(
    q: str | None = Query(default=None),
    difficulty: str | None = Query(default=None),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    query: dict[str, Any] = {}
    if q:
        safe = re.escape(q.strip())
        query["$or"] = [
            {"name": {"$regex": safe, "$options": "i"}},
            {"category": {"$regex": safe, "$options": "i"}},
            {"muscle_groups": {"$regex": safe, "$options": "i"}},
        ]
    if difficulty:
        query["difficulty"] = difficulty
    docs = await db[Collections.EXERCISES].find(query).sort("updated_at", -1).limit(200).to_list(length=200)
    return {"items": [serialize_doc(d) for d in docs]}


@router.post("/exercises", status_code=status.HTTP_201_CREATED)
async def create_exercise_admin(
    payload: ExerciseUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    eid = ObjectId()
    anim_oid = parse_object_id(payload.animation_id, "animation_id") if payload.animation_id else None
    media_oids = [parse_object_id(m, "media_ids") for m in payload.media_ids]

    doc = {
        "_id": eid,
        "name": payload.name.strip(),
        "slug": f"{slugify(payload.name)}-{str(eid)[-6:]}",
        "category": payload.category.strip(),
        "muscle_groups": payload.muscle_groups,
        "difficulty": payload.difficulty,
        "equipment": payload.equipment.strip(),
        "instructions": payload.instructions,
        "posture_cues": payload.posture_cues,
        "breathing_guidance": payload.breathing_guidance,
        "common_mistakes": payload.common_mistakes,
        "safety_tips": payload.safety_tips,
        "animation_clip_key": payload.animation_clip_key,
        "animation_id": anim_oid,
        "media_ids": media_oids,
        "calories_per_10_min": payload.calories_per_10_min,
        "is_published": payload.is_published,
        "created_by": current_admin["_id"],
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.EXERCISES].insert_one(doc)
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="create_exercise",
        resource_type="exercises",
        resource_id=str(eid),
        details={"name": doc["name"]},
        request=request,
    )
    return {"message": "Exercise created.", "exercise": serialize_doc(doc)}


@router.put("/exercises/{exercise_id}")
async def update_exercise_admin(
    exercise_id: str,
    payload: ExerciseUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    eid = parse_object_id(exercise_id, "exercise_id")
    existing = await db[Collections.EXERCISES].find_one({"_id": eid})
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exercise not found.")

    anim_oid = parse_object_id(payload.animation_id, "animation_id") if payload.animation_id else None
    media_oids = [parse_object_id(m, "media_ids") for m in payload.media_ids]

    updates = {
        "name": payload.name.strip(),
        "category": payload.category.strip(),
        "muscle_groups": payload.muscle_groups,
        "difficulty": payload.difficulty,
        "equipment": payload.equipment.strip(),
        "instructions": payload.instructions,
        "posture_cues": payload.posture_cues,
        "breathing_guidance": payload.breathing_guidance,
        "common_mistakes": payload.common_mistakes,
        "safety_tips": payload.safety_tips,
        "animation_clip_key": payload.animation_clip_key,
        "animation_id": anim_oid,
        "media_ids": media_oids,
        "calories_per_10_min": payload.calories_per_10_min,
        "is_published": payload.is_published,
        "updated_at": utc_now(),
    }
    await db[Collections.EXERCISES].update_one({"_id": eid}, {"$set": updates})
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_exercise",
        resource_type="exercises",
        resource_id=exercise_id,
        details={"name": updates["name"]},
        request=request,
    )
    updated = await db[Collections.EXERCISES].find_one({"_id": eid})
    return {"message": "Exercise updated.", "exercise": serialize_doc(updated)}


@router.delete("/exercises/{exercise_id}", response_model=MessageResponse)
async def delete_exercise_admin(
    exercise_id: str,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    eid = parse_object_id(exercise_id, "exercise_id")
    res = await db[Collections.EXERCISES].delete_one({"_id": eid})
    if res.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exercise not found.")
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="delete_exercise",
        resource_type="exercises",
        resource_id=exercise_id,
        request=request,
    )
    return MessageResponse(message="Exercise deleted.")


@router.get("/exercise-media")
async def list_exercise_media_admin(
    exercise_id: str | None = Query(default=None),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    q: dict[str, Any] = {}
    if exercise_id:
        q["exercise_id"] = parse_object_id(exercise_id, "exercise_id")
    docs = await db[Collections.EXERCISE_MEDIA].find(q).sort("created_at", -1).limit(100).to_list(length=100)
    items = []
    for d in docs:
        sd = serialize_doc(d)
        sd["admin_content_url"] = f"/api/v1/admin/exercise-media/{sd['id']}/content"
        sd["user_content_url"] = f"/api/v1/fitness/media/{sd['id']}"
        items.append(sd)
    return {"items": items}


@router.post("/exercise-media", status_code=status.HTTP_201_CREATED)
async def upload_exercise_media_admin(
    request: Request,
    file: UploadFile = File(...),
    exercise_id: str | None = Form(default=None),
    title: str = Form(default=""),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    eid_obj = parse_object_id(exercise_id, "exercise_id") if exercise_id else None
    data = await read_upload_bounded(file, 50 * 1024 * 1024, "Exercise media")
    meta = validate_workout_media(data, file.content_type, file.filename)
    storage = StorageService()
    stored = await storage.upload_private_image(
        f"exercise_{str(eid_obj) if eid_obj else 'library'}",
        data,
        meta,
        prefix_folder="workout_media",
    )

    mid = ObjectId()
    doc = {
        "_id": mid,
        "exercise_id": eid_obj,
        "title": title or file.filename or f"Workout {meta['media_type']}",
        "media_type": meta["media_type"],
        "mime_type": meta["mime_type"],
        "file_size_bytes": meta["file_size_bytes"],
        "storage_provider": stored["storage_provider"],
        "storage_key": stored["storage_key"],
        "private_url": stored["private_url"],
        "uploaded_by": current_admin["_id"],
        "created_at": utc_now(),
    }
    await db[Collections.EXERCISE_MEDIA].insert_one(doc)
    if eid_obj:
        await db[Collections.EXERCISES].update_one(
            {"_id": eid_obj},
            {"$addToSet": {"media_ids": mid}, "$set": {"updated_at": utc_now()}},
        )
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="upload_exercise_media",
        resource_type="exercise_media",
        resource_id=str(mid),
        details={"media_type": meta["media_type"], "exercise_id": exercise_id},
        request=request,
    )
    out = serialize_doc(doc)
    out["admin_content_url"] = f"/api/v1/admin/exercise-media/{out['id']}/content"
    out["user_content_url"] = f"/api/v1/fitness/media/{out['id']}"
    return {"message": "Exercise media uploaded.", "media": out}


@router.get("/exercise-media/{media_id}/content")
async def get_exercise_media_content_admin(
    media_id: str,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> Response:
    mid = parse_object_id(media_id, "media_id")
    media = await db[Collections.EXERCISE_MEDIA].find_one({"_id": mid})
    if not media:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Media not found.")
    blob = await StorageService().read_private_image(media)
    return Response(
        content=blob,
        media_type=media.get("mime_type", "application/octet-stream"),
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=300"},
    )


@router.get("/exercise-animations")
async def list_exercise_animations_admin(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    docs = await db[Collections.EXERCISE_ANIMATIONS].find().sort("name", 1).to_list(length=100)
    return {"items": [serialize_doc(d) for d in docs]}


@router.post("/exercise-animations", status_code=status.HTTP_201_CREATED)
async def create_exercise_animation_admin(
    payload: AnimationUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    aid = ObjectId()
    doc = {
        "_id": aid,
        "name": payload.name.strip(),
        "clip_key": payload.clip_key.strip(),
        "source_type": payload.source_type,
        "status": payload.status,
        "model_media_id": parse_object_id(payload.model_media_id, "model_media_id") if payload.model_media_id else None,
        "default_camera_view": payload.default_camera_view,
        "muscle_highlights": payload.muscle_highlights,
        "notes": payload.notes,
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.EXERCISE_ANIMATIONS].insert_one(doc)
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="create_exercise_animation",
        resource_type="exercise_animations",
        resource_id=str(aid),
        details={"clip_key": doc["clip_key"]},
        request=request,
    )
    return {"message": "Animation configuration saved.", "animation": serialize_doc(doc)}


@router.put("/exercise-animations/{anim_id}")
async def update_exercise_animation_admin(
    anim_id: str,
    payload: AnimationUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    aid = parse_object_id(anim_id, "anim_id")
    if not await db[Collections.EXERCISE_ANIMATIONS].find_one({"_id": aid}):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Animation not found.")
    updates = {
        "name": payload.name.strip(),
        "clip_key": payload.clip_key.strip(),
        "source_type": payload.source_type,
        "status": payload.status,
        "model_media_id": parse_object_id(payload.model_media_id, "model_media_id") if payload.model_media_id else None,
        "default_camera_view": payload.default_camera_view,
        "muscle_highlights": payload.muscle_highlights,
        "notes": payload.notes,
        "updated_at": utc_now(),
    }
    await db[Collections.EXERCISE_ANIMATIONS].update_one({"_id": aid}, {"$set": updates})
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_exercise_animation",
        resource_type="exercise_animations",
        resource_id=anim_id,
        details={"status": payload.status},
        request=request,
    )
    updated = await db[Collections.EXERCISE_ANIMATIONS].find_one({"_id": aid})
    return {"message": "Animation updated.", "animation": serialize_doc(updated)}


async def _sync_plan_days(
    db: AsyncDatabase,
    plan_id: ObjectId,
    difficulty: str,
    days_input: list[DayScheduleInput],
) -> None:
    """Replace 7-day schedules and workout_exercises for a plan cleanly."""
    now = utc_now()
    await db[Collections.WEEKLY_WORKOUT_SCHEDULES].delete_many({"plan_id": plan_id})
    await db[Collections.WORKOUT_EXERCISES].delete_many({"plan_id": plan_id})

    by_day = {d.day_of_week: d for d in days_input}
    for idx, dow in enumerate(DAYS_OF_WEEK):
        d = by_day.get(dow)
        if not d:
            d = DayScheduleInput(
                day_of_week=dow,
                title="Rest & Recovery",
                focus_area="Recovery",
                is_rest_day=True,
                estimated_duration_min=0,
                exercises=[],
            )
        dur = d.estimated_duration_min if d.estimated_duration_min is not None else (
            0 if d.is_rest_day and not d.exercises else max(15, len(d.exercises) * 9 + 8)
        )
        sid = ObjectId()
        await db[Collections.WEEKLY_WORKOUT_SCHEDULES].insert_one(
            {
                "_id": sid,
                "plan_id": plan_id,
                "day_of_week": dow,
                "day_index": idx,
                "title": d.title.strip(),
                "focus_area": d.focus_area.strip(),
                "is_rest_day": d.is_rest_day,
                "warmup_notes": d.warmup_notes,
                "cooldown_notes": d.cooldown_notes,
                "estimated_duration_min": dur,
                "estimated_calories_burned": 0.0 if dur == 0 else estimate_workout_calories(dur, difficulty),
                "created_at": now,
            }
        )
        for ex_idx, item in enumerate(d.exercises):
            eid = parse_object_id(item.exercise_id, "exercise_id")
            await db[Collections.WORKOUT_EXERCISES].insert_one(
                {
                    "_id": ObjectId(),
                    "plan_id": plan_id,
                    "schedule_id": sid,
                    "exercise_id": eid,
                    "sets": item.sets,
                    "reps": item.reps,
                    "rest_seconds": item.rest_seconds,
                    "order_index": item.order_index if item.order_index is not None else ex_idx,
                    "section": item.section,
                    "notes": item.notes,
                    "created_at": now,
                }
            )


@router.get("/workout-plans")
async def list_workout_plans_admin(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    docs = (
        await db[Collections.WORKOUT_PLANS]
        .find({"is_personalized": {"$ne": True}})
        .sort("updated_at", -1)
        .limit(50)
        .to_list(length=50)
    )
    items = []
    for p in docs:
        sp = serialize_doc(p)
        sp["days"] = await hydrate_plan_schedule(db, p)
        items.append(sp)
    return {"items": items}


@router.post("/workout-plans", status_code=status.HTTP_201_CREATED)
async def create_workout_plan_admin(
    payload: WorkoutPlanUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    pid = ObjectId()
    doc = {
        "_id": pid,
        "title": payload.title.strip(),
        "slug": f"{slugify(payload.title)}-{str(pid)[-6:]}",
        "description": payload.description,
        "goal_type": payload.goal_type,
        "difficulty": payload.difficulty,
        "duration_weeks": payload.duration_weeks,
        "is_published": False,
        "is_default": payload.is_default,
        "is_personalized": False,
        "created_by": current_admin["_id"],
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.WORKOUT_PLANS].insert_one(doc)
    await _sync_plan_days(db, pid, payload.difficulty, payload.days)
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="create_workout_plan",
        resource_type="workout_plans",
        resource_id=str(pid),
        details={"title": doc["title"]},
        request=request,
    )
    sp = serialize_doc(doc)
    sp["days"] = await hydrate_plan_schedule(db, doc)
    return {"message": "Workout plan created.", "plan": sp}


@router.put("/workout-plans/{plan_id}")
async def update_workout_plan_admin(
    plan_id: str,
    payload: WorkoutPlanUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    pid = parse_object_id(plan_id, "plan_id")
    existing = await db[Collections.WORKOUT_PLANS].find_one({"_id": pid})
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout plan not found.")

    updates = {
        "title": payload.title.strip(),
        "description": payload.description,
        "goal_type": payload.goal_type,
        "difficulty": payload.difficulty,
        "duration_weeks": payload.duration_weeks,
        "is_default": payload.is_default,
        "updated_at": utc_now(),
    }
    await db[Collections.WORKOUT_PLANS].update_one({"_id": pid}, {"$set": updates})
    await _sync_plan_days(db, pid, payload.difficulty, payload.days)
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_workout_plan",
        resource_type="workout_plans",
        resource_id=plan_id,
        details={"title": updates["title"]},
        request=request,
    )
    updated = await db[Collections.WORKOUT_PLANS].find_one({"_id": pid})
    sp = serialize_doc(updated)
    sp["days"] = await hydrate_plan_schedule(db, updated)
    return {"message": "Workout plan updated.", "plan": sp}


@router.post("/workout-plans/{plan_id}/publish")
async def publish_workout_plan_admin(
    plan_id: str,
    request: Request,
    is_published: bool = Query(default=True),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    pid = parse_object_id(plan_id, "plan_id")
    now = utc_now()
    res = await db[Collections.WORKOUT_PLANS].update_one(
        {"_id": pid},
        {"$set": {"is_published": is_published, "published_at": now if is_published else None, "updated_at": now}},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout plan not found.")
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="publish_workout_plan" if is_published else "unpublish_workout_plan",
        resource_type="workout_plans",
        resource_id=plan_id,
        request=request,
    )
    updated = await db[Collections.WORKOUT_PLANS].find_one({"_id": pid})
    return {"message": "Workout plan publish status updated.", "plan": serialize_doc(updated)}


@router.delete("/workout-plans/{plan_id}", response_model=MessageResponse)
async def delete_workout_plan_admin(
    plan_id: str,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    pid = parse_object_id(plan_id, "plan_id")
    res = await db[Collections.WORKOUT_PLANS].delete_one({"_id": pid})
    if res.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout plan not found.")
    await db[Collections.WEEKLY_WORKOUT_SCHEDULES].delete_many({"plan_id": pid})
    await db[Collections.WORKOUT_EXERCISES].delete_many({"plan_id": pid})
    await db[Collections.USER_WORKOUT_ASSIGNMENTS].update_many({"plan_id": pid}, {"$set": {"is_active": False}})
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="delete_workout_plan",
        resource_type="workout_plans",
        resource_id=plan_id,
        request=request,
    )
    return MessageResponse(message="Workout plan deleted.")


@router.get("/workout-assignments")
async def list_workout_assignments_admin(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    docs = (
        await db[Collections.USER_WORKOUT_ASSIGNMENTS]
        .find({"is_active": True})
        .sort("assigned_at", -1)
        .limit(100)
        .to_list(length=100)
    )
    user_ids = list({d["user_id"] for d in docs})
    plan_ids = list({d["plan_id"] for d in docs})
    users = await db[Collections.USERS].find({"_id": {"$in": user_ids}}, {"email": 1, "full_name": 1}).to_list(length=200)
    plans = await db[Collections.WORKOUT_PLANS].find({"_id": {"$in": plan_ids}}, {"title": 1}).to_list(length=200)
    umap = {str(u["_id"]): u for u in users}
    pmap = {str(p["_id"]): p for p in plans}

    items = []
    for d in docs:
        sd = serialize_doc(d)
        u = umap.get(sd["user_id"])
        p = pmap.get(sd["plan_id"])
        sd["user_email"] = u["email"] if u else "Unknown"
        sd["user_name"] = u.get("full_name", "") if u else ""
        sd["plan_title"] = p["title"] if p else "Plan"
        items.append(sd)
    return {"items": items}


@router.post("/workout-assignments")
async def assign_workout_plan_admin(
    payload: WorkoutAssignmentRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    pid = parse_object_id(payload.plan_id, "plan_id")
    plan = await db[Collections.WORKOUT_PLANS].find_one({"_id": pid})
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout plan not found.")

    if payload.assign_to_all:
        targets = await db[Collections.USERS].find({"role": "user", "status": "active"}, {"_id": 1}).to_list(length=500)
        target_oids = [t["_id"] for t in targets]
    else:
        target_oids = [parse_object_id(uid, "user_ids") for uid in payload.user_ids]

    if not target_oids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No target users specified.")

    now = utc_now()
    for uid in target_oids:
        await db[Collections.USER_WORKOUT_ASSIGNMENTS].update_many(
            {"user_id": uid, "is_active": True},
            {"$set": {"is_active": False, "updated_at": now}},
        )
        await db[Collections.USER_WORKOUT_ASSIGNMENTS].insert_one(
            {
                "_id": ObjectId(),
                "user_id": uid,
                "plan_id": pid,
                "assignment_source": "admin_assigned",
                "assigned_by": current_admin["_id"],
                "notes": payload.notes,
                "is_active": True,
                "assigned_at": now,
                "updated_at": now,
            }
        )

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="assign_workout_plan",
        resource_type="user_workout_assignments",
        resource_id=payload.plan_id,
        details={"assigned_user_count": len(target_oids), "assign_to_all": payload.assign_to_all},
        request=request,
    )
    return {"message": f"Assigned '{plan['title']}' to {len(target_oids)} user(s).", "assigned_count": len(target_oids)}


@router.get("/workout-analytics")
async def admin_workout_analytics(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    total_exercises = await db[Collections.EXERCISES].count_documents({})
    published_plans = await db[Collections.WORKOUT_PLANS].count_documents({"is_published": True})
    completed_sessions = await db[Collections.DAILY_WORKOUT_SESSIONS].count_documents({"status": "completed"})
    skipped_sessions = await db[Collections.DAILY_WORKOUT_SESSIONS].count_documents({"status": "skipped"})
    active_users_ids = await db[Collections.WORKOUT_COMPLETIONS].distinct("user_id")

    total_finished = completed_sessions + skipped_sessions
    adherence_pct = round((completed_sessions / total_finished) * 100.0, 1) if total_finished > 0 else 100.0

    # Popular exercises aggregation via PyMongo Async
    pop_cursor = await db[Collections.WORKOUT_EXERCISES].aggregate(
        [
            {"$group": {"_id": "$exercise_id", "scheduled_count": {"$sum": 1}}},
            {"$sort": {"scheduled_count": -1}},
            {"$limit": 8},
        ]
    )
    pop_raw = await pop_cursor.to_list(length=8)
    ex_ids = [r["_id"] for r in pop_raw if r.get("_id")]
    ex_docs = await db[Collections.EXERCISES].find({"_id": {"$in": ex_ids}}).to_list(length=20) if ex_ids else []
    ex_map = {e["_id"]: e["name"] for e in ex_docs}
    popular_exercises = [
        {"exercise_id": str(r["_id"]), "name": ex_map.get(r["_id"], "Exercise"), "scheduled_count": r["scheduled_count"]}
        for r in pop_raw
    ]

    # Daily completion trend aggregation (aggregate returns coroutine in pymongo async)
    trend_cursor = await db[Collections.WORKOUT_COMPLETIONS].aggregate(
        [
            {"$group": {"_id": "$date_str", "completions": {"$sum": 1}, "avg_duration_min": {"$avg": "$duration_min"}}},
            {"$sort": {"_id": 1}},
            {"$limit": 14},
        ]
    )
    trend_raw = await trend_cursor.to_list(length=14)
    completion_trends = [
        {
            "date": r["_id"],
            "completions": r["completions"],
            "avg_duration_min": round(float(r.get("avg_duration_min") or 0), 1),
        }
        for r in trend_raw
    ]

    return {
        "kpis": {
            "active_workout_users": len(active_users_ids),
            "completed_workouts": completed_sessions,
            "missed_or_skipped_workouts": skipped_sessions,
            "adherence_percentage": adherence_pct,
            "total_exercises": total_exercises,
            "published_plans": published_plans,
        },
        "popular_exercises": popular_exercises,
        "completion_trends": completion_trends,
    }
