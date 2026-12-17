"""Idempotent seed helpers for Exercise Library, 3D Humanoid Animations, Categories, and Default Weekly Plan."""

import asyncio
from typing import Any

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.core.config import get_settings
from app.database.collections import Collections
from app.database.mongodb import MongoDBManager
from app.database.schema_init import ensure_collections_and_indexes
from app.models.common import slugify, utc_now
from app.services.fitness_service import estimate_workout_calories

EXERCISE_CATEGORIES = [
    {"name": "Chest & Push", "slug": "chest-push", "icon": "flame", "description": "Horizontal & vertical pressing movements."},
    {"name": "Legs & Glutes", "slug": "legs-glutes", "icon": "footprints", "description": "Lower-body strength and stability drills."},
    {"name": "Core & Abs", "slug": "core-abs", "icon": "shield", "description": "Spinal stability and trunk endurance."},
    {"name": "Cardio & HIIT", "slug": "cardio-hiit", "icon": "zap", "description": "Heart-rate elevating conditioning workouts."},
    {"name": "Back & Arms", "slug": "back-arms", "icon": "dumbbell", "description": "Pulling, biceps, and shoulder stability."},
    {"name": "Recovery & Mobility", "slug": "recovery-mobility", "icon": "sparkles", "description": "Gentle stretching and yoga-inspired mobility."},
]

