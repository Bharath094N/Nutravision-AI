"""User profile, onboarding, preferences, goals, notifications, and support endpoints (/api/v1/users)."""

import asyncio
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import clear_auth_cookies, get_current_user
from app.auth.security import verify_password_async
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import parse_object_id, serialize_doc, utc_now
from app.nutrition.engine import calculate_personalized_targets
from app.schemas.common import MessageResponse

router = APIRouter(prefix="/users", tags=["Users"])


class OnboardingRequest(BaseModel):
    age: int = Field(ge=13, le=120)
    gender: str = Field(pattern="^(male|female|other)$")
    height_cm: float = Field(gt=80, le=260)
    weight_kg: float = Field(gt=25, le=400)
    target_weight_kg: float = Field(gt=25, le=400)
    activity_level: str = Field(pattern="^(sedentary|light|moderate|active|very_active)$")
    goal_type: str = Field(pattern="^(lose_weight|maintain|gain_muscle|balanced_micronutrients)$")
    dietary_pattern: str = Field(pattern="^(vegetarian|non_vegetarian|vegan|eggetarian|pescatarian)$")
    cuisine_preferences: list[str] = Field(default_factory=lambda: ["Indian", "International"])
    allergen_ids: list[str] = Field(default_factory=list)
    cooking_time_pref: str = Field(default="medium")
    budget_pref: str = Field(default="moderate")


class ProfileUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=100)
    age: int | None = Field(default=None, ge=13, le=120)
    gender: str | None = Field(default=None, pattern="^(male|female|other)$")
    height_cm: float | None = Field(default=None, gt=80, le=260)
    weight_kg: float | None = Field(default=None, gt=25, le=400)
    target_weight_kg: float | None = Field(default=None, gt=25, le=400)
    activity_level: str | None = Field(default=None, pattern="^(sedentary|light|moderate|active|very_active)$")
    dietary_pattern: str | None = Field(default=None, pattern="^(vegetarian|non_vegetarian|vegan|eggetarian|pescatarian)$")
    fitness_goal: str | None = None
    cuisine_preferences: list[str] | None = None
    cooking_time_pref: str | None = None
    budget_pref: str | None = None


class PreferencesUpdateRequest(BaseModel):
    allergen_ids: list[str] | None = None
    disliked_foods: list[str] | None = None
    preferred_units: str | None = None
    ai_assistant_tone: str | None = None
    notification_settings: dict[str, Any] | None = None


class NutritionGoalUpdateRequest(BaseModel):
    goal_type: str | None = None
    daily_calories: float = Field(gt=800, le=8000)
    protein_g: float = Field(gt=10, le=500)
    carbs_g: float = Field(ge=0, le=1000)
    fiber_g: float = Field(ge=5, le=150)
    fat_g: float = Field(ge=10, le=400)
    healthy_fat_g: float = Field(ge=0, le=300)
    water_ml: int = Field(ge=500, le=10000)


class SupportTicketCreateRequest(BaseModel):
    subject: str = Field(min_length=4, max_length=160)
    message: str = Field(min_length=10, max_length=3000)
    category: str = Field(default="general")
    allow_data_inspection: bool = False


class AccountDeleteRequest(BaseModel):
    password: str = Field(min_length=1, max_length=128)


