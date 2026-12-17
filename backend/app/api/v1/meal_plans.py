"""AI Meal Planner and Grocery List endpoints (/api/v1/meal-plans)."""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import parse_object_id, serialize_doc, utc_now
from app.services.meal_planner_service import generate_seven_day_meal_plan

router = APIRouter(prefix="/meal-plans", tags=["Meal Plans"])


class GenerateMealPlanRequest(BaseModel):
    cuisine: str | None = None
    max_cook_time_min: int | None = Field(default=None, ge=10, le=180)
    budget_pref: str | None = None
    dietary_override: str | None = None


class GroceryUpdateRequest(BaseModel):
    food_id: str
    checked: bool


@router.get("")
async def list_my_meal_plans(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    plans = (
        await db[Collections.MEAL_PLANS]
        .find({"user_id": current_user["_id"]})
        .sort("created_at", -1)
        .limit(10)
        .to_list(length=10)
    )
    return {"items": [serialize_doc(p) for p in plans]}


@router.post("/generate", status_code=status.HTTP_201_CREATED)
async def create_seven_day_meal_plan(
    payload: GenerateMealPlanRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    plan = await generate_seven_day_meal_plan(
        db=db,
        user_id=current_user["_id"],
        cuisine_filter=payload.cuisine,
        max_cook_time_min=payload.max_cook_time_min,
        budget_pref=payload.budget_pref,
        dietary_override=payload.dietary_override,
    )
    return {"message": "7-day meal plan and grocery list generated.", "meal_plan": serialize_doc(plan)}


@router.get("/{plan_id}")
async def get_meal_plan_detail(
    plan_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    pid = parse_object_id(plan_id, "plan_id")
    plan = await db[Collections.MEAL_PLANS].find_one({"_id": pid})
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meal plan not found.")
    if plan["user_id"] != current_user["_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to this meal plan.")
    return {"meal_plan": serialize_doc(plan)}


@router.patch("/{plan_id}/grocery")
async def toggle_grocery_item(
    plan_id: str,
    payload: GroceryUpdateRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    pid = parse_object_id(plan_id, "plan_id")
    plan = await db[Collections.MEAL_PLANS].find_one({"_id": pid, "user_id": current_user["_id"]})
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meal plan not found.")

    grocery = plan.get("grocery_list") or []
    updated = False
    for item in grocery:
        if item.get("food_id") == payload.food_id:
            item["checked"] = payload.checked
            updated = True
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Grocery item not found.")

    await db[Collections.MEAL_PLANS].update_one(
        {"_id": pid},
        {"$set": {"grocery_list": grocery, "updated_at": utc_now()}},
    )
    return {"message": "Grocery list updated.", "grocery_list": grocery}
