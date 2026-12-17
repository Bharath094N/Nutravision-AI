"""Admin Reports, Database Stats, Import/Export, Notifications, Audit Logs, and Settings."""

import asyncio
import csv
import io
import json
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.api.v1.admin_foods import sync_food_nutrients_collection
from app.auth.dependencies import get_current_admin, require_admin_only
from app.core.config import get_settings
from app.core.sanitize import sanitize_sensitive_text
from app.database.collections import ALL_COLLECTIONS, Collections
from app.database.mongodb import get_database
from app.models.common import parse_object_id, serialize_doc, slugify, utc_now
from app.nutrition.constants import MACRO_CODES, MINERAL_CODES, VITAMIN_CODES
from app.services.audit_service import log_admin_activity

router = APIRouter(prefix="/admin", tags=["Admin Operations"])


def _csv_safe(value: Any) -> Any:
    """Neutralize CSV formula prefixes (=, +, -, @, tab, cr) for spreadsheet safety."""
    if value is None:
        return ""
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@", "\t", "\r")):
        return f"'{value}"
    return value


class FoodImportRow(BaseModel):
    name: str
    category_name: str = "General"
    cuisine: str = "Indian"
    diet_classification: str = "vegetarian"
    preparation_method: str = "mixed_dish"
    food_state: str = "mixed_dish"
    default_serving_grams: float = 100.0
    aliases: list[str] = Field(default_factory=list)
    macronutrients_per_100g: dict[str, float | None] = Field(default_factory=dict)
    vitamins_per_100g: dict[str, float | None] = Field(default_factory=dict)
    minerals_per_100g: dict[str, float | None] = Field(default_factory=dict)
    source: str = "ADMIN_IMPORT"
    external_source_id: str | None = None


class BulkFoodImportRequest(BaseModel):
    foods: list[FoodImportRow] = Field(min_length=1, max_length=200)
    verify_on_import: bool = False


class NotificationBroadcastRequest(BaseModel):
    title: str = Field(min_length=2, max_length=140)
    message: str = Field(min_length=4, max_length=1000)
    target_role: str = Field(default="user", pattern="^(user|admin)$")
    category: str = Field(default="announcement")


class PlatformSettingsUpdateRequest(BaseModel):
    platform_name: str = Field(default="NutriVision AI", max_length=100)
    maintenance_mode: bool = False
    allow_public_registration: bool = True
    default_daily_calories: float = Field(default=2000.0, gt=800, le=6000)
    disclaimer_banner: str = Field(
        default="Nutritional estimates are informational only and do not constitute medical advice.",
        max_length=500,
    )


