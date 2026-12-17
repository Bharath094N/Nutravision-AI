"""Centralized Fitness, Weekly Workout Schedule, Session Lifecycle & Personalized Planner Service."""

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.database.collections import Collections
from app.models.common import serialize_doc, slugify, today_utc_str, utc_now

DAYS_OF_WEEK = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
DAY_LABELS = {d: d.capitalize() for d in DAYS_OF_WEEK}

DIFFICULTY_METS = {
    "beginner": 4.0,
    "intermediate": 5.8,
    "advanced": 7.5,
}


def current_week_bounds_utc(now: datetime | None = None) -> tuple[str, str, int]:
    """Return (monday_date_str, sunday_date_str, today_day_index 0..6)."""
    ref = now or utc_now()
    idx = ref.weekday()  # 0=Mon .. 6=Sun
    monday = (ref - timedelta(days=idx)).strftime("%Y-%m-%d")
    sunday = (ref + timedelta(days=(6 - idx))).strftime("%Y-%m-%d")
    return monday, sunday, idx


async def _hydrate_exercises_map(db: AsyncDatabase, exercise_ids: list[ObjectId]) -> dict[str, dict[str, Any]]:
    if not exercise_ids:
        return {}
    unique_ids = list({eid for eid in exercise_ids})
    ex_docs = await db[Collections.EXERCISES].find({"_id": {"$in": unique_ids}}).to_list(length=200)
    anim_ids = [e["animation_id"] for e in ex_docs if e.get("animation_id")]
    media_ids: list[ObjectId] = []
    for e in ex_docs:
        media_ids.extend(e.get("media_ids", []) or [])

    async def _empty_list() -> list:
        return []

    anims, medias = await asyncio.gather(
        db[Collections.EXERCISE_ANIMATIONS].find({"_id": {"$in": anim_ids}}).to_list(length=200)
        if anim_ids
        else _empty_list(),
        db[Collections.EXERCISE_MEDIA].find({"_id": {"$in": media_ids}}).to_list(length=300)
        if media_ids
        else _empty_list(),
    )
    anim_map = {str(a["_id"]): serialize_doc(a) for a in anims}
    media_map: dict[str, dict[str, Any]] = {}
    for m in medias:
        sdoc = serialize_doc(m)
        sdoc["url"] = f"/api/v1/fitness/media/{sdoc['id']}"
        media_map[sdoc["id"]] = sdoc

    out: dict[str, dict[str, Any]] = {}
    for e in ex_docs:
        se = serialize_doc(e)
        aid = se.get("animation_id")
        if aid and aid in anim_map:
            se["animation"] = anim_map[aid]
        elif se.get("animation_clip_key"):
            se["animation"] = {
                "clip_key": se["animation_clip_key"],
                "source_type": "procedural_rig",
                "status": "active",
                "default_camera_view": "front",
                "muscle_highlights": se.get("muscle_groups", []),
            }
        else:
            se["animation"] = {
                "clip_key": "idle_placeholder",
                "source_type": "procedural_rig",
                "status": "placeholder",
                "default_camera_view": "front",
                "muscle_highlights": se.get("muscle_groups", []),
            }
        se["media"] = [media_map[mid] for mid in (se.get("media_ids") or []) if mid in media_map]
        out[se["id"]] = se
    return out


async def get_active_plan_for_user(db: AsyncDatabase, user_id: ObjectId) -> tuple[dict[str, Any] | None, str]:
    """Return (workout_plan_doc, assignment_source: 'admin_assigned' | 'personalized' | 'global_published' | 'none')."""
    # Check active explicit assignment (admin assignment or explicitly activated personalized plan)
    assignments = (
        await db[Collections.USER_WORKOUT_ASSIGNMENTS]
        .find({"user_id": user_id, "is_active": True})
        .sort("assigned_at", -1)
        .to_list(length=5)
    )
    for asn in assignments:
        plan = await db[Collections.WORKOUT_PLANS].find_one({"_id": asn["plan_id"], "is_published": True})
        if plan:
            src = asn.get("assignment_source", "admin_assigned")
            return plan, src

    # Fallback: latest published global admin plan (not user-private personalized plan)
    global_plan = (
        await db[Collections.WORKOUT_PLANS]
        .find({"is_published": True, "is_personalized": {"$ne": True}})
        .sort([("is_default", -1), ("published_at", -1), ("updated_at", -1)])
        .limit(1)
        .to_list(length=1)
    )
    if global_plan:
        return global_plan[0], "global_published"
    return None, "none"