SEED_EXERCISES: list[dict[str, Any]] = [
    {
        "name": "Push-Ups",
        "category": "Chest & Push",
        "muscle_groups": ["Chest", "Triceps", "Front Deltoids", "Core"],
        "difficulty": "beginner",
        "equipment": "bodyweight",
        "clip_key": "push_ups",
        "camera_view": "side",
        "calories_per_10_min": 70.0,
        "instructions": [
            "Start in a high plank with hands slightly wider than shoulders.",
            "Lower your chest smoothly toward the floor with elbows at ~45 degrees.",
            "Press evenly through your palms to return cleanly to the top.",
        ],
        "posture_cues": ["Keep a straight neutral line from head through heels.", "Brace abs and glutes throughout."],
        "breathing_guidance": "Inhale on the descent; exhale powerfully as you press upward.",
        "common_mistakes": ["Sagging hips", "Flaring elbows straight out at 90 degrees", "Half repetitions"],
        "safety_tips": ["Elevate hands on a bench or drop knees if lower back arches."],
    },
    {
        "name": "Bodyweight Squats",
        "category": "Legs & Glutes",
        "muscle_groups": ["Quadriceps", "Glutes", "Hamstrings", "Core"],
        "difficulty": "beginner",
        "equipment": "bodyweight",
        "clip_key": "squats",
        "camera_view": "three_quarter",
        "calories_per_10_min": 65.0,
        "instructions": [
            "Stand with feet shoulder-width apart and toes turned slightly outward.",
            "Sit hips back and bend knees cleanly until thighs approach parallel.",
            "Drive through mid-foot and heels to stand tall.",
        ],
        "posture_cues": ["Keep chest lifted and neutral spine.", "Track knees directly over second/third toes."],
        "breathing_guidance": "Inhale as you descend; exhale on the drive back up.",
        "common_mistakes": ["Knees caving inward", "Heels lifting off the floor", "Excessive forward spinal rounding"],
        "safety_tips": ["Limit depth to a comfortable pain-free range if knees feel tight."],
    },
    {
        "name": "Alternating Lunges",
        "category": "Legs & Glutes",
        "muscle_groups": ["Quadriceps", "Glutes", "Hip Flexors"],
        "difficulty": "beginner",
        "equipment": "bodyweight",
        "clip_key": "lunges",
        "camera_view": "side",
        "calories_per_10_min": 68.0,
        "instructions": [
            "Stand tall and step one foot forward two to three feet.",
            "Lower both knees gently toward 90 degrees while keeping torso upright.",
            "Push back cleanly off the front heel and alternate sides.",
        ],
        "posture_cues": ["Maintain hip-width lateral stance like train tracks, not a tightrope."],
        "breathing_guidance": "Inhale stepping down; exhale returning upright.",
        "common_mistakes": ["Front knee collapsing inward", "Slamming back knee into floor"],
        "safety_tips": ["Use reverse lunges if forward deceleration stresses your knees."],
    },
    {
        "name": "Forearm Plank",
        "category": "Core & Abs",
        "muscle_groups": ["Abs", "Transverse Abdominis", "Lower Back", "Shoulders"],
        "difficulty": "beginner",
        "equipment": "bodyweight",
        "clip_key": "planks",
        "camera_view": "side",
        "calories_per_10_min": 45.0,
        "instructions": [
            "Place forearms on the mat with elbows stacked directly beneath shoulders.",
            "Extend legs behind you and lift hips into a neutral horizontal line.",
            "Hold tension evenly without holding your breath.",
        ],
        "posture_cues": ["Tuck pelvis gently to keep lower back flat.", "Look down between wrists."],
        "breathing_guidance": "Take calm, steady diaphragmatic breaths throughout the hold.",
        "common_mistakes": ["Hips sagging low", "Pike-hiking hips high", "Shrugging shoulders toward ears"],
        "safety_tips": ["Stop the set if lower back discomfort replaces abdominal tension."],
    },
    {
        "name": "Jumping Jacks",
        "category": "Cardio & HIIT",
        "muscle_groups": ["Calves", "Shoulders", "Cardio Conditioning"],
        "difficulty": "beginner",
        "equipment": "bodyweight",
        "clip_key": "jumping_jacks",
        "camera_view": "front",
        "calories_per_10_min": 95.0,
        "instructions": [
            "Stand tall with feet together and arms resting at your sides.",
            "Jump feet out wide while sweeping arms overhead rhythmically.",
            "Land softly on the balls of your feet and return smoothly.",
        ],
        "posture_cues": ["Soften knees on landing to absorb impact."],
        "breathing_guidance": "Maintain an easy rhythmic inhale-exhale cadence every 1-2 reps.",
        "common_mistakes": ["Heavy heel landings", "Locking knees stiff"],
        "safety_tips": ["Perform low-impact step-out jacks on joint recovery days."],
    },
    {
        "name": "Burpees",
        "category": "Cardio & HIIT",
        "muscle_groups": ["Full Body", "Chest", "Quadriceps", "Cardio Conditioning"],
        "difficulty": "intermediate",
        "equipment": "bodyweight",
        "clip_key": "burpees",
        "camera_view": "three_quarter",
        "calories_per_10_min": 115.0,
        "instructions": [
            "Squat down and place hands firmly shoulder-width on the floor.",
            "Step or hop feet back into a plank position cleanly.",
            "Return feet forward toward hands and finish with a tall reach or vertical hop.",
        ],
        "posture_cues": ["Brace core as feet hit plank to prevent lower-back dip."],
        "breathing_guidance": "Exhale jumping back and again jumping upright.",
        "common_mistakes": ["Skipping core brace in plank", "Landing hard on flat feet"],
        "safety_tips": ["Step back one foot at a time for a controlled low-impact option."],
    },
    {
        "name": "Dumbbell Bicep Curls",
        "category": "Back & Arms",
        "muscle_groups": ["Biceps", "Forearms"],
        "difficulty": "beginner",
        "equipment": "dumbbells",
        "clip_key": "bicep_curls",
        "camera_view": "front",
        "calories_per_10_min": 50.0,
        "instructions": [
            "Stand tall holding dumbbells at your sides with palms facing forward.",
            "Keep upper arms quiet while curling weights smoothly toward shoulders.",
            "Lower under 2-second control until elbows nearly extend.",
        ],
        "posture_cues": ["Pin elbows gently near ribcage without swinging torso."],
        "breathing_guidance": "Exhale curling upward; inhale lowering slowly.",
        "common_mistakes": ["Using lower-back momentum", "Halfway lowering at the bottom"],
        "safety_tips": ["Use lighter weights before sacrificing clean elbow control."],
    },
    {
        "name": "Overhead Shoulder Press",
        "category": "Chest & Push",
        "muscle_groups": ["Shoulders", "Triceps", "Upper Chest", "Core"],
        "difficulty": "intermediate",
        "equipment": "dumbbells",
        "clip_key": "shoulder_press",
        "camera_view": "front",
        "calories_per_10_min": 60.0,
        "instructions": [
            "Rack weights at shoulder level with palms forward and forearms vertical.",
            "Brace glutes and abs, then press weights smoothly overhead.",
            "Lower cleanly back to collar height under control.",
        ],
        "posture_cues": ["Avoid flaring ribs or leaning lower back backward."],
        "breathing_guidance": "Exhale while pressing overhead; inhale on the controlled descent.",
        "common_mistakes": ["Excessive lumbar arch", "Pressing weights far forward instead of over ears"],
        "safety_tips": ["Perform seated with back support if shoulder mobility is limited."],
    },
    {
        "name": "Dumbbell Bench Press",
        "category": "Chest & Push",
        "muscle_groups": ["Chest", "Triceps", "Front Deltoids"],
        "difficulty": "intermediate",
        "equipment": "dumbbells",
        "clip_key": "bench_press",
        "camera_view": "side",
        "calories_per_10_min": 62.0,
        "instructions": [
            "Lie back with feet planted and shoulder blades tucked gently underneath.",
            "Lower dumbbells outside mid-chest with elbows tucked ~45 degrees.",
            "Press smoothly upward until arms extend cleanly above chest.",
        ],
        "posture_cues": ["Keep wrists stacked vertically over elbows."],
        "breathing_guidance": "Inhale lowering dumbbells; exhale driving them up.",
        "common_mistakes": ["Flaring elbows straight out at shoulder line", "Feet lifting off the floor"],
        "safety_tips": ["Can be done as a Dumbbell Floor Press if no bench is available."],
    },
    {
        "name": "Bicycle Crunches",
        "category": "Core & Abs",
        "muscle_groups": ["Obliques", "Abs"],
        "difficulty": "beginner",
        "equipment": "bodyweight",
        "clip_key": "crunches",
        "camera_view": "three_quarter",
        "calories_per_10_min": 55.0,
        "instructions": [
            "Lie supine with lower back pressed softly into the mat and hands behind temples.",
            "Rotate upper ribcage across toward the opposite knee while extending the other leg.",
            "Alternate sides deliberately without pulling on your neck.",
        ],
        "posture_cues": ["Lead rotation with the shoulder, not the elbow."],
        "breathing_guidance": "Exhale gently on each controlled crunch rotation.",
        "common_mistakes": ["Tugging neck forward with fingers", "Rushing momentum instead of core tension"],
        "safety_tips": ["Raise extended leg slightly higher if lower back lifts off mat."],
    },
    {
        "name": "Mountain Climbers",
        "category": "Cardio & HIIT",
        "muscle_groups": ["Core", "Hip Flexors", "Shoulders", "Cardio Conditioning"],
        "difficulty": "intermediate",
        "equipment": "bodyweight",
        "clip_key": "mountain_climbers",
        "camera_view": "side",
        "calories_per_10_min": 100.0,
        "instructions": [
            "Hold a crisp high-plank position with hands stacked below shoulders.",
            "Drive one knee smoothly toward your chest, then alternate legs cleanly.",
            "Keep hips steady and flat throughout.",
        ],
        "posture_cues": ["Avoid bouncing hips high on each knee switch."],
        "breathing_guidance": "Keep quick rhythmic breaths synced to alternating steps.",
        "common_mistakes": ["Piking hips high", "Hands drifting forward of shoulders"],
        "safety_tips": ["Slow down tempo into controlled alternating knee drives for deeper core focus."],
    },
    {
        "name": "Romanian Deadlifts",
        "category": "Back & Arms",
        "muscle_groups": ["Hamstrings", "Glutes", "Posterior Chain", "Lower Back"],
        "difficulty": "intermediate",
        "equipment": "dumbbells",
        "clip_key": "deadlifts",
        "camera_view": "side",
        "calories_per_10_min": 68.0,
        "instructions": [
            "Stand hip-width holding dumbbells softly in front of thighs.",
            "Soften knees slightly and hinge hips straight backward keeping spine long.",
            "Once hamstrings feel a firm stretch around mid-shin, squeeze glutes to stand tall.",
        ],
        "posture_cues": ["Keep weights brushing close along thighs and shins.", "Neck neutral with torso."],
        "breathing_guidance": "Inhale cleanly on the hip hinge; exhale snapping upright.",
        "common_mistakes": ["Rounding upper or lower back", "Turning hinge into a squat"],
        "safety_tips": ["Stop depth as soon as hips stop traveling backward cleanly."],
    },
    {
        "name": "Dynamic Mobility Stretching",
        "category": "Recovery & Mobility",
        "muscle_groups": ["Shoulders", "Hips", "Thoracic Spine", "Calves"],
        "difficulty": "beginner",
        "equipment": "none",
        "clip_key": "stretching",
        "camera_view": "front",
        "calories_per_10_min": 30.0,
        "instructions": [
            "Stand tall and flow through gentle overhead reaches and lateral side stretches.",
            "Follow with controlled hip circles and gentle forward hamstring sweeps.",
            "Move smoothly within a comfortable pain-free range.",
        ],
        "posture_cues": ["Relax shoulders downward away from your ears."],
        "breathing_guidance": "Slow 4-second nasal inhales paired with 4-6 second relaxing exhales.",
        "common_mistakes": ["Bouncing aggressively at end range"],
        "safety_tips": ["Ease back immediately from any sharp joint pinching."],
    },
    {
        "name": "Sun Salutation Flow",
        "category": "Recovery & Mobility",
        "muscle_groups": ["Spine", "Shoulders", "Hamstrings", "Hip Flexors"],
        "difficulty": "beginner",
        "equipment": "none",
        "clip_key": "yoga_recovery",
        "camera_view": "three_quarter",
        "calories_per_10_min": 32.0,
        "instructions": [
            "Inhale sweeping arms overhead into an upward salute.",
            "Exhale into a gentle knee-soft forward fold, then transition smoothly back to upright posture.",
            "Repeat slowly for calm recovery and active circulation.",
        ],
        "posture_cues": ["Bend knees generously during forward folds to protect lower back."],
        "breathing_guidance": "Link every upward extension with an inhale and fold with an exhale.",
        "common_mistakes": ["Forcing straight knees when hamstrings are tight"],
        "safety_tips": ["Keep movements unhurried; ideal for Sunday active recovery."],
    },
]


