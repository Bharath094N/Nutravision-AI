"""Manual Meal CRUD endpoints with immutable nutrition snapshots (/api/v1/meals)."""

import asyncio
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user
from app.database.collections import Collections
from app.database.mongodb import get_database, run_with_optional_transaction
from app.models.common import parse_object_id, serialize_doc, today_utc_str, utc_now
from app.nutrition.constants import MACRO_CODES, MINERAL_CODES, VITAMIN_CODES
from app.nutrition.engine import (
    aggregate_nutrition_snapshots,
    calculate_food_item_nutrition,
    empty_nutrient_map,
    scale_nutrition_snapshot,
)
from app.schemas.common import MessageResponse
from app.services.daily_summary_service import recompute_daily_summary

router = APIRouter(prefix="/meals", tags=["Meals"])


class MealItemInput(BaseModel):
    food_id: str | None = None
    recipe_id: str | None = None
    food_name: str | None = Field(default=None, min_length=1, max_length=160)
    calories: float | None = Field(default=None, ge=0, le=10000)
    protein: float | None = Field(default=None, ge=0, le=1000)
    carbohydrates: float | None = Field(default=None, ge=0, le=1500)
    fats: float | None = Field(default=None, ge=0, le=1000)
    fiber: float | None = Field(default=None, ge=0, le=500)
    quantity_grams: float | None = Field(default=None, gt=0, le=5000)
    servings_count: float = Field(default=1.0, gt=0, le=50)
    preparation_method: str | None = None
    serving_label: str | None = None


class MealCreateRequest(BaseModel):
    meal_type: str = Field(pattern="^(breakfast|lunch|dinner|snacks)$")
    meal_name: str = Field(min_length=1, max_length=160)
    date_str: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    notes: str | None = Field(default=None, max_length=500)
    items: list[MealItemInput] = Field(min_length=1)


class MealUpdateRequest(BaseModel):
    meal_type: str | None = Field(default=None, pattern="^(breakfast|lunch|dinner|snacks)$")
    meal_name: str | None = Field(default=None, min_length=1, max_length=160)
    notes: str | None = Field(default=None, max_length=500)
    items: list[MealItemInput] | None = None


async def _build_meal_items(
    db: AsyncDatabase, items: list[MealItemInput]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    built: list[dict[str, Any]] = []
    snaps: list[dict[str, Any]] = []

    for item in items:
        if item.food_id:
            fid = parse_object_id(item.food_id, "food_id")
            food = await db[Collections.FOODS].find_one({"_id": fid})
            if not food:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Food '{item.food_id}' not found.")
            grams = item.quantity_grams or (float(food.get("default_serving_grams") or 100.0) * item.servings_count)
            snap = calculate_food_item_nutrition(food, grams)
            snaps.append(snap)
            built.append(
                {
                    "food_id": food["_id"],
                    "recipe_id": None,
                    "food_name": food["name"],
                    "source": food.get("source", "ADMIN_CURATED"),
                    "external_source_id": food.get("external_source_id"),
                    "data_version": food.get("data_version", "1.0"),
                    "food_state": food.get("food_state", "mixed_dish"),
                    "preparation_method": item.preparation_method or food.get("preparation_method", "mixed_dish"),
                    "serving_label": item.serving_label or f"{round(grams, 1)} g",
                    "quantity_grams": round(grams, 2),
                    "servings_count": item.servings_count,
                    "confidence": 1.0,
                    "nutrition_snapshot": snap,
                }
            )
        elif item.recipe_id:
            rid = parse_object_id(item.recipe_id, "recipe_id")
            recipe = await db[Collections.RECIPES].find_one({"_id": rid})
            if not recipe:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Recipe '{item.recipe_id}' not found.")
            per_srv = recipe.get("per_serving_nutrition")
            if not per_srv:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Recipe nutrition snapshot missing.")
            snap = scale_nutrition_snapshot(per_srv, item.servings_count)
            snaps.append(snap)
            built.append(
                {
                    "food_id": None,
                    "recipe_id": recipe["_id"],
                    "food_name": recipe["title"],
                    "source": "NUTRIVISION_RECIPE",
                    "external_source_id": str(recipe["_id"]),
                    "data_version": "1.0",
                    "food_state": "mixed_dish",
                    "preparation_method": "recipe",
                    "serving_label": item.serving_label or f"{item.servings_count} serving(s)",
                    "quantity_grams": round(float(per_srv.get("quantity_grams") or 250.0) * item.servings_count, 2),
                    "servings_count": item.servings_count,
                    "confidence": 1.0,
                    "nutrition_snapshot": snap,
                }
            )
        elif item.food_name and item.calories is not None:
            servings_mult = max(0.1, float(item.servings_count or 1.0))
            grams = round(float(item.quantity_grams or 100.0) * servings_mult, 2)
            macros = empty_nutrient_map(MACRO_CODES)
            macros["healthy_fats"] = None
            macros["calories"] = round(float(item.calories) * servings_mult, 1)
            if item.protein is not None:
                macros["protein"] = round(float(item.protein) * servings_mult, 2)
            if item.carbohydrates is not None:
                macros["total_carbohydrates"] = round(float(item.carbohydrates) * servings_mult, 2)
            if item.fats is not None:
                macros["total_fats"] = round(float(item.fats) * servings_mult, 2)
            if item.fiber is not None:
                macros["dietary_fiber"] = round(float(item.fiber) * servings_mult, 2)

            vits = empty_nutrient_map(VITAMIN_CODES)
            mins = empty_nutrient_map(MINERAL_CODES)
            unavailable = [k for k, v in macros.items() if v is None] + VITAMIN_CODES + MINERAL_CODES
            snap = {
                "macronutrients": macros,
                "vitamins": vits,
                "minerals": mins,
                "unavailable_nutrients": unavailable,
                "partial_nutrients": [],
                "quantity_grams": grams,
            }
            snaps.append(snap)
            built.append(
                {
                    "food_id": None,
                    "recipe_id": None,
                    "food_name": item.food_name.strip(),
                    "source": "USER_CUSTOM_ENTRY",
                    "external_source_id": None,
                    "data_version": "1.0",
                    "food_state": "mixed_dish",
                    "preparation_method": item.preparation_method or "custom",
                    "serving_label": item.serving_label or f"{round(grams, 1)} g",
                    "quantity_grams": grams,
                    "servings_count": item.servings_count,
                    "confidence": 1.0,
                    "nutrition_snapshot": snap,
                }
            )
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Each meal item must specify food_id, recipe_id, or food_name with calories.",
            )

    total = aggregate_nutrition_snapshots(snaps)
    return built, total