async def hydrate_plan_schedule(db: AsyncDatabase, plan: dict[str, Any]) -> list[dict[str, Any]]:
    """Load Monday..Sunday weekly schedules and ordered hydrated exercises for a workout plan."""
    pid = plan["_id"]
    scheds, we_docs = await asyncio.gather(
        db[Collections.WEEKLY_WORKOUT_SCHEDULES].find({"plan_id": pid}).sort("day_index", 1).to_list(length=10),
        db[Collections.WORKOUT_EXERCISES].find({"plan_id": pid}).sort("order_index", 1).to_list(length=250),
    )
    ex_map = await _hydrate_exercises_map(db, [w["exercise_id"] for w in we_docs])

    by_sched: dict[str, list[dict[str, Any]]] = {}
    for w in we_docs:
        sw = serialize_doc(w)
        sw["exercise"] = ex_map.get(str(w["exercise_id"]))
        by_sched.setdefault(str(w["schedule_id"]), []).append(sw)

    sched_by_day = {s["day_of_week"]: s for s in scheds}
    days_out: list[dict[str, Any]] = []
    for idx, day_name in enumerate(DAYS_OF_WEEK):
        sdoc = sched_by_day.get(day_name)
        if not sdoc:
            days_out.append(
                {
                    "id": None,
                    "day_of_week": day_name,
                    "day_index": idx,
                    "day_label": DAY_LABELS[day_name],
                    "title": "Rest & Recovery",
                    "focus_area": "Recovery",
                    "is_rest_day": True,
                    "warmup_notes": "",
                    "cooldown_notes": "",
                    "estimated_duration_min": 0,
                    "estimated_calories_burned": 0,
                    "exercises": [],
                }
            )
            continue
        ss = serialize_doc(sdoc)
        items = by_sched.get(ss["id"], [])
        ss["day_label"] = DAY_LABELS[day_name]
        ss["exercises"] = items
        days_out.append(ss)
    return days_out


async def get_weekly_workout_schedule(db: AsyncDatabase, user_id: ObjectId) -> dict[str, Any]:
    """Return the user's complete Monday-Sunday workout schedule with weekly completion annotations."""
    plan, source = await get_active_plan_for_user(db, user_id)
    monday_str, sunday_str, today_idx = current_week_bounds_utc()

    if not plan:
        return {
            "has_plan": False,
            "assignment_source": "none",
            "plan": None,
            "week_start": monday_str,
            "week_end": sunday_str,
            "today_day_of_week": DAYS_OF_WEEK[today_idx],
            "days": [
                {
                    "day_of_week": d,
                    "day_index": idx,
                    "day_label": DAY_LABELS[d],
                    "title": "No workout scheduled yet",
                    "is_rest_day": True,
                    "exercises": [],
                    "week_session_status": "none",
                }
                for idx, d in enumerate(DAYS_OF_WEEK)
            ],
        }

    days = await hydrate_plan_schedule(db, plan)
    week_sessions = await db[Collections.DAILY_WORKOUT_SESSIONS].find(
        {"user_id": user_id, "date_str": {"$gte": monday_str, "$lte": sunday_str}}
    ).to_list(length=50)

    by_day_session: dict[str, dict[str, Any]] = {}
    for sess in week_sessions:
        dow = sess.get("day_of_week")
        if dow:
            prev = by_day_session.get(dow)
            if not prev or sess.get("status") == "completed":
                by_day_session[dow] = serialize_doc(sess)

    for d in days:
        sess = by_day_session.get(d["day_of_week"])
        d["is_today"] = d["day_index"] == today_idx
        d["week_session"] = sess
        d["week_session_status"] = sess["status"] if sess else ("rest" if d.get("is_rest_day") else "scheduled")

    return {
        "has_plan": True,
        "assignment_source": source,
        "plan": serialize_doc(plan),
        "week_start": monday_str,
        "week_end": sunday_str,
        "today_day_of_week": DAYS_OF_WEEK[today_idx],
        "days": days,
    }


