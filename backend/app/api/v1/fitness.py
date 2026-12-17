"""User Fitness Dashboard, Weekly Workouts, Session Runner & AI Form Coach (/api/v1/fitness)."""

import re
from datetime import timezone
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.fitness.pose_rules import evaluate_exercise_form
from app.integrations.storage import StorageService
from app.models.common import parse_object_id, serialize_doc, today_utc_str, utc_now
from app.services.fitness_service import (
    DAYS_OF_WEEK,
    current_week_bounds_utc,
    estimate_workout_calories,
    generate_personalized_plan,
    get_fitness_dashboard,
    get_weekly_workout_schedule,
    _hydrate_exercises_map,
)

router = APIRouter(prefix="/fitness", tags=["Fitness"])


class StartSessionRequest(BaseModel):
    plan_id: str | None = None
    day_of_week: str | None = None
    date_str: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class SessionExerciseActionRequest(BaseModel):
    action: str = Field(pattern="^(pause|resume|complete_exercise|skip_exercise)$")
    exercise_id: str | None = None
    completed_sets: int = Field(default=0, ge=0, le=50)
    notes: str = Field(default="", max_length=300)


class CompleteSessionRequest(BaseModel):
    duration_min: float | None = Field(default=None, ge=0, le=300)
    status: str = Field(default="completed", pattern="^(completed|skipped)$")
    notes: str = Field(default="", max_length=500)


class FeedbackRequest(BaseModel):
    difficulty_rating: int = Field(ge=1, le=5)
    energy_level: int = Field(default=4, ge=1, le=5)
    comments: str = Field(default="", max_length=600)


class FitnessGoalUpdateRequest(BaseModel):
    goal_type: str = Field(
        pattern="^(weight_management|general_fitness|strength|muscle_development|endurance|flexibility|mobility)$"
    )
    experience_level: str = Field(default="beginner", pattern="^(beginner|intermediate|advanced)$")
    preferred_days_per_week: int = Field(default=5, ge=1, le=7)
    session_duration_min: int = Field(default=35, ge=10, le=180)
    available_equipment: list[str] = Field(default_factory=lambda: ["bodyweight"])


class PersonalizedPlanRequest(BaseModel):
    goal_type: str = Field(
        default="general_fitness",
        pattern="^(weight_management|general_fitness|strength|muscle_development|endurance|flexibility|mobility)$",
    )
    experience_level: str = Field(default="beginner", pattern="^(beginner|intermediate|advanced)$")
    days_per_week: int = Field(default=5, ge=2, le=6)
    available_equipment: list[str] = Field(default_factory=lambda: ["bodyweight"])
    activate: bool = False


class FormAnalysisRequest(BaseModel):
    exercise_key: str = Field(min_length=2, max_length=80)
    landmarks: dict[str, Any] | list[dict[str, Any]]
    min_confidence: float = Field(default=0.55, ge=0.1, le=0.95)