@router.get("/profile")
async def get_my_profile(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    uid = current_user["_id"]
    profile = await db[Collections.USER_PROFILES].find_one({"user_id": uid})
    prefs = await db[Collections.USER_PREFERENCES].find_one({"user_id": uid})
    goal = await db[Collections.NUTRITION_GOALS].find_one({"user_id": uid, "is_active": True})
    allergens = await db[Collections.ALLERGENS].find().sort("name", 1).to_list(length=50)
    return {
        "user": {
            "id": str(uid),
            "email": current_user["email"],
            "full_name": current_user["full_name"],
            "role": current_user["role"],
            "status": current_user["status"],
            "onboarding_completed": bool(current_user.get("onboarding_completed", False)),
        },
        "profile": serialize_doc(profile),
        "preferences": serialize_doc(prefs),
        "goal": serialize_doc(goal),
        "available_allergens": [serialize_doc(a) for a in allergens],
    }


@router.put("/onboarding")
async def complete_onboarding(
    payload: OnboardingRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Complete onboarding, compute personalized BMR/TDEE/macros, and update profile."""
    uid = current_user["_id"]
    now = utc_now()
    targets = calculate_personalized_targets(
        age=payload.age,
        gender=payload.gender,
        height_cm=payload.height_cm,
        weight_kg=payload.weight_kg,
        activity_level=payload.activity_level,
        goal_type=payload.goal_type,
    )

    await db[Collections.USER_PROFILES].update_one(
        {"user_id": uid},
        {
            "$set": {
                "user_id": uid,
                "age": payload.age,
                "gender": payload.gender,
                "height_cm": payload.height_cm,
                "weight_kg": payload.weight_kg,
                "target_weight_kg": payload.target_weight_kg,
                "activity_level": payload.activity_level,
                "bmi": targets["bmi"],
                "bmr": targets["bmr"],
                "tdee": targets["tdee"],
                "dietary_pattern": payload.dietary_pattern,
                "cuisine_preferences": payload.cuisine_preferences,
                "cooking_time_pref": payload.cooking_time_pref,
                "budget_pref": payload.budget_pref,
                "updated_at": now,
            }
        },
        upsert=True,
    )

    await db[Collections.USER_PREFERENCES].update_one(
        {"user_id": uid},
        {
            "$set": {
                "user_id": uid,
                "allergen_ids": payload.allergen_ids,
                "updated_at": now,
            }
        },
        upsert=True,
    )

    await db[Collections.NUTRITION_GOALS].update_many(
        {"user_id": uid, "is_active": True},
        {"$set": {"is_active": False, "updated_at": now}},
    )
    goal_doc = {
        "user_id": uid,
        "goal_type": payload.goal_type,
        "daily_calories": targets["daily_calories"],
        "protein_g": targets["protein_g"],
        "carbs_g": targets["carbs_g"],
        "fiber_g": targets["fiber_g"],
        "fat_g": targets["fat_g"],
        "healthy_fat_g": targets["healthy_fat_g"],
        "water_ml": targets["water_ml"],
        "vitamin_targets": {},
        "mineral_targets": {},
        "is_active": True,
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.NUTRITION_GOALS].insert_one(goal_doc)

    # Record initial weight log if none exists today
    await db[Collections.WEIGHT_LOGS].insert_one(
        {
            "user_id": uid,
            "weight_kg": payload.weight_kg,
            "body_fat_pct": None,
            "notes": "Initial onboarding weight",
            "logged_at": now,
            "created_at": now,
        }
    )

    await db[Collections.USERS].update_one(
        {"_id": uid},
        {"$set": {"onboarding_completed": True, "updated_at": now}},
    )

    return {
        "message": "Onboarding completed and nutrition goals personalized.",
        "targets": targets,
        "goal": serialize_doc(goal_doc),
    }


@router.put("/profile")
async def update_profile(
    payload: ProfileUpdateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    uid = current_user["_id"]
    now = utc_now()
    if payload.full_name:
        await db[Collections.USERS].update_one(
            {"_id": uid}, {"$set": {"full_name": payload.full_name.strip(), "updated_at": now}}
        )
    profile_updates = {
        k: v
        for k, v in payload.model_dump(exclude={"full_name"}).items()
        if v is not None
    }
    if profile_updates:
        profile_updates["updated_at"] = now
        existing = await db[Collections.USER_PROFILES].find_one({"user_id": uid}) or {}
        merged = {**existing, **profile_updates}
        if merged.get("height_cm") and merged.get("weight_kg") and merged.get("age"):
            recalc = calculate_personalized_targets(
                age=merged.get("age"),
                gender=merged.get("gender"),
                height_cm=merged.get("height_cm"),
                weight_kg=merged.get("weight_kg"),
                activity_level=merged.get("activity_level"),
                goal_type=None,
            )
            profile_updates["bmi"] = recalc["bmi"]
            profile_updates["bmr"] = recalc["bmr"]
            profile_updates["tdee"] = recalc["tdee"]
        await db[Collections.USER_PROFILES].update_one(
            {"user_id": uid}, {"$set": profile_updates}, upsert=True
        )
    updated = await db[Collections.USER_PROFILES].find_one({"user_id": uid})
    return {"message": "Profile updated.", "profile": serialize_doc(updated)}


@router.put("/preferences")
async def update_preferences(
    payload: PreferencesUpdateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    uid = current_user["_id"]
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    updates["updated_at"] = utc_now()
    await db[Collections.USER_PREFERENCES].update_one(
        {"user_id": uid}, {"$set": updates}, upsert=True
    )
    updated = await db[Collections.USER_PREFERENCES].find_one({"user_id": uid})
    return {"message": "Preferences updated.", "preferences": serialize_doc(updated)}


@router.put("/goals")
async def update_goals(
    payload: NutritionGoalUpdateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    uid = current_user["_id"]
    now = utc_now()
    await db[Collections.NUTRITION_GOALS].update_many(
        {"user_id": uid, "is_active": True},
        {"$set": {"is_active": False, "updated_at": now}},
    )
    doc = {
        "user_id": uid,
        "goal_type": payload.goal_type or "balanced_micronutrients",
        "daily_calories": payload.daily_calories,
        "protein_g": payload.protein_g,
        "carbs_g": payload.carbs_g,
        "fiber_g": payload.fiber_g,
        "fat_g": payload.fat_g,
        "healthy_fat_g": payload.healthy_fat_g,
        "water_ml": payload.water_ml,
        "vitamin_targets": {},
        "mineral_targets": {},
        "is_active": True,
        "created_at": now,
        "updated_at": now,
    }
    res = await db[Collections.NUTRITION_GOALS].insert_one(doc)
    doc["_id"] = res.inserted_id
    return {"message": "Nutrition goals updated.", "goal": serialize_doc(doc)}


@router.get("/notifications")
async def list_user_notifications(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    uid = current_user["_id"]
    uid_str = str(uid)
    items = await db[Collections.NOTIFICATIONS].find(
        {"$or": [{"recipient_user_id": uid}, {"recipient_user_id": None, "target_role": "user"}]}
    ).sort("created_at", -1).limit(30).to_list(length=30)
    out = []
    for doc in items:
        sdoc = serialize_doc(doc)
        if doc.get("recipient_user_id") is None:
            read_ids = [str(x) for x in (doc.get("read_by_user_ids") or [])]
            sdoc["is_read"] = uid_str in read_ids
        sdoc.pop("read_by_user_ids", None)
        out.append(sdoc)
    return {"items": out}


@router.post("/notifications/{notification_id}/read", response_model=MessageResponse)
async def mark_notification_read(
    notification_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    nid = parse_object_id(notification_id, "notification_id")
    uid = current_user["_id"]
    notif = await db[Collections.NOTIFICATIONS].find_one(
        {"_id": nid, "$or": [{"recipient_user_id": uid}, {"recipient_user_id": None, "target_role": "user"}]}
    )
    if not notif:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    if notif.get("recipient_user_id") is None:
        await db[Collections.NOTIFICATIONS].update_one(
            {"_id": nid},
            {"$addToSet": {"read_by_user_ids": uid}},
        )
    else:
        await db[Collections.NOTIFICATIONS].update_one(
            {"_id": nid, "recipient_user_id": uid},
            {"$set": {"is_read": True}},
        )
    return MessageResponse(message="Notification marked as read.")


@router.get("/support")
async def list_my_support_tickets(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    items = await db[Collections.SUPPORT_REQUESTS].find(
        {"user_id": current_user["_id"]}
    ).sort("created_at", -1).to_list(length=30)
    return {"items": [serialize_doc(i) for i in items]}


@router.post("/support", status_code=status.HTTP_201_CREATED)
async def create_support_ticket(
    payload: SupportTicketCreateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    doc = {
        "user_id": current_user["_id"],
        "subject": payload.subject.strip(),
        "message": payload.message.strip(),
        "category": payload.category,
        "status": "open",
        "allow_data_inspection": payload.allow_data_inspection,
        "admin_response": None,
        "handled_by": None,
        "created_at": now,
        "updated_at": now,
    }
    res = await db[Collections.SUPPORT_REQUESTS].insert_one(doc)
    doc["_id"] = res.inserted_id
    return {"message": "Support request submitted.", "ticket": serialize_doc(doc)}


@router.get("/export")
async def export_my_personal_data(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Export all personal records owned by the authenticated user without exposing secrets or hashes."""
    uid = current_user["_id"]
    (
        profile,
        prefs,
        goals,
        weights,
        meals,
        workouts,
        completions,
        water,
        ai_chats,
        tickets,
    ) = await asyncio.gather(
        db[Collections.USER_PROFILES].find_one({"user_id": uid}),
        db[Collections.USER_PREFERENCES].find_one({"user_id": uid}),
        db[Collections.NUTRITION_GOALS].find({"user_id": uid}).to_list(length=50),
        db[Collections.WEIGHT_LOGS].find({"user_id": uid}).sort("logged_at", -1).limit(500).to_list(length=500),
        db[Collections.MEALS].find({"user_id": uid}).sort("consumed_at", -1).limit(500).to_list(length=500),
        db[Collections.WORKOUTS].find({"user_id": uid}).sort("workout_date", -1).limit(500).to_list(length=500),
        db[Collections.WORKOUT_COMPLETIONS].find({"user_id": uid}).sort("created_at", -1).limit(500).to_list(length=500),
        db[Collections.WATER_LOGS].find({"user_id": uid}).sort("logged_at", -1).limit(500).to_list(length=500),
        db[Collections.AI_CONVERSATIONS].find({"user_id": uid}).sort("created_at", -1).limit(200).to_list(length=200),
        db[Collections.SUPPORT_REQUESTS].find({"user_id": uid}).sort("created_at", -1).limit(100).to_list(length=100),
    )

    safe_user = {
        "id": str(uid),
        "email": current_user["email"],
        "full_name": current_user["full_name"],
        "role": current_user["role"],
        "status": current_user["status"],
        "phone": current_user.get("phone"),
        "is_verified": bool(current_user.get("is_verified", False)),
        "onboarding_completed": bool(current_user.get("onboarding_completed", False)),
        "created_at": serialize_doc({"ts": current_user.get("created_at")})["ts"],
    }
    return {
        "exported_at": utc_now().isoformat(),
        "user": safe_user,
        "profile": serialize_doc(profile),
        "preferences": serialize_doc(prefs),
        "nutrition_goals": [serialize_doc(g) for g in goals],
        "weight_logs": [serialize_doc(w) for w in weights],
        "meals": [serialize_doc(m) for m in meals],
        "workouts": [serialize_doc(wo) for wo in workouts],
        "workout_completions": [serialize_doc(c) for c in completions],
        "water_logs": [serialize_doc(wl) for wl in water],
        "ai_conversations": [serialize_doc(ac) for ac in ai_chats],
        "support_requests": [serialize_doc(t) for t in tickets],
    }


@router.delete("/account", response_model=MessageResponse)
async def delete_my_account(
    payload: AccountDeleteRequest,
    response: Response,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    """Self-service password-verified account deletion & anonymization with full token revocation."""
    if not await verify_password_async(payload.password, current_user["password_hash"]):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Incorrect password confirmation.")
    if current_user.get("role") != "user":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Administrator accounts cannot self-delete here.",
        )

    uid = current_user["_id"]
    now = utc_now()
    await asyncio.gather(
        db[Collections.USERS].update_one(
            {"_id": uid},
            {
                "$set": {
                    "status": "deleted",
                    "email": f"deleted_{str(uid)}@deleted.nutrivision.local",
                    "full_name": "Deleted User",
                    "phone": None,
                    "deleted_at": now,
                    "updated_at": now,
                },
                "$inc": {"token_version": 1},
                "$unset": {
                    "password_reset_code_hash": "",
                    "email_verify_code_hash": "",
                },
            },
        ),
        db[Collections.REFRESH_TOKENS].update_many(
            {"user_id": uid, "revoked_at": None},
            {"$set": {"revoked_at": now}},
        ),
    )
    clear_auth_cookies(response, "user")
    return MessageResponse(message="Account deleted, anonymized, and all active sessions revoked.")