@router.get("")
async def list_meals(
    date_str: str | None = Query(default=None),
    start_date: str | None = Query(default=None),
    end_date: str | None = Query(default=None),
    meal_type: str | None = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    q: dict[str, Any] = {"user_id": current_user["_id"]}
    if date_str:
        q["date_str"] = date_str
    elif start_date or end_date:
        date_range: dict[str, str] = {}
        if start_date:
            date_range["$gte"] = start_date
        if end_date:
            date_range["$lte"] = end_date
        q["date_str"] = date_range
    if meal_type:
        q["meal_type"] = meal_type

    docs, total = await asyncio.gather(
        db[Collections.MEALS].find(q).sort("consumed_at", -1).skip(skip).limit(limit).to_list(length=limit),
        db[Collections.MEALS].count_documents(q),
    )
    return {
        "items": [serialize_doc(d) for d in docs],
        "total": total,
        "skip": skip,
        "limit": limit,
        "has_more": (skip + len(docs)) < total,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_meal(
    payload: MealCreateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    uid = current_user["_id"]
    built_items, total_nutrition = await _build_meal_items(db, payload.items)
    now = utc_now()
    date_str = payload.date_str or today_utc_str()

    meal_doc = {
        "_id": ObjectId(),
        "user_id": uid,
        "meal_type": payload.meal_type,
        "meal_name": payload.meal_name.strip(),
        "consumed_at": now,
        "date_str": date_str,
        "scan_id": None,
        "image_id": None,
        "items": built_items,
        "total_nutrition": total_nutrition,
        "notes": payload.notes,
        "status": "confirmed",
        "created_at": now,
        "updated_at": now,
    }

    async def _save(session):
        await db[Collections.MEALS].insert_one(meal_doc, session=session)
        await recompute_daily_summary(db, uid, date_str, session=session)

    await run_with_optional_transaction(db, _save)
    return {"message": "Meal logged with verified nutrition snapshot.", "meal": serialize_doc(meal_doc)}


@router.get("/{meal_id}")
async def get_meal_detail(
    meal_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    mid = parse_object_id(meal_id, "meal_id")
    meal = await db[Collections.MEALS].find_one({"_id": mid})
    if not meal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meal not found.")
    if meal["user_id"] != current_user["_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to this meal.")
    return {"meal": serialize_doc(meal)}


@router.put("/{meal_id}")
@router.patch("/{meal_id}")
async def update_meal(
    meal_id: str,
    payload: MealUpdateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    mid = parse_object_id(meal_id, "meal_id")
    uid = current_user["_id"]
    meal = await db[Collections.MEALS].find_one({"_id": mid})
    if not meal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meal not found.")
    if meal["user_id"] != uid:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to this meal.")

    updates: dict[str, Any] = {"updated_at": utc_now()}
    if payload.meal_type:
        updates["meal_type"] = payload.meal_type
    if payload.meal_name:
        updates["meal_name"] = payload.meal_name.strip()
    if payload.notes is not None:
        updates["notes"] = payload.notes
    if payload.items is not None:
        built_items, total_nutrition = await _build_meal_items(db, payload.items)
        updates["items"] = built_items
        updates["total_nutrition"] = total_nutrition

    async def _update(session):
        await db[Collections.MEALS].update_one({"_id": mid}, {"$set": updates}, session=session)
        await recompute_daily_summary(db, uid, meal["date_str"], session=session)

    await run_with_optional_transaction(db, _update)
    updated = await db[Collections.MEALS].find_one({"_id": mid})
    return {"message": "Meal updated.", "meal": serialize_doc(updated)}


@router.delete("/{meal_id}", response_model=MessageResponse)
async def delete_meal(
    meal_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    mid = parse_object_id(meal_id, "meal_id")
    uid = current_user["_id"]
    meal = await db[Collections.MEALS].find_one({"_id": mid})
    if not meal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meal not found.")
    if meal["user_id"] != uid:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to this meal.")

    async def _delete(session):
        await db[Collections.MEALS].delete_one({"_id": mid}, session=session)
        await recompute_daily_summary(db, uid, meal["date_str"], session=session)

    await run_with_optional_transaction(db, _delete)
    return MessageResponse(message="Meal deleted.")