async def seed_fitness_into_db(db: AsyncDatabase) -> tuple[int, int]:
    """Idempotently seed exercise categories, 14 exercises + animations, and default weekly plan."""
    now = utc_now()

    for cat in EXERCISE_CATEGORIES:
        await db[Collections.EXERCISE_CATEGORIES].update_one(
            {"slug": cat["slug"]},
            {"$setOnInsert": {"_id": ObjectId(), **cat, "is_active": True, "created_at": now}},
            upsert=True,
        )

    ex_by_clip: dict[str, dict[str, Any]] = {}
    for ex_def in SEED_EXERCISES:
        existing = await db[Collections.EXERCISES].find_one({"animation_clip_key": ex_def["clip_key"], "name": ex_def["name"]})
        if existing:
            ex_by_clip[ex_def["clip_key"]] = existing
            continue

        anim_id = ObjectId()
        await db[Collections.EXERCISE_ANIMATIONS].insert_one(
            {
                "_id": anim_id,
                "name": f"{ex_def['name']} 3D Form Clip",
                "clip_key": ex_def["clip_key"],
                "source_type": "procedural_rig",
                "status": "active",
                "model_media_id": None,
                "default_camera_view": ex_def["camera_view"],
                "muscle_highlights": ex_def["muscle_groups"],
                "notes": "Built-in articulated skeletal humanoid demonstration clip.",
                "created_at": now,
                "updated_at": now,
            }
        )

        eid = ObjectId()
        doc = {
            "_id": eid,
            "name": ex_def["name"],
            "slug": f"{slugify(ex_def['name'])}-{str(eid)[-6:]}",
            "category": ex_def["category"],
            "muscle_groups": ex_def["muscle_groups"],
            "difficulty": ex_def["difficulty"],
            "equipment": ex_def["equipment"],
            "instructions": ex_def["instructions"],
            "posture_cues": ex_def["posture_cues"],
            "breathing_guidance": ex_def["breathing_guidance"],
            "common_mistakes": ex_def["common_mistakes"],
            "safety_tips": ex_def["safety_tips"],
            "animation_clip_key": ex_def["clip_key"],
            "animation_id": anim_id,
            "media_ids": [],
            "calories_per_10_min": ex_def["calories_per_10_min"],
            "is_published": True,
            "created_by": None,
            "created_at": now,
            "updated_at": now,
        }
        await db[Collections.EXERCISES].insert_one(doc)
        ex_by_clip[ex_def["clip_key"]] = doc

    # Default published 7-day Monday-Sunday Workout Plan
    existing_plan = await db[Collections.WORKOUT_PLANS].find_one({"is_default": True, "is_published": True})
    plans_seeded = 0
    if not existing_plan:
        pid = ObjectId()
        await db[Collections.WORKOUT_PLANS].insert_one(
            {
                "_id": pid,
                "title": "NutriVision Balanced Weekly Strength & Mobility Plan",
                "slug": f"nutrivision-balanced-weekly-{str(pid)[-6:]}",
                "description": "Balanced 7-day Monday-Sunday schedule pairing push, pull, legs, cardio, and active Sunday recovery.",
                "goal_type": "general_fitness",
                "difficulty": "beginner",
                "duration_weeks": 4,
                "is_published": True,
                "is_default": True,
                "is_personalized": False,
                "published_at": now,
                "created_by": None,
                "created_at": now,
                "updated_at": now,
            }
        )

        week_blueprint = [
            ("monday", 0, "Chest and Triceps", "Chest, Triceps, Front Delts", False, [("push_ups", 3, "10-12", 45), ("bench_press", 3, "10-12", 60), ("planks", 2, "30 sec", 45)]),
            ("tuesday", 1, "Back and Biceps", "Posterior Chain & Arms", False, [("deadlifts", 3, "10-12", 60), ("bicep_curls", 3, "12", 45), ("mountain_climbers", 2, "30 sec", 45)]),
            ("wednesday", 2, "Cardio and Core", "Metabolic Conditioning & Abs", False, [("jumping_jacks", 3, "45 sec", 30), ("burpees", 3, "8-10", 60), ("crunches", 3, "15", 40)]),
            ("thursday", 3, "Legs and Glutes", "Quads, Glutes, Stability", False, [("squats", 3, "12-15", 60), ("lunges", 3, "10 each leg", 60)]),
            ("friday", 4, "Shoulders and Abs", "Deltoids & Core Control", False, [("shoulder_press", 3, "10-12", 60), ("planks", 3, "35 sec", 45), ("mountain_climbers", 3, "30 sec", 40)]),
            ("saturday", 5, "Full Body Circuit", "Integrated Total Body", False, [("squats", 3, "12", 45), ("push_ups", 3, "10", 45), ("burpees", 2, "8", 60)]),
            ("sunday", 6, "Recovery and Stretching", "Active Mobility & Breathwork", True, [("stretching", 2, "60 sec", 20), ("yoga_recovery", 2, "60 sec", 20)]),
        ]

        for dow, idx, title, focus, is_rest, items in week_blueprint:
            sid = ObjectId()
            dur = 20 if is_rest else len(items) * 10 + 8
            await db[Collections.WEEKLY_WORKOUT_SCHEDULES].insert_one(
                {
                    "_id": sid,
                    "plan_id": pid,
                    "day_of_week": dow,
                    "day_index": idx,
                    "title": title,
                    "focus_area": focus,
                    "is_rest_day": is_rest,
                    "warmup_notes": "5 min brisk warm-up and joint circles.",
                    "cooldown_notes": "5 min static stretch + 350 ml water.",
                    "estimated_duration_min": dur,
                    "estimated_calories_burned": estimate_workout_calories(dur, "beginner"),
                    "created_at": now,
                }
            )
            for oi, (clip_key, sets, reps, rest_s) in enumerate(items):
                ex = ex_by_clip.get(clip_key)
                if not ex:
                    continue
                await db[Collections.WORKOUT_EXERCISES].insert_one(
                    {
                        "_id": ObjectId(),
                        "plan_id": pid,
                        "schedule_id": sid,
                        "exercise_id": ex["_id"],
                        "sets": sets,
                        "reps": reps,
                        "rest_seconds": rest_s,
                        "order_index": oi,
                        "section": "main",
                        "notes": "",
                        "created_at": now,
                    }
                )
        plans_seeded = 1

    return len(ex_by_clip), plans_seeded


async def seed_fitness_standalone() -> None:
    settings = get_settings()
    db = await MongoDBManager.connect(settings.MONGODB_URI, settings.MONGODB_DB_NAME)
    try:
        await ensure_collections_and_indexes(db, apply_coll_mod=False)
        ex_cnt, plan_cnt = await seed_fitness_into_db(db)
        print(f"Seeded Fitness module in '{settings.MONGODB_DB_NAME}': {ex_cnt} exercises, {plan_cnt} weekly plans.")
    finally:
        await MongoDBManager.close()
