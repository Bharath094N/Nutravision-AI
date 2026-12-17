"""Weekly and monthly analytics computed via Pandas and NumPy from confirmed meal data."""

from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
import pandas as pd
from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.database.collections import Collections
from app.models.common import utc_now
from app.nutrition.constants import (
    MACRO_CODES,
    MINERAL_CODES,
    NUTRIENT_SPEC_BY_CODE,
    VITAMIN_CODES,
)

NON_DIAGNOSTIC_DISCLAIMER = (
    "These analytics reflect logged food intake estimates against general reference targets. "
    "They do not diagnose vitamin or mineral deficiencies; consult a healthcare professional for clinical assessment."
)


async def generate_period_analytics(
    db: AsyncDatabase,
    user_id: ObjectId,
    days: int = 7,
) -> dict[str, Any]:
    """Compute weekly (7d) or monthly (30d) trends, food diversity, consistency, and non-diagnostic insights."""
    end_dt = utc_now().date()
    start_dt = end_dt - timedelta(days=days - 1)
    date_strings = [(start_dt + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days)]

    summaries = await db[Collections.DAILY_SUMMARIES].find(
        {"user_id": user_id, "date_str": {"$in": date_strings}}
    ).to_list(length=days + 2)
    summary_by_date = {s["date_str"]: s for s in summaries}

    meals = await db[Collections.MEALS].find(
        {"user_id": user_id, "date_str": {"$in": date_strings}, "status": "confirmed"}
    ).to_list(length=500)

    goal = await db[Collections.NUTRITION_GOALS].find_one({"user_id": user_id, "is_active": True})
    profile = await db[Collections.USER_PROFILES].find_one({"user_id": user_id})
    gender = (profile or {}).get("gender") or "female"

    # Build Pandas DataFrame across all days in window
    rows: list[dict[str, Any]] = []
    for d in date_strings:
        s = summary_by_date.get(d)
        tot = (s or {}).get("total_nutrition") or {}
        macros = tot.get("macronutrients") or {}
        vits = tot.get("vitamins") or {}
        mins = tot.get("minerals") or {}
        row: dict[str, Any] = {
            "date_str": d,
            "logged": 1 if (s and s.get("meal_count", 0) > 0) else 0,
            "meal_count": (s or {}).get("meal_count", 0),
            "water_ml": (s or {}).get("water_ml", 0),
        }
        for c in MACRO_CODES + ["healthy_fats"]:
            row[c] = macros.get(c)
        for c in VITAMIN_CODES:
            row[c] = vits.get(c)
        for c in MINERAL_CODES:
            row[c] = mins.get(c)
        rows.append(row)

    df = pd.DataFrame(rows)
    logged_df = df[df["logged"] == 1]
    days_logged = int(len(logged_df))

    # Daily trend series for charts
    daily_trends: list[dict[str, Any]] = []
    for _, r in df.iterrows():
        daily_trends.append(
            {
                "date": r["date_str"],
                "logged": bool(r["logged"]),
                "meal_count": int(r["meal_count"]),
                "water_ml": int(r["water_ml"]),
                "calories": None if pd.isna(r["calories"]) else round(float(r["calories"]), 1),
                "protein": None if pd.isna(r["protein"]) else round(float(r["protein"]), 1),
                "carbs": None if pd.isna(r["total_carbohydrates"]) else round(float(r["total_carbohydrates"]), 1),
                "fiber": None if pd.isna(r["dietary_fiber"]) else round(float(r["dietary_fiber"]), 1),
                "fats": None if pd.isna(r["total_fats"]) else round(float(r["total_fats"]), 1),
                "healthy_fats": None if pd.isna(r["healthy_fats"]) else round(float(r["healthy_fats"]), 1),
            }
        )

    # Averages computed across logged days (preserving None when unavailable across all logged days)
    def _mean_or_none(col: str) -> float | None:
        if logged_df.empty:
            return None
        series = pd.to_numeric(logged_df[col], errors="coerce").dropna()
        if series.empty:
            return None
        return round(float(series.mean()), 2)

    avg_macros = {c: _mean_or_none(c) for c in MACRO_CODES + ["healthy_fats"]}
    avg_vitamins = {c: _mean_or_none(c) for c in VITAMIN_CODES}
    avg_minerals = {c: _mean_or_none(c) for c in MINERAL_CODES}

    # Food diversity score (unique food names/ids + meal types)
    unique_foods: set[str] = set()
    meal_types_seen: set[str] = set()
    for meal in meals:
        meal_types_seen.add(meal.get("meal_type", ""))
        for item in meal.get("items") or []:
            key = str(item.get("food_id") or item.get("food_name") or "").strip().lower()
            if key:
                unique_foods.add(key)

    target_unique = 12 if days <= 7 else 25
    food_diversity_score = min(100.0, round((len(unique_foods) / target_unique) * 100.0, 1)) if meals else 0.0

    # Meal consistency score using NumPy
    logging_ratio = days_logged / float(days)
    if days_logged >= 2:
        cal_vals = pd.to_numeric(logged_df["calories"], errors="coerce").dropna().to_numpy(dtype=float)
        if len(cal_vals) >= 2 and float(np.mean(cal_vals)) > 0:
            cv = float(np.std(cal_vals) / np.mean(cal_vals))
            stability = max(0.0, 1.0 - min(1.0, cv))
        else:
            stability = 0.7
        meal_consistency_score = round((logging_ratio * 0.7 + stability * 0.3) * 100.0, 1)
    elif days_logged == 1:
        meal_consistency_score = round(logging_ratio * 70.0, 1)
    else:
        meal_consistency_score = 0.0

    # Nutrient adequacy vs goals/RDA (non-diagnostic intake gaps)
    nutrient_trends: list[dict[str, Any]] = []
    insights: list[str] = []
    gap_nutrients: list[str] = []

    goal_map = {
        "calories": (goal or {}).get("daily_calories", 2000.0),
        "protein": (goal or {}).get("protein_g", 75.0),
        "total_carbohydrates": (goal or {}).get("carbs_g", 240.0),
        "dietary_fiber": (goal or {}).get("fiber_g", 30.0),
        "total_fats": (goal or {}).get("fat_g", 65.0),
    }

    for code in MACRO_CODES + VITAMIN_CODES + MINERAL_CODES:
        spec = NUTRIENT_SPEC_BY_CODE[code]
        avg_val = (
            avg_macros.get(code)
            if code in avg_macros
            else avg_vitamins.get(code)
            if code in avg_vitamins
            else avg_minerals.get(code)
        )
        ref = goal_map.get(code)
        if ref is None:
            ref = spec["rda_adult_male"] if gender == "male" else spec["rda_adult_female"]
        pct = round((avg_val / ref) * 100.0, 1) if (avg_val is not None and ref and ref > 0) else None
        nutrient_trends.append(
            {
                "code": code,
                "name": spec["name"],
                "group": spec["group"],
                "unit": spec["unit"],
                "average_daily": avg_val,
                "reference_target": ref,
                "pct_of_target": pct,
                "status": "unavailable" if avg_val is None else ("low_intake" if (pct is not None and pct < 75.0 and code not in ("saturated_fats", "trans_fats", "added_sugar", "sodium", "cholesterol")) else "on_track"),
            }
        )
        if pct is not None and pct < 75.0 and code in ("protein", "dietary_fiber", "iron", "calcium", "vitamin_c", "vitamin_d", "potassium", "magnesium", "vitamin_b12"):
            gap_nutrients.append(spec["name"])

    if days_logged == 0:
        insights.append("No confirmed meals recorded in this window yet. Log or scan meals to generate nutrient trend insights.")
    else:
        if avg_macros.get("protein") is not None and goal_map["protein"]:
            diff = round(avg_macros["protein"] - goal_map["protein"], 1)
            if diff < -10:
                insights.append(f"Average protein intake ({avg_macros['protein']} g/day) is {abs(diff)} g below your daily goal; consider legumes, paneer, eggs, Greek yogurt, or lean poultry.")
            else:
                insights.append(f"Protein intake is tracking well at {avg_macros['protein']} g/day across {days_logged} logged day(s).")
        if avg_macros.get("dietary_fiber") is not None and avg_macros["dietary_fiber"] < goal_map["dietary_fiber"] * 0.8:
            insights.append(f"Dietary fiber averages {avg_macros['dietary_fiber']} g/day vs {goal_map['dietary_fiber']} g target; whole grains, lentils, chia, and vegetables can help bridge this gap.")
        if gap_nutrients:
            insights.append(f"Lower logged intake relative to reference targets observed for: {', '.join(gap_nutrients[:5])}.")
        if food_diversity_score < 50:
            insights.append(f"Food diversity score is {food_diversity_score}/100 ({len(unique_foods)} distinct foods). Rotating colorful vegetables, whole grains, and protein sources broadens micronutrient coverage.")

    report = {
        "window_days": days,
        "start_date": start_dt.strftime("%Y-%m-%d"),
        "end_date": end_dt.strftime("%Y-%m-%d"),
        "days_logged": days_logged,
        "unique_foods_count": len(unique_foods),
        "food_diversity_score": food_diversity_score,
        "meal_consistency_score": meal_consistency_score,
        "avg_nutrition": {
            "macronutrients": avg_macros,
            "vitamins": avg_vitamins,
            "minerals": avg_minerals,
        },
        "daily_trends": daily_trends,
        "nutrient_trends": nutrient_trends,
        "insights": insights,
        "disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
    }

    if days == 7:
        await db[Collections.WEEKLY_REPORTS].update_one(
            {"user_id": user_id, "week_start": report["start_date"]},
            {
                "$set": {
                    "user_id": user_id,
                    "week_start": report["start_date"],
                    "week_end": report["end_date"],
                    "days_logged": days_logged,
                    "avg_nutrition": report["avg_nutrition"],
                    "food_diversity_score": food_diversity_score,
                    "meal_consistency_score": meal_consistency_score,
                    "nutrient_trends": nutrient_trends[:16],
                    "insights": insights,
                    "disclaimer": NON_DIAGNOSTIC_DISCLAIMER,
                    "generated_at": utc_now(),
                }
            },
            upsert=True,
        )

    return report
