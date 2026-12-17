"""Admin Dashboard metrics and aggregation pipelines (/api/v1/admin/dashboard)."""

from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_admin
from app.database.collections import ALL_COLLECTIONS, Collections
from app.database.mongodb import get_database
from app.models.common import serialize_doc, utc_now

router = APIRouter(prefix="/admin/dashboard", tags=["Admin Dashboard"])


@router.get("")
async def get_admin_dashboard(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Return platform-wide metrics, AI health, registrations chart, and top scanned foods."""
    total_users = await db[Collections.USERS].count_documents({"role": "user"})
    active_users = await db[Collections.USERS].count_documents({"role": "user", "status": "active"})
    total_foods = await db[Collections.FOODS].count_documents({})
    verified_foods = await db[Collections.FOODS].count_documents({"verification_status": "verified"})
    total_recipes = await db[Collections.RECIPES].count_documents({})
    total_scans = await db[Collections.FOOD_SCANS].count_documents({})
    pending_scan_reviews = await db[Collections.FOOD_SCANS].count_documents({"admin_review_status": "pending"})

    successful_ai = await db[Collections.AI_ANALYSES].count_documents({"status": "success"})
    failed_ai = await db[Collections.AI_ANALYSES].count_documents({"status": {"$in": ["failed", "timeout"]}})
    total_api_calls = await db[Collections.API_USAGE_LOGS].count_documents({})
    failed_api_calls = await db[Collections.API_USAGE_LOGS].count_documents({"success": False})

    # User registrations over last 14 days
    since = utc_now() - timedelta(days=13)
    reg_pipeline = [
        {"$match": {"role": "user", "created_at": {"$gte": since}}},
        {
            "$group": {
                "_id": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at"}},
                "count": {"$sum": 1},
            }
        },
        {"$sort": {"_id": 1}},
    ]
    reg_cursor = await db[Collections.USERS].aggregate(reg_pipeline)
    reg_series = await reg_cursor.to_list(length=30)

    # Most scanned foods across food_scans
    top_scanned_pipeline = [
        {"$unwind": "$detected_items"},
        {"$match": {"detected_items.matched_food_name": {"$ne": None}}},
        {
            "$group": {
                "_id": "$detected_items.matched_food_name",
                "scan_count": {"$sum": 1},
                "avg_confidence": {"$avg": "$detected_items.confidence"},
            }
        },
        {"$sort": {"scan_count": -1}},
        {"$limit": 6},
    ]
    top_cursor = await db[Collections.FOOD_SCANS].aggregate(top_scanned_pipeline)
    top_scanned = await top_cursor.to_list(length=6)

    # Popular recipes
    popular_recipes = (
        await db[Collections.RECIPES]
        .find({}, {"title": 1, "cuisine": 1, "diet_classification": 1, "popularity_score": 1})
        .sort("popularity_score", -1)
        .limit(5)
        .to_list(length=5)
    )

    # Recent admin activity
    recent_activity = (
        await db[Collections.ADMIN_ACTIVITY_LOGS]
        .find()
        .sort("created_at", -1)
        .limit(10)
        .to_list(length=10)
    )

    # Collection counts summary
    collection_counts: dict[str, int] = {}
    for cname in ALL_COLLECTIONS:
        collection_counts[cname] = await db[cname].count_documents({})

    return {
        "kpis": {
            "total_users": total_users,
            "active_users": active_users,
            "total_foods": total_foods,
            "verified_foods": verified_foods,
            "total_recipes": total_recipes,
            "total_food_scans": total_scans,
            "pending_scan_reviews": pending_scan_reviews,
            "successful_ai_analyses": successful_ai,
            "failed_ai_analyses": failed_ai,
            "total_api_calls": total_api_calls,
            "failed_api_calls": failed_api_calls,
        },
        "user_registrations_chart": [{"date": r["_id"], "registrations": r["count"]} for r in reg_series],
        "most_scanned_foods": [
            {
                "name": item["_id"],
                "scan_count": item["scan_count"],
                "avg_confidence": round(float(item.get("avg_confidence") or 0), 2),
            }
            for item in top_scanned
        ],
        "popular_recipes": [serialize_doc(r) for r in popular_recipes],
        "recent_activity": [serialize_doc(a) for a in recent_activity],
        "database_collections": collection_counts,
    }