async def get_fitness_dashboard(db: AsyncDatabase, user_id: ObjectId) -> dict[str, Any]:
    """Aggregate complete user fitness dashboard: today's workout, streak, weekly progress, goals."""
    monday_str, sunday_str, today_idx = current_week_bounds_utc()
    today_str = today_utc_str()

    weekly, completions_week, all_completions, goals, active_sessions = await asyncio.gather(
        get_weekly_workout_schedule(db, user_id),
        db[Collections.WORKOUT_COMPLETIONS].find(
            {"user_id": user_id, "date_str": {"$gte": monday_str, "$lte": sunday_str}}
        ).to_list(length=100),
        db[Collections.WORKOUT_COMPLETIONS].find({"user_id": user_id}).sort("date_str", -1).limit(60).to_list(length=60),
        db[Collections.FITNESS_GOALS].find_one({"user_id": user_id}),
        db[Collections.DAILY_WORKOUT_SESSIONS].find(
            {"user_id": user_id, "date_str": today_str, "status": {"$in": ["in_progress", "paused"]}}
        ).limit(1).to_list(length=1),
    )

    days = weekly["days"]
    today_workout = days[today_idx] if today_idx < len(days) else None
    upcoming_workout = next(
        (d for d in days[today_idx + 1 :] if not d.get("is_rest_day") and d.get("exercises")),
        None,
    )

    scheduled_workout_days = [d for d in days if not d.get("is_rest_day") and len(d.get("exercises", [])) > 0]
    completed_days_set = {c.get("day_of_week") for c in completions_week if c.get("day_of_week")}
    completed_count_week = len(completions_week)
    scheduled_count = len(scheduled_workout_days)

    completion_pct = round(
        min(100.0, (len(completed_days_set) / scheduled_count) * 100.0), 1
    ) if scheduled_count > 0 else 0.0

    # Missed = earlier days this week (day_index < today_idx) that had scheduled workouts and no completion
    missed_workouts = [
        d["day_label"]
        for d in scheduled_workout_days
        if d["day_index"] < today_idx
        and d["day_of_week"] not in completed_days_set
        and d.get("week_session_status") != "completed"
    ]

    # Calculate consecutive active completion streak ending today or yesterday
    completion_dates = sorted({c["date_str"] for c in all_completions}, reverse=True)
    streak_days = 0
    if completion_dates:
        cursor = utc_now().date()
        date_set = set(completion_dates)
        if cursor.strftime("%Y-%m-%d") not in date_set:
            cursor = cursor - timedelta(days=1)
        while cursor.strftime("%Y-%m-%d") in date_set:
            streak_days += 1
            cursor = cursor - timedelta(days=1)

    total_minutes_week = round(sum(float(c.get("duration_min", 0)) for c in completions_week), 1)
    calories_burned_week = round(sum(float(c.get("estimated_calories_burned", 0)) for c in completions_week), 1)
    calories_burned_today = round(
        sum(float(c.get("estimated_calories_burned", 0)) for c in completions_week if c.get("date_str") == today_str),
        1,
    )

    return {
        "has_plan": weekly["has_plan"],
        "assignment_source": weekly["assignment_source"],
        "plan": weekly["plan"],
        "today_date": today_str,
        "today_day_of_week": weekly["today_day_of_week"],
        "today_workout": today_workout,
        "upcoming_workout": upcoming_workout,
        "active_session": serialize_doc(active_sessions[0]) if active_sessions else None,
        "weekly_schedule": days,
        "summary": {
            "completed_workouts_week": completed_count_week,
            "scheduled_workouts_week": scheduled_count,
            "missed_workouts_count": len(missed_workouts),
            "missed_days": missed_workouts,
            "completion_percentage": completion_pct,
            "streak_days": streak_days,
            "total_duration_min_week": total_minutes_week,
            "estimated_calories_burned_week": calories_burned_week,
            "estimated_calories_burned_today": calories_burned_today,
            "total_lifetime_completions": len(all_completions),
            "calorie_note": "Estimated workout energy expenditure is displayed separately and does not alter food intake logs.",
        },
        "fitness_goal": serialize_doc(goals) if goals else None,
        "recent_completions": [serialize_doc(c) for c in all_completions[:10]],
    }