@router.get("/dashboard")
async def fitness_dashboard(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    return await get_fitness_dashboard(db, current_user["_id"])


@router.get("/workout/weekly")
async def weekly_workout_schedule(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    return await get_weekly_workout_schedule(db, current_user["_id"])


@router.get("/workout/today")
async def today_workout(
    day: str | None = Query(default=None),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    weekly = await get_weekly_workout_schedule(db, current_user["_id"])
    target_day = day.lower() if day and day.lower() in DAYS_OF_WEEK else weekly["today_day_of_week"]
    matched = next((d for d in weekly["days"] if d["day_of_week"] == target_day), None)
    return {
        "has_plan": weekly["has_plan"],
        "assignment_source": weekly["assignment_source"],
        "plan": weekly["plan"],
        "day_of_week": target_day,
        "workout": matched,
    }


@router.get("/exercises")
async def list_exercises(
    q: str | None = Query(default=None, max_length=80),
    category: str | None = Query(default=None),
    muscle: str | None = Query(default=None),
    difficulty: str | None = Query(default=None),
    limit: int = Query(default=60, ge=1, le=120),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    query: dict[str, Any] = {"is_published": True}
    if q:
        safe = re.escape(q.strip())
        query["$or"] = [
            {"name": {"$regex": safe, "$options": "i"}},
            {"category": {"$regex": safe, "$options": "i"}},
            {"muscle_groups": {"$regex": safe, "$options": "i"}},
        ]
    if category:
        query["category"] = {"$regex": f"^{re.escape(category)}$", "$options": "i"}
    if muscle:
        query["muscle_groups"] = {"$regex": re.escape(muscle), "$options": "i"}
    if difficulty:
        query["difficulty"] = difficulty

    docs = await db[Collections.EXERCISES].find(query).sort("name", 1).limit(limit).to_list(length=limit)
    ex_map = await _hydrate_exercises_map(db, [d["_id"] for d in docs])
    return {"items": [ex_map[str(d["_id"])] for d in docs if str(d["_id"]) in ex_map]}


@router.get("/exercises/{exercise_id}")
async def get_exercise_detail(
    exercise_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    eid = parse_object_id(exercise_id, "exercise_id")
    doc = await db[Collections.EXERCISES].find_one({"_id": eid, "is_published": True})
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exercise not found.")
    ex_map = await _hydrate_exercises_map(db, [eid])
    return {"exercise": ex_map[str(eid)]}


@router.get("/media/{media_id}")
async def serve_exercise_media(
    media_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> Response:
    mid = parse_object_id(media_id, "media_id")
    media = await db[Collections.EXERCISE_MEDIA].find_one({"_id": mid})
    if not media:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exercise media not found.")
    storage = StorageService()
    blob = await storage.read_private_image(media)
    return Response(
        content=blob,
        media_type=media.get("mime_type", "application/octet-stream"),
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=300"},
    )


@router.post("/sessions/start", status_code=status.HTTP_201_CREATED)
async def start_workout_session(
    payload: StartSessionRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    weekly = await get_weekly_workout_schedule(db, current_user["_id"])
    target_dow = (
        payload.day_of_week.lower()
        if payload.day_of_week and payload.day_of_week.lower() in DAYS_OF_WEEK
        else weekly["today_day_of_week"]
    )
    day_data = next((d for d in weekly["days"] if d["day_of_week"] == target_dow), None)
    if not day_data or not day_data.get("exercises"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No exercises scheduled for this day.",
        )

    now = utc_now()
    date_str = payload.date_str or today_utc_str()
    plan_id = ObjectId(weekly["plan"]["id"]) if weekly.get("plan") else None

    planned_snapshot = []
    for item in day_data["exercises"]:
        ex = item.get("exercise") or {}
        planned_snapshot.append(
            {
                "exercise_id": item["exercise_id"],
                "name": ex.get("name", "Exercise"),
                "muscle_groups": ex.get("muscle_groups", []),
                "sets": item.get("sets", 3),
                "reps": item.get("reps", "10-12"),
                "rest_seconds": item.get("rest_seconds", 45),
                "completed_sets": 0,
                "status": "pending",
            }
        )

    sess_id = ObjectId()
    sess_doc = {
        "_id": sess_id,
        "user_id": current_user["_id"],
        "plan_id": plan_id,
        "plan_title": weekly["plan"]["title"] if weekly.get("plan") else "Daily Workout",
        "day_of_week": target_dow,
        "day_title": day_data.get("title", target_dow.capitalize()),
        "date_str": date_str,
        "status": "in_progress",
        "exercises_snapshot": planned_snapshot,
        "completed_exercise_ids": [],
        "skipped_exercise_ids": [],
        "started_at": now,
        "paused_at": None,
        "completed_at": None,
        "duration_min": 0.0,
        "estimated_calories_burned": 0.0,
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.DAILY_WORKOUT_SESSIONS].insert_one(sess_doc)
    return {"message": "Workout session started.", "session": serialize_doc(sess_doc)}


@router.post("/sessions/{session_id}/exercise")
async def update_session_exercise(
    session_id: str,
    payload: SessionExerciseActionRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    sid = parse_object_id(session_id, "session_id")
    sess = await db[Collections.DAILY_WORKOUT_SESSIONS].find_one({"_id": sid, "user_id": current_user["_id"]})
    if not sess:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout session not found.")
    if sess.get("status") in ("completed", "skipped"):
        existing_comp = await db[Collections.WORKOUT_COMPLETIONS].find_one({"session_id": sid})
        return {
            "message": f"Workout session already {sess['status']}.",
            "session": serialize_doc(sess),
            "completion": serialize_doc(existing_comp) if existing_comp else None,
        }
    if sess["status"] == "completed":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Workout session already completed.")

    now = utc_now()
    updates: dict[str, Any] = {"updated_at": now}

    if payload.action == "pause":
        updates["status"] = "paused"
        updates["paused_at"] = now
    elif payload.action == "resume":
        updates["status"] = "in_progress"
        updates["paused_at"] = None
    elif payload.action in ("complete_exercise", "skip_exercise"):
        if not payload.exercise_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="exercise_id is required.")
        eid_obj = parse_object_id(payload.exercise_id, "exercise_id")
        ex_state = "completed" if payload.action == "complete_exercise" else "skipped"

        snap = list(sess.get("exercises_snapshot", []))
        matched_ex = False
        for row in snap:
            if row["exercise_id"] == payload.exercise_id:
                matched_ex = True
                row["status"] = ex_state
                row["completed_sets"] = (
                    0 if ex_state == "skipped" else (payload.completed_sets if payload.completed_sets > 0 else row["sets"])
                )
        if not matched_ex:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Exercise does not belong to this session.")
        updates["exercises_snapshot"] = snap

        comp_ids = list(sess.get("completed_exercise_ids", []))
        skip_ids = list(sess.get("skipped_exercise_ids", []))
        if ex_state == "completed":
            if payload.exercise_id not in comp_ids:
                comp_ids.append(payload.exercise_id)
            skip_ids = [x for x in skip_ids if x != payload.exercise_id]
        else:
            if payload.exercise_id not in skip_ids:
                skip_ids.append(payload.exercise_id)
            comp_ids = [x for x in comp_ids if x != payload.exercise_id]
        updates["completed_exercise_ids"] = comp_ids
        updates["skipped_exercise_ids"] = skip_ids

        await db[Collections.EXERCISE_PROGRESS].update_one(
            {"user_id": current_user["_id"], "session_id": sid, "exercise_id": eid_obj},
            {
                "$set": {
                    "user_id": current_user["_id"],
                    "session_id": sid,
                    "exercise_id": eid_obj,
                    "status": ex_state,
                    "completed_sets": payload.completed_sets,
                    "notes": payload.notes,
                    "date_str": sess["date_str"],
                    "updated_at": now,
                }
            },
            upsert=True,
        )

    await db[Collections.DAILY_WORKOUT_SESSIONS].update_one({"_id": sid}, {"$set": updates})
    updated = await db[Collections.DAILY_WORKOUT_SESSIONS].find_one({"_id": sid})
    return {"message": "Session updated.", "session": serialize_doc(updated)}


@router.post("/sessions/{session_id}/complete")
async def complete_workout_session(
    session_id: str,
    payload: CompleteSessionRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    sid = parse_object_id(session_id, "session_id")
    sess = await db[Collections.DAILY_WORKOUT_SESSIONS].find_one({"_id": sid, "user_id": current_user["_id"]})
    if not sess:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout session not found.")
    if sess.get("status") in ("completed", "skipped"):
        existing_comp = await db[Collections.WORKOUT_COMPLETIONS].find_one({"session_id": sid})
        return {
            "message": f"Workout session already {sess['status']}.",
            "session": serialize_doc(sess),
            "completion": serialize_doc(existing_comp) if existing_comp else None,
        }

    now = utc_now()
    started = sess.get("started_at") or now
    if hasattr(started, "tzinfo") and started.tzinfo is None:
        started = started.replace(tzinfo=timezone.utc)
    elapsed_min = max(1.0, round((now - started).total_seconds() / 60.0, 1)) if hasattr(started, "timestamp") else 20.0
    duration_min = payload.duration_min if payload.duration_min is not None else elapsed_min
    if payload.status == "completed" and duration_min < 1.0:
        duration_min = 15.0

    profile = await db[Collections.USER_PROFILES].find_one({"user_id": current_user["_id"]})
    weight_kg = float((profile or {}).get("weight_kg") or 70.0)
    plan_doc = await db[Collections.WORKOUT_PLANS].find_one({"_id": sess["plan_id"]}) if sess.get("plan_id") else None
    difficulty = (plan_doc or {}).get("difficulty", "intermediate")
    calories_burned = estimate_workout_calories(duration_min, difficulty, weight_kg) if payload.status == "completed" else 0.0

    await db[Collections.DAILY_WORKOUT_SESSIONS].update_one(
        {"_id": sid},
        {
            "$set": {
                "status": payload.status,
                "completed_at": now,
                "duration_min": round(duration_min, 1),
                "estimated_calories_burned": calories_burned,
                "notes": payload.notes,
                "updated_at": now,
            }
        },
    )

    completion_doc = None
    if payload.status == "completed":
        comp_id = ObjectId()
        completion_doc = {
            "_id": comp_id,
            "user_id": current_user["_id"],
            "session_id": sid,
            "plan_id": sess.get("plan_id"),
            "plan_title": sess.get("plan_title", "Workout"),
            "day_of_week": sess.get("day_of_week"),
            "day_title": sess.get("day_title"),
            "date_str": sess["date_str"],
            "duration_min": round(duration_min, 1),
            "completed_exercises_count": len(sess.get("completed_exercise_ids", [])),
            "total_exercises_count": len(sess.get("exercises_snapshot", [])),
            "estimated_calories_burned": calories_burned,
            "created_at": now,
        }
        await db[Collections.WORKOUT_COMPLETIONS].insert_one(completion_doc)

        monday_str, _, _ = current_week_bounds_utc()
        await db[Collections.WORKOUT_ANALYTICS].update_one(
            {"user_id": current_user["_id"], "week_start": monday_str},
            {
                "$set": {"user_id": current_user["_id"], "week_start": monday_str, "updated_at": now},
                "$inc": {
                    "completed_sessions": 1,
                    "total_duration_min": round(duration_min, 1),
                    "estimated_calories_burned": calories_burned,
                },
            },
            upsert=True,
        )

    updated = await db[Collections.DAILY_WORKOUT_SESSIONS].find_one({"_id": sid})
    return {
        "message": f"Workout session marked {payload.status}.",
        "session": serialize_doc(updated),
        "completion": serialize_doc(completion_doc) if completion_doc else None,
    }


@router.post("/sessions/{session_id}/feedback", status_code=status.HTTP_201_CREATED)
async def submit_session_feedback(
    session_id: str,
    payload: FeedbackRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    sid = parse_object_id(session_id, "session_id")
    sess = await db[Collections.DAILY_WORKOUT_SESSIONS].find_one({"_id": sid, "user_id": current_user["_id"]})
    if not sess:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workout session not found.")
    if sess.get("status") in ("completed", "skipped"):
        existing_comp = await db[Collections.WORKOUT_COMPLETIONS].find_one({"session_id": sid})
        return {
            "message": f"Workout session already {sess['status']}.",
            "session": serialize_doc(sess),
            "completion": serialize_doc(existing_comp) if existing_comp else None,
        }

    fid = ObjectId()
    doc = {
        "_id": fid,
        "user_id": current_user["_id"],
        "session_id": sid,
        "difficulty_rating": payload.difficulty_rating,
        "energy_level": payload.energy_level,
        "comments": payload.comments,
        "created_at": utc_now(),
    }
    await db[Collections.WORKOUT_FEEDBACK].insert_one(doc)
    return {"message": "Workout feedback saved.", "feedback": serialize_doc(doc)}


@router.get("/progress")
async def get_fitness_progress(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    dash = await get_fitness_dashboard(db, current_user["_id"])
    weekly_docs = (
        await db[Collections.WORKOUT_ANALYTICS]
        .find({"user_id": current_user["_id"]})
        .sort("week_start", -1)
        .limit(8)
        .to_list(length=8)
    )
    return {
        "summary": dash["summary"],
        "fitness_goal": dash["fitness_goal"],
        "recent_completions": dash["recent_completions"],
        "weekly_trends": [serialize_doc(w) for w in reversed(weekly_docs)],
    }


@router.put("/goals")
async def update_fitness_goals(
    payload: FitnessGoalUpdateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    doc = {
        "user_id": current_user["_id"],
        "goal_type": payload.goal_type,
        "experience_level": payload.experience_level,
        "preferred_days_per_week": payload.preferred_days_per_week,
        "session_duration_min": payload.session_duration_min,
        "available_equipment": payload.available_equipment,
        "updated_at": now,
    }
    await db[Collections.FITNESS_GOALS].update_one(
        {"user_id": current_user["_id"]},
        {"$set": doc, "$setOnInsert": {"created_at": now}},
        upsert=True,
    )
    saved = await db[Collections.FITNESS_GOALS].find_one({"user_id": current_user["_id"]})
    return {"message": "Fitness goal saved.", "fitness_goal": serialize_doc(saved)}


@router.post("/personalized-plan")
async def personalized_workout_plan(
    payload: PersonalizedPlanRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    return await generate_personalized_plan(
        db=db,
        user_id=current_user["_id"],
        goal_type=payload.goal_type,
        experience_level=payload.experience_level,
        days_per_week=payload.days_per_week,
        available_equipment=payload.available_equipment,
        activate=payload.activate,
    )


@router.post("/form-analysis")
async def analyze_exercise_form(
    payload: FormAnalysisRequest,
    current_user: dict = Depends(get_current_user),
) -> dict[str, Any]:
    """Evaluate pose landmarks in-memory against movement heuristics. Never saves raw video."""
    return evaluate_exercise_form(
        exercise_key=payload.exercise_key,
        raw_landmarks=payload.landmarks,
        min_confidence=payload.min_confidence,
    )