@router.get("/reports")
async def get_platform_reports(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Aggregated platform analytics for Admin Reports view (no personal food log exposure)."""
    foods_by_source_cursor = await db[Collections.FOODS].aggregate(
        [{"$group": {"_id": "$source", "count": {"$sum": 1}}}]
    )
    foods_by_source = await foods_by_source_cursor.to_list(length=20)
    foods_by_diet_cursor = await db[Collections.FOODS].aggregate(
        [{"$group": {"_id": "$diet_classification", "count": {"$sum": 1}}}]
    )
    foods_by_diet = await foods_by_diet_cursor.to_list(length=10)
    scans_by_status_cursor = await db[Collections.FOOD_SCANS].aggregate(
        [{"$group": {"_id": "$status", "count": {"$sum": 1}}}]
    )
    scans_by_status = await scans_by_status_cursor.to_list(length=15)
    meals_count = await db[Collections.MEALS].count_documents({"status": "confirmed"})

    return {
        "foods_by_source": [{"source": x["_id"], "count": x["count"]} for x in foods_by_source],
        "foods_by_diet": [{"diet": x["_id"], "count": x["count"]} for x in foods_by_diet],
        "scans_by_status": [{"status": x["_id"], "count": x["count"]} for x in scans_by_status],
        "confirmed_meals_total": meals_count,
    }


@router.get("/database")
async def get_database_stats(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Inspect MongoDB collection document counts and indexes."""
    collections_info = []
    for cname in ALL_COLLECTIONS:
        count = await db[cname].count_documents({})
        idx_info = await db[cname].index_information()
        collections_info.append(
            {
                "name": cname,
                "document_count": count,
                "index_count": len(idx_info),
                "indexes": list(idx_info.keys()),
            }
        )
    return {
        "database_name": db.name,
        "total_collections": len(ALL_COLLECTIONS),
        "collections": collections_info,
    }


@router.get("/import-export/foods")
async def export_foods_dataset(
    format: str = Query(default="json", pattern="^(json|csv)$"),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> Response:
    foods = await db[Collections.FOODS].find().sort("name", 1).to_list(length=1000)
    serialized = [serialize_doc(f) for f in foods]

    if format == "csv":
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(["id", "name", "category_name", "cuisine", "diet_classification", "source", "verification_status", "calories_100g", "protein_100g", "carbs_100g", "fiber_100g", "fats_100g"])
        for f in serialized:
            m = f.get("macronutrients_per_100g") or {}
            writer.writerow([
                _csv_safe(f.get("id")),
                _csv_safe(f.get("name")),
                _csv_safe(f.get("category_name")),
                _csv_safe(f.get("cuisine")),
                _csv_safe(f.get("diet_classification")),
                _csv_safe(f.get("source")),
                _csv_safe(f.get("verification_status")),
                m.get("calories"),
                m.get("protein"),
                m.get("total_carbohydrates"),
                m.get("dietary_fiber"),
                m.get("total_fats"),
            ])
        return Response(
            content=output.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=nutrivision_foods.csv"},
        )

    return Response(
        content=json.dumps({"foods": serialized}, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": "attachment; filename=nutrivision_foods.json"},
    )


@router.post("/import-export/foods")
async def import_foods_dataset(
    payload: BulkFoodImportRequest,
    request: Request,
    current_admin: dict = Depends(require_admin_only),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    imported = 0
    for row in payload.foods:
        fid = ObjectId()
        macros = {c: (float(row.macronutrients_per_100g[c]) if c in row.macronutrients_per_100g and row.macronutrients_per_100g[c] is not None else None) for c in MACRO_CODES}
        vits = {c: (float(row.vitamins_per_100g[c]) if c in row.vitamins_per_100g and row.vitamins_per_100g[c] is not None else None) for c in VITAMIN_CODES}
        mins = {c: (float(row.minerals_per_100g[c]) if c in row.minerals_per_100g and row.minerals_per_100g[c] is not None else None) for c in MINERAL_CODES}
        ver_status = "verified" if payload.verify_on_import else "pending_review"
        doc = {
            "_id": fid,
            "name": row.name.strip(),
            "slug": f"{slugify(row.name)}-{str(fid)[-6:]}",
            "aliases": row.aliases,
            "description": "",
            "category_id": None,
            "category_name": row.category_name,
            "cuisine": row.cuisine,
            "diet_classification": row.diet_classification,
            "preparation_method": row.preparation_method,
            "food_state": row.food_state,
            "default_serving_grams": row.default_serving_grams,
            "serving_sizes": [{"label": f"{round(row.default_serving_grams)} g", "grams": row.default_serving_grams, "is_default": True}],
            "macronutrients_per_100g": macros,
            "vitamins_per_100g": vits,
            "minerals_per_100g": mins,
            "allergen_tags": [],
            "image_url": None,
            "source": row.source,
            "external_source_id": row.external_source_id,
            "verification_status": ver_status,
            "is_published": payload.verify_on_import,
            "data_version": "1.0",
            "created_by": current_admin["_id"],
            "verified_by": current_admin["_id"] if payload.verify_on_import else None,
            "created_at": now,
            "updated_at": now,
        }
        await db[Collections.FOODS].insert_one(doc)
        await sync_food_nutrients_collection(db, fid, macros, vits, mins, row.source, "1.0", payload.verify_on_import)
        imported += 1

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="bulk_import_foods",
        resource_type="foods",
        details={"imported_count": imported},
        request=request,
    )
    return {"message": f"Imported {imported} food records.", "imported_count": imported}


@router.get("/notifications")
async def list_notifications_admin(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    docs = await db[Collections.NOTIFICATIONS].find().sort("created_at", -1).limit(50).to_list(length=50)
    return {"items": [serialize_doc(d) for d in docs]}


@router.post("/notifications", status_code=status.HTTP_201_CREATED)
async def broadcast_notification_admin(
    payload: NotificationBroadcastRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    doc = {
        "_id": ObjectId(),
        "recipient_user_id": None,
        "target_role": payload.target_role,
        "title": payload.title.strip(),
        "message": payload.message.strip(),
        "category": payload.category,
        "is_read": False,
        "created_by": current_admin["_id"],
        "created_at": utc_now(),
    }
    await db[Collections.NOTIFICATIONS].insert_one(doc)
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="broadcast_notification",
        resource_type="notifications",
        resource_id=str(doc["_id"]),
        details={"target_role": payload.target_role, "title": doc["title"]},
        request=request,
    )
    return {"message": "Notification sent.", "notification": serialize_doc(doc)}


@router.get("/audit-logs")
async def list_audit_logs_admin(
    action: str | None = Query(default=None),
    resource_type: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    query: dict[str, Any] = {}
    if action and action != "all":
        query["action"] = action
    if resource_type and resource_type != "all":
        query["resource_type"] = resource_type
    logs = await db[Collections.ADMIN_ACTIVITY_LOGS].find(query).sort("created_at", -1).limit(limit).to_list(length=limit)
    return {"items": [serialize_doc(l) for l in logs]}


@router.get("/settings")
async def get_platform_settings_admin(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    doc = await db[Collections.AI_CONFIGURATIONS].find_one({"config_key": "platform_settings"})
    settings = get_settings()
    if not doc:
        doc = {
            "config_key": "platform_settings",
            "platform_name": settings.APP_NAME,
            "maintenance_mode": False,
            "allow_public_registration": True,
            "default_daily_calories": 2000.0,
            "disclaimer_banner": "Nutritional estimates are informational only and do not constitute medical advice.",
        }
    else:
        doc = serialize_doc(doc)
    return {
        "settings": doc,
        "environment": {
            "app_env": settings.APP_ENV,
            "storage_provider": settings.IMAGE_STORAGE_PROVIDER,
            "database_name": settings.MONGODB_DB_NAME,
        },
    }


@router.put("/settings")
async def update_platform_settings_admin(
    payload: PlatformSettingsUpdateRequest,
    request: Request,
    current_admin: dict = Depends(require_admin_only),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    await db[Collections.AI_CONFIGURATIONS].update_one(
        {"config_key": "platform_settings"},
        {
            "$set": {
                "config_key": "platform_settings",
                "primary_provider": "gemini",
                "model_name": "gemini-2.5-flash",
                **payload.model_dump(),
                "updated_by": current_admin["_id"],
                "updated_at": now,
            }
        },
        upsert=True,
    )
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_platform_settings",
        resource_type="settings",
        details=payload.model_dump(),
        request=request,
    )
    saved = await db[Collections.AI_CONFIGURATIONS].find_one({"config_key": "platform_settings"})
    return {"message": "Platform settings updated.", "settings": serialize_doc(saved)}


@router.get("/errors")
async def list_application_errors_admin(
    limit: int = Query(default=50, ge=1, le=200),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Monitor failed external AI/nutrition API calls and failed scan jobs without leaking user secrets."""
    api_errors, failed_scans = await asyncio.gather(
        db[Collections.API_USAGE_LOGS]
        .find({"success": False}, {"user_id": 1, "service": 1, "endpoint": 1, "status_code": 1, "error_detail": 1, "created_at": 1})
        .sort("created_at", -1)
        .limit(limit)
        .to_list(length=limit),
        db[Collections.FOOD_SCANS]
        .find({"status": "failed"}, {"user_id": 1, "scan_mode": 1, "status": 1, "warnings": 1, "created_at": 1})
        .sort("created_at", -1)
        .limit(limit)
        .to_list(length=limit),
    )
    for e in api_errors:
        if e.get("error_detail"):
            e["error_detail"] = sanitize_sensitive_text(e["error_detail"], 300)
    for s in failed_scans:
        if s.get("warnings"):
            s["warnings"] = [sanitize_sensitive_text(w, 300) for w in s["warnings"]]
    return {
        "api_errors": [serialize_doc(e) for e in api_errors],
        "failed_scans": [serialize_doc(s) for s in failed_scans],
    }


@router.get("/reports/clients/{user_id}")
async def export_client_progress_report_admin(
    user_id: str,
    request: Request,
    format: str = Query(default="json", pattern="^(json|csv)$"),
    current_admin: dict = Depends(require_admin_only),
    db: AsyncDatabase = Depends(get_database),
) -> Response:
    """Export aggregated client nutrition/workout progress summary with strict admin audit logging."""
    uid = parse_object_id(user_id, "user_id")
    user_doc = await db[Collections.USERS].find_one(
        {"_id": uid},
        {"email": 1, "full_name": 1, "role": 1, "status": 1, "created_at": 1},
    )
    if not user_doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client user not found.")

    summaries, meals_count, workouts_list, completions_count = await asyncio.gather(
        db[Collections.DAILY_SUMMARIES].find({"user_id": uid}).sort("date_str", -1).limit(30).to_list(length=30),
        db[Collections.MEALS].count_documents({"user_id": uid, "status": "confirmed"}),
        db[Collections.WORKOUTS].find({"user_id": uid}).sort("workout_date", -1).limit(50).to_list(length=50),
        db[Collections.WORKOUT_COMPLETIONS].count_documents({"user_id": uid}),
    )

    total_volume = round(
        sum(
            float(w.get("volume_kg") or (float(w.get("sets") or 0) * float(w.get("repetitions") or 0) * float(w.get("weight") or 0)))
            for w in workouts_list
        ),
        1,
    )
    report = {
        "generated_at": utc_now().isoformat(),
        "client": serialize_doc(user_doc),
        "metrics": {
            "confirmed_meals_total": meals_count,
            "logged_workouts_total": len(workouts_list),
            "guided_workout_completions": completions_count,
            "total_training_volume_kg": total_volume,
            "daily_summaries_tracked": len(summaries),
        },
        "recent_daily_summaries": [
            {
                "date_str": s.get("date_str"),
                "calories": ((s.get("total_nutrition") or {}).get("macronutrients") or {}).get("calories"),
                "protein_g": ((s.get("total_nutrition") or {}).get("macronutrients") or {}).get("protein"),
                "water_ml": s.get("water_ml", 0),
                "meal_count": s.get("meal_count", 0),
            }
            for s in summaries
        ],
    }

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="export_client_report",
        resource_type="users",
        resource_id=user_id,
        details={"format": format},
        request=request,
    )

    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["date_str", "calories", "protein_g", "water_ml", "meal_count"])
        for row in report["recent_daily_summaries"]:
            writer.writerow([_csv_safe(row["date_str"]), row["calories"], row["protein_g"], row["water_ml"], row["meal_count"]])
        return Response(
            content=buf.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": f"attachment; filename=client_{user_id}_progress.csv"},
        )

    return Response(
        content=json.dumps(report, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f"attachment; filename=client_{user_id}_progress.json"},
    )
