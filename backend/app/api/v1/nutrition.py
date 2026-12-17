"""Daily nutrition dashboard, micronutrients, and canonical nutrient specs (/api/v1/nutrition)."""

import asyncio
from typing import Any

from fastapi import APIRouter, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import serialize_doc, today_utc_str
from app.nutrition.constants import (
    ALL_NUTRIENT_SPECS,
    MINERAL_CODES,
    NUTRIENT_SPEC_BY_CODE,
    VITAMIN_CODES,
)
from app.services.analytics_service import NON_DIAGNOSTIC_DISCLAIMER, generate_period_analytics
from app.services.daily_summary_service import recompute_daily_summary

router = APIRouter(prefix="/nutrition", tags=["Nutrition"])


@router.get("/nutrients")
async def list_nutrient_definitions(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    docs = await db[Collections.NUTRIENTS].find().sort("display_order", 1).to_list(length=100)
    if docs:
        return {"items": [serialize_doc(d) for d in docs]}
    return {"items": ALL_NUTRIENT_SPECS}


@router.get("/daily")
async def get_daily_nutrition_dashboard(
    date_str: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Complete User Dashboard payload: calories, macros, healthy fats, 13 vitamins, 11 minerals,
    water, breakfast/lunch/dinner/snacks breakdown, nutrient gap insights, and AI meal suggestions."""
    uid = current_user["_id"]
    target_date = date_str or today_utc_str()

    summary, goal_doc, profile_doc, meals = await asyncio.gather(
        db[Collections.DAILY_SUMMARIES].find_one({"user_id": uid, "date_str": target_date}),
        db[Collections.NUTRITION_GOALS].find_one({"user_id": uid, "is_active": True}),
        db[Collections.USER_PROFILES].find_one({"user_id": uid}),
        db[Collections.MEALS].find(
            {"user_id": uid, "date_str": target_date, "status": "confirmed"}
        ).sort("consumed_at", 1).to_list(length=50),
    )
    if not summary:
        summary = await recompute_daily_summary(db, uid, target_date)

    goal = goal_doc or {
        "daily_calories": 2000.0,
        "protein_g": 75.0,
        "carbs_g": 240.0,
        "fiber_g": 30.0,
        "fat_g": 65.0,
        "healthy_fat_g": 40.0,
        "water_ml": 2500,
    }
    profile = profile_doc or {}
    gender = profile.get("gender") or "female"

    meals_by_type: dict[str, list[dict[str, Any]]] = {
        "breakfast": [],
        "lunch": [],
        "dinner": [],
        "snacks": [],
    }
    for m in meals:
        mt = m.get("meal_type", "snacks")
        if mt not in meals_by_type:
            mt = "snacks"
        meals_by_type[mt].append(serialize_doc(m))

    total_nut = summary.get("total_nutrition") or {}
    macros = total_nut.get("macronutrients") or {}
    vits = total_nut.get("vitamins") or {}
    mins = total_nut.get("minerals") or {}

    calories_consumed = float(macros.get("calories") or 0.0) if macros.get("calories") is not None else 0.0
    calories_target = float(goal.get("daily_calories") or 2000.0)
    calories_remaining = round(calories_target - calories_consumed, 1)

    # Nutrient gap insights
    gap_insights: list[dict[str, Any]] = []
    if meals:
        prot = macros.get("protein")
        if prot is not None and prot < float(goal.get("protein_g", 75)) * 0.7:
            gap_insights.append(
                {
                    "nutrient": "Protein",
                    "message": f"You've logged {prot}g of your {goal.get('protein_g')}g protein target.",
                    "priority": "high",
                }
            )
        fib = macros.get("dietary_fiber")
        if fib is not None and fib < float(goal.get("fiber_g", 30)) * 0.65:
            gap_insights.append(
                {
                    "nutrient": "Dietary Fiber",
                    "message": f"Fiber is at {fib}g / {goal.get('fiber_g')}g. Add lentils, oats, chia, or leafy vegetables.",
                    "priority": "medium",
                }
            )
        for code in ("iron", "calcium", "vitamin_c", "vitamin_d", "potassium", "magnesium", "vitamin_b12"):
            spec = NUTRIENT_SPEC_BY_CODE[code]
            val = vits.get(code) if code in vits else mins.get(code)
            rda = spec["rda_adult_male"] if gender == "male" else spec["rda_adult_female"]
            if val is not None and rda and val < rda * 0.5:
                gap_insights.append(
                    {
                        "nutrient": spec["name"],
                        "message": f"Logged {spec['name']} is {val} {spec['unit']} vs {rda} {spec['unit']} reference intake.",
                        "priority": "info",
                    }
                )
    else:
        gap_insights.append(
            {
                "nutrient": "Getting Started",
                "message": "Scan your first meal or log foods to compute today's macro and micronutrient gaps.",
                "priority": "info",
            }
        )

    # AI / Personalized meal suggestions from verified recipes matching user diet
    diet_pattern = (profile.get("dietary_pattern") or "vegetarian").lower()
    rec_filter: dict[str, Any] = {"is_published": True}
    if diet_pattern == "vegan":
        rec_filter["diet_classification"] = "vegan"
    elif diet_pattern == "vegetarian":
        rec_filter["diet_classification"] = {"$in": ["vegetarian", "vegan"]}

    suggestions_raw = await db[Collections.RECIPES].find(rec_filter).sort("popularity_score", -1).limit(4).to_list(length=4)
    meal_suggestions = [
        {
            "recipe_id": str(r["_id"]),
            "title": r["title"],
            "cuisine": r.get("cuisine"),
            "category": r.get("category"),
            "diet_classification": r.get("diet_classification"),
            "calories": ((r.get("per_serving_nutrition") or {}).get("macronutrients") or {}).get("calories"),
            "protein": ((r.get("per_serving_nutrition") or {}).get("macronutrients") or {}).get("protein"),
            "fiber": ((r.get("per_serving_nutrition") or {}).get("macronutrients") or {}).get("dietary_fiber"),
        }
        for r in suggestions_raw
    ]

    return {
        "date_str": target_date,
        "calories_consumed": calories_consumed if meals else 0.0,
        "calories_target": calories_target,
        "calories_remaining": calories_remaining,
        "water_ml": summary.get("water_ml", 0),
        "water_target_ml": goal.get("water_ml", 2500),
        "meal_count": len(meals),
        "goal": serialize_doc(goal) if "_id" in goal else goal,
        "total_nutrition": total_nut,
        "meals_by_type": meals_by_type,
        "gap_insights": gap_insights,
        "meal_suggestions": meal_suggestions,
        "disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
    }


@router.get("/micronutrients")
async def get_micronutrient_breakdown(
    date_str: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Detailed 13 vitamins + 11 minerals intake vs adult reference intake with unavailable markers."""
    uid = current_user["_id"]
    target_date = date_str or today_utc_str()
    summary = await db[Collections.DAILY_SUMMARIES].find_one({"user_id": uid, "date_str": target_date})
    if not summary:
        summary = await recompute_daily_summary(db, uid, target_date)

    profile = await db[Collections.USER_PROFILES].find_one({"user_id": uid}) or {}
    gender = (profile.get("gender") or "female").lower()
    total_nut = summary.get("total_nutrition") or {}
    vits = total_nut.get("vitamins") or {}
    mins = total_nut.get("minerals") or {}
    partial_set = set(total_nut.get("partial_nutrients") or [])

    def _build_rows(codes: list[str], values: dict[str, float | None]) -> list[dict[str, Any]]:
        rows = []
        for code in codes:
            spec = NUTRIENT_SPEC_BY_CODE[code]
            val = values.get(code)
            rda = spec["rda_adult_male"] if gender == "male" else spec["rda_adult_female"]
            pct = round((val / rda) * 100.0, 1) if (val is not None and rda and rda > 0) else None
            rows.append(
                {
                    "code": code,
                    "name": spec["name"],
                    "unit": spec["unit"],
                    "amount": val,
                    "rda": rda,
                    "upper_limit": spec["upper_limit"],
                    "pct_rda": pct,
                    "is_unavailable": val is None,
                    "is_partial": code in partial_set,
                    "description": spec["description"],
                }
            )
        return rows

    return {
        "date_str": target_date,
        "vitamins": _build_rows(VITAMIN_CODES, vits),
        "minerals": _build_rows(MINERAL_CODES, mins),
        "disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
    }


@router.get("/weekly")
async def get_nutrition_weekly(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Weekly nutrition + workout summary combined without auto-inflating food calorie targets."""
    uid = current_user["_id"]
    report = await generate_period_analytics(db, uid, days=7)
    completions = await db[Collections.WORKOUT_COMPLETIONS].find(
        {"user_id": uid, "date_str": {"$gte": report["start_date"], "$lte": report["end_date"]}}
    ).to_list(length=50)
    total_burn = round(
        sum(float(c.get("estimated_calories_burned") or c.get("calories_burned_estimate") or 0) for c in completions),
        1,
    )
    total_min = round(
        sum(
            float(c["duration_min"]) if c.get("duration_min") is not None else (float(c.get("duration_seconds") or 0) / 60.0)
            for c in completions
        ),
        1,
    )
    report["workout_summary"] = {
        "workouts_completed": len(completions),
        "total_duration_min": total_min,
        "estimated_workout_energy_burned_kcal": total_burn,
        "note": "Workout energy expenditure is tracked separately from your confirmed food calorie target.",
    }
    return report


@router.get("/monthly")
async def get_nutrition_monthly(
    days: int = Query(default=30, ge=7, le=90),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    return await generate_period_analytics(db, current_user["_id"], days=days)


@router.get("/recommendations")
async def get_unified_nutrition_recommendations(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Generate personalized meal, hydration, and recovery recommendations connecting nutrition & workout logs."""
    uid = current_user["_id"]
    today = today_utc_str()
    summary, goal, profile, workouts_today = await asyncio.gather(
        db[Collections.DAILY_SUMMARIES].find_one({"user_id": uid, "date_str": today}),
        db[Collections.NUTRITION_GOALS].find_one({"user_id": uid, "is_active": True}),
        db[Collections.USER_PROFILES].find_one({"user_id": uid}),
        db[Collections.WORKOUT_COMPLETIONS].find({"user_id": uid, "date_str": today}).to_list(length=10),
    )
    goal = goal or {}
    profile = profile or {}

    macros = ((summary or {}).get("total_nutrition") or {}).get("macronutrients") or {}
    water_ml = int((summary or {}).get("water_ml") or 0)
    water_target = int(goal.get("water_ml") or 2500)
    protein_consumed = float(macros.get("protein") or 0.0)
    protein_target = float(goal.get("protein_g") or 75.0)
    fiber_consumed = float(macros.get("dietary_fiber") or 0.0)
    fiber_target = float(goal.get("fiber_g") or 30.0)

    diet_pattern = (profile.get("dietary_pattern") or "vegetarian").lower()
    diet_filter: dict[str, Any] = {"is_published": True}
    if diet_pattern == "vegan":
        diet_filter["diet_classification"] = "vegan"
    elif diet_pattern == "vegetarian":
        diet_filter["diet_classification"] = {"$in": ["vegetarian", "vegan"]}

    high_protein_recipes = await db[Collections.RECIPES].find(diet_filter).sort(
        "per_serving_nutrition.macronutrients.protein", -1
    ).limit(3).to_list(length=3)

    high_fiber_foods = await db[Collections.FOODS].find(
        {**diet_filter, "macronutrients_per_100g.dietary_fiber": {"$ne": None, "$gt": 2.0}}
    ).sort("macronutrients_per_100g.dietary_fiber", -1).limit(4).to_list(length=4)

    cards: list[dict[str, Any]] = []
    if workouts_today:
        burned = round(
            sum(float(w.get("estimated_calories_burned") or w.get("calories_burned_estimate") or 0) for w in workouts_today),
            0,
        )
        cards.append(
            {
                "category": "post_workout_recovery",
                "title": "Post-Workout Protein & Hydration Recovery",
                "message": (
                    f"You completed {len(workouts_today)} workout session(s) today (~{burned} kcal estimated burn). "
                    f"You've logged {round(protein_consumed, 1)}g / {protein_target}g protein. "
                    "Consider a protein-rich recovery meal and +300-500 ml water."
                ),
                "recipes": [
                    {
                        "id": str(r["_id"]),
                        "title": r["title"],
                        "protein": ((r.get("per_serving_nutrition") or {}).get("macronutrients") or {}).get("protein"),
                        "calories": ((r.get("per_serving_nutrition") or {}).get("macronutrients") or {}).get("calories"),
                    }
                    for r in high_protein_recipes
                ],
            }
        )

    if fiber_consumed < fiber_target * 0.7:
        cards.append(
            {
                "category": "fiber_gap",
                "title": "Boost Dietary Fiber Intake",
                "message": f"Today's confirmed fiber is {round(fiber_consumed, 1)}g vs your {fiber_target}g target.",
                "foods": [
                    {
                        "id": str(f["_id"]),
                        "name": f["name"],
                        "fiber_per_100g": (f.get("macronutrients_per_100g") or {}).get("dietary_fiber"),
                    }
                    for f in high_fiber_foods
                ],
            }
        )

    if water_ml < water_target * 0.6:
        cards.append(
            {
                "category": "hydration",
                "title": "Hydration Reminder",
                "message": f"You are at {water_ml} ml / {water_target} ml water today.",
            }
        )

    return {
        "date_str": today,
        "workouts_completed_today": len(workouts_today),
        "recommendations": cards,
        "high_protein_recipes": [serialize_doc(r) for r in high_protein_recipes],
        "high_fiber_foods": [serialize_doc(f) for f in high_fiber_foods],
        "disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
    }
