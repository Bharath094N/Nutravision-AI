"""Daily nutrition summary and water intake aggregation service."""

from typing import Any

from bson import ObjectId
from pymongo.asynchronous.client_session import AsyncClientSession
from pymongo.asynchronous.database import AsyncDatabase

from app.database.collections import Collections
from app.models.common import utc_now
from app.nutrition.engine import aggregate_nutrition_snapshots


async def recompute_daily_summary(
    db: AsyncDatabase,
    user_id: ObjectId,
    date_str: str,
    session: AsyncClientSession | None = None,
) -> dict[str, Any]:
    """Recompute and upsert daily_summaries from confirmed meals and water logs."""
    meals = await db[Collections.MEALS].find(
        {"user_id": user_id, "date_str": date_str, "status": "confirmed"},
        session=session,
    ).to_list(length=100)

    snapshots = [m["total_nutrition"] for m in meals if m.get("total_nutrition")]
    total_nutrition = aggregate_nutrition_snapshots(snapshots)

    water_docs = await db[Collections.WATER_LOGS].find(
        {"user_id": user_id, "date_str": date_str},
        session=session,
    ).to_list(length=200)
    water_ml = int(sum(float(w.get("amount_ml", 0)) for w in water_docs))

    goal = await db[Collections.NUTRITION_GOALS].find_one(
        {"user_id": user_id, "is_active": True},
        session=session,
    )
    macros = total_nutrition.get("macronutrients") or {}
    goal_completion_pct: dict[str, float] = {}
    if goal:
        pairs = [
            ("calories", goal.get("daily_calories"), macros.get("calories")),
            ("protein", goal.get("protein_g"), macros.get("protein")),
            ("carbs", goal.get("carbs_g"), macros.get("total_carbohydrates")),
            ("fiber", goal.get("fiber_g"), macros.get("dietary_fiber")),
            ("fat", goal.get("fat_g"), macros.get("total_fats")),
            ("water", goal.get("water_ml"), water_ml),
        ]
        for key, target, actual in pairs:
            if target and float(target) > 0 and actual is not None:
                goal_completion_pct[key] = round((float(actual) / float(target)) * 100.0, 1)
            else:
                goal_completion_pct[key] = 0.0

    unavailable_counts = {
        "total_unavailable": len(total_nutrition.get("unavailable_nutrients") or []),
        "total_partial": len(total_nutrition.get("partial_nutrients") or []),
    }

    now = utc_now()
    summary_doc = {
        "user_id": user_id,
        "date_str": date_str,
        "meal_count": len(meals),
        "water_ml": water_ml,
        "total_nutrition": total_nutrition,
        "goal_completion_pct": goal_completion_pct,
        "unavailable_nutrient_counts": unavailable_counts,
        "updated_at": now,
    }

    await db[Collections.DAILY_SUMMARIES].update_one(
        {"user_id": user_id, "date_str": date_str},
        {"$set": summary_doc},
        upsert=True,
        session=session,
    )
    return summary_doc