def estimate_workout_calories(duration_min: float, difficulty: str = "intermediate", weight_kg: float = 70.0) -> float:
    """Estimate energy burned conservatively using standard MET formula: MET * weight_kg * hours."""
    met = DIFFICULTY_METS.get(difficulty, 5.2)
    return round(max(5.0, met * max(40.0, weight_kg) * (max(1.0, duration_min) / 60.0)), 1)


async def generate_personalized_plan(
    db: AsyncDatabase,
    user_id: ObjectId,
    goal_type: str = "general_fitness",
    experience_level: str = "beginner",
    days_per_week: int = 5,
    available_equipment: list[str] | None = None,
    activate: bool = False,
) -> dict[str, Any]:
    """Generate a safe, recovery-balanced 7-day plan from real catalog exercises.

    Never overwrites an admin-assigned plan silently; surfaces `replaces_admin_plan`
    warning if `activate=True` when the user already holds an active admin assignment.
    """
    existing_admin_asn = await db[Collections.USER_WORKOUT_ASSIGNMENTS].find_one(
        {"user_id": user_id, "is_active": True, "assignment_source": "admin_assigned"}
    )

    eq_filter = available_equipment or ["bodyweight", "dumbbells", "none"]
    diff_allowed = ["beginner"] if experience_level == "beginner" else (
        ["beginner", "intermediate"] if experience_level == "intermediate" else ["beginner", "intermediate", "advanced"]
    )
    exercises = await db[Collections.EXERCISES].find(
        {"is_published": True, "difficulty": {"$in": diff_allowed}}
    ).to_list(length=100)
    if not exercises:
        exercises = await db[Collections.EXERCISES].find({"is_published": True}).to_list(length=100)

    # Filter mildly for equipment preference while keeping bodyweight fallbacks
    preferred = [
        e for e in exercises
        if (e.get("equipment", "bodyweight").lower() in [x.lower() for x in eq_filter] or e.get("equipment", "").lower() in ("bodyweight", "none"))
    ] or exercises

    def pick_by_focus(keywords: list[str], limit: int = 3) -> list[dict[str, Any]]:
        matched = [
            e for e in preferred
            if any(k in " ".join(e.get("muscle_groups", []) + [e.get("category", ""), e.get("name", "")]).lower() for k in keywords)
        ]
        if len(matched) < limit:
            extras = [e for e in preferred if e not in matched]
            matched.extend(extras[: limit - len(matched)])
        return matched[:limit]

    days_per_week = max(2, min(6, days_per_week))  # Always include >= 1 recovery/rest day
    templates = [
        ("monday", "Upper Body Push & Core", "Chest, Shoulders, Core", ["chest", "triceps", "push", "shoulder"]),
        ("tuesday", "Lower Body Strength", "Quads, Glutes, Hamstrings", ["legs", "quads", "glutes", "squat", "lunge"]),
        ("wednesday", "Cardio & Metabolic Conditioning", "Full Body Cardio", ["cardio", "burpee", "jumping", "climber"]),
        ("thursday", "Upper Body Pull & Posture", "Back, Biceps, Spine", ["back", "bicep", "deadlift", "curl"]),
        ("friday", "Core Stability & Full Body", "Abs, Balance, Strength", ["core", "plank", "crunch", "squat"]),
        ("saturday", "Functional Strength Mix", "Full Body Endurance", ["full", "lunge", "press", "push"]),
        ("sunday", "Recovery & Mobility Stretching", "Recovery & Flexibility", ["stretch", "yoga", "mobility", "recovery"]),
    ]

    sets_default = 3 if experience_level == "beginner" else 4
    reps_default = "10-12" if goal_type in ("strength", "muscle_development") else "12-15"
    rest_default = 60 if experience_level == "beginner" else 45

    preview_days: list[dict[str, Any]] = []
    active_assigned = 0
    for idx, (dow, title, focus, kws) in enumerate(templates):
        is_recovery = dow == "sunday" or active_assigned >= days_per_week
        if dow == "sunday":
            chosen = pick_by_focus(["stretch", "yoga", "mobility"], limit=2)
            day_title = title
            is_rest_day = False if goal_type in ("flexibility", "mobility") else True
        elif not is_recovery:
            chosen = pick_by_focus(kws, limit=3)
            active_assigned += 1
            day_title = title
            is_rest_day = False
        else:
            chosen = []
            day_title = "Rest & Active Recovery"
            is_rest_day = True

        preview_days.append(
            {
                "day_of_week": dow,
                "day_index": idx,
                "title": day_title,
                "focus_area": focus,
                "is_rest_day": is_rest_day,
                "estimated_duration_min": 0 if (is_rest_day and not chosen) else len(chosen) * 10 + 10,
                "exercises": [
                    {
                        "exercise_id": str(e["_id"]),
                        "name": e["name"],
                        "sets": 2 if dow == "sunday" else sets_default,
                        "reps": "30-45 sec" if "plank" in e["name"].lower() or "stretch" in e["name"].lower() else reps_default,
                        "rest_seconds": rest_default,
                        "order_index": ei,
                    }
                    for ei, e in enumerate(chosen)
                ],
            }
        )

    plan_doc: dict[str, Any] | None = None
    if activate:
        now = utc_now()
        pid = ObjectId()
        title_str = f"Personalized {goal_type.replace('_', ' ').title()} Plan ({experience_level.title()})"
        plan_doc = {
            "_id": pid,
            "title": title_str,
            "slug": f"{slugify(title_str)}-{str(pid)[-6:]}",
            "description": f"User-activated {days_per_week}-day personalized plan targeting {goal_type.replace('_', ' ')}.",
            "goal_type": goal_type,
            "difficulty": experience_level,
            "duration_weeks": 4,
            "is_published": True,
            "is_default": False,
            "is_personalized": True,
            "owner_user_id": user_id,
            "published_at": now,
            "created_at": now,
            "updated_at": now,
        }
        await db[Collections.WORKOUT_PLANS].insert_one(plan_doc)

        for d in preview_days:
            sid = ObjectId()
            await db[Collections.WEEKLY_WORKOUT_SCHEDULES].insert_one(
                {
                    "_id": sid,
                    "plan_id": pid,
                    "day_of_week": d["day_of_week"],
                    "day_index": d["day_index"],
                    "title": d["title"],
                    "focus_area": d["focus_area"],
                    "is_rest_day": d["is_rest_day"],
                    "warmup_notes": "5 min brisk march, arm circles, and dynamic hip openers.",
                    "cooldown_notes": "5 min gentle breathing and static stretching.",
                    "estimated_duration_min": d["estimated_duration_min"],
                    "estimated_calories_burned": estimate_workout_calories(d["estimated_duration_min"], experience_level),
                    "created_at": now,
                }
            )
            for item in d["exercises"]:
                await db[Collections.WORKOUT_EXERCISES].insert_one(
                    {
                        "_id": ObjectId(),
                        "plan_id": pid,
                        "schedule_id": sid,
                        "exercise_id": ObjectId(item["exercise_id"]),
                        "sets": item["sets"],
                        "reps": item["reps"],
                        "rest_seconds": item["rest_seconds"],
                        "order_index": item["order_index"],
                        "notes": "",
                        "section": "main",
                        "created_at": now,
                    }
                )

        # Deactivate prior assignments only upon explicit user activation
        await db[Collections.USER_WORKOUT_ASSIGNMENTS].update_many(
            {"user_id": user_id, "is_active": True},
            {"$set": {"is_active": False, "updated_at": now}},
        )
        await db[Collections.USER_WORKOUT_ASSIGNMENTS].insert_one(
            {
                "_id": ObjectId(),
                "user_id": user_id,
                "plan_id": pid,
                "assignment_source": "personalized",
                "is_active": True,
                "assigned_at": now,
                "updated_at": now,
            }
        )

    return {
        "activated": activate,
        "replaces_admin_plan": bool(existing_admin_asn),
        "notice": (
            "Activating this personalized schedule replaced your active coach-assigned plan."
            if activate and existing_admin_asn
            else (
                "You currently have an active admin-assigned plan; previewing personalized schedule without replacing it."
                if existing_admin_asn and not activate
                else "Personalized weekly plan ready."
            )
        ),
        "plan": serialize_doc(plan_doc) if plan_doc else None,
        "days": preview_days,
    }
