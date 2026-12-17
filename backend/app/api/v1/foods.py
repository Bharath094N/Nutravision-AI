"""User Food Database Search, Barcode Lookup, and Portion Nutrition Calculator (/api/v1/foods)."""

import math
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.integrations.nutrition_apis import (
    lookup_open_food_facts_barcode,
    search_edamam_food,
    search_usda_fdc,
)
from app.integrations.storage import StorageService
from app.models.common import parse_object_id, serialize_doc
from app.nutrition.engine import calculate_food_item_nutrition

router = APIRouter(prefix="/foods", tags=["Foods"])


class FoodNutritionPreviewRequest(BaseModel):
    food_id: str
    quantity_grams: float = Field(gt=0, le=5000)


@router.get("/categories")
async def list_food_categories(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    cats = await db[Collections.FOOD_CATEGORIES].find({"is_active": True}).sort("display_order", 1).to_list(length=100)
    return {"items": [serialize_doc(c) for c in cats]}


@router.get("/allergens")
async def list_allergens(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    items = await db[Collections.ALLERGENS].find().sort("name", 1).to_list(length=100)
    return {"items": [serialize_doc(i) for i in items]}


@router.get("/barcode/{barcode}")
async def lookup_barcode(
    barcode: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    clean_code = re.sub(r"[^0-9A-Za-z-]", "", barcode.strip())
    if not clean_code:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid barcode.")

    cached = await db[Collections.BARCODE_PRODUCTS].find_one({"barcode": clean_code})
    if cached:
        return {"source": "mongodb_cache", "product": serialize_doc(cached)}

    off = await lookup_open_food_facts_barcode(clean_code, db=db, user_id=current_user["_id"])
    if not off:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Barcode product not found.")
    return {"source": "open_food_facts", "product": off}


@router.get("")
async def search_foods(
    q: str = Query(default="", max_length=120),
    category: str | None = Query(default=None),
    cuisine: str | None = Query(default=None),
    diet: str | None = Query(default=None),
    preparation_method: str | None = Query(default=None),
    include_external: bool = Query(default=False),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=50),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    query_filter: dict[str, Any] = {"is_published": True}
    if q.strip():
        escaped = re.escape(q.strip())
        query_filter["$or"] = [
            {"name": {"$regex": escaped, "$options": "i"}},
            {"aliases": {"$regex": escaped, "$options": "i"}},
            {"category_name": {"$regex": escaped, "$options": "i"}},
            {"description": {"$regex": escaped, "$options": "i"}},
        ]
    if category and category.lower() != "all":
        query_filter["category_name"] = {"$regex": f"^{re.escape(category)}$", "$options": "i"}
    if cuisine and cuisine.lower() != "all":
        query_filter["cuisine"] = {"$regex": re.escape(cuisine), "$options": "i"}
    if diet and diet.lower() != "all":
        query_filter["diet_classification"] = diet.lower()
    if preparation_method and preparation_method.lower() != "all":
        query_filter["preparation_method"] = preparation_method.lower()

    total = await db[Collections.FOODS].count_documents(query_filter)
    skip = (page - 1) * page_size
    docs = (
        await db[Collections.FOODS]
        .find(query_filter)
        .sort([("verification_status", 1), ("name", 1)])
        .skip(skip)
        .limit(page_size)
        .to_list(length=page_size)
    )

    external_results: list[dict[str, Any]] = []
    if include_external and q.strip() and total < 3:
        external_results.extend(await search_usda_fdc(q.strip(), db=db, user_id=current_user["_id"], limit=5))
        external_results.extend(await search_edamam_food(q.strip(), db=db, user_id=current_user["_id"]))

    return {
        "items": [serialize_doc(d) for d in docs],
        "external_items": external_results,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": math.ceil(total / page_size) if total else 0,
    }


@router.post("/calculate")
async def calculate_food_portion(
    payload: FoodNutritionPreviewRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Calculate exact 36-nutrient breakdown for a given food and weight in grams."""
    fid = parse_object_id(payload.food_id, "food_id")
    food = await db[Collections.FOODS].find_one({"_id": fid, "is_published": True})
    if not food:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Published food record not found.")

    nutrition = calculate_food_item_nutrition(food, payload.quantity_grams)
    return {
        "food_id": str(food["_id"]),
        "food_name": food["name"],
        "source": food.get("source"),
        "quantity_grams": payload.quantity_grams,
        "nutrition": nutrition,
    }


@router.get("/{food_id}")
async def get_food_detail(
    food_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    fid = parse_object_id(food_id, "food_id")
    food = await db[Collections.FOODS].find_one({"_id": fid, "is_published": True})
    if not food:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food record not found.")

    default_grams = float(food.get("default_serving_grams") or 100.0)
    per_default = calculate_food_item_nutrition(food, default_grams)
    return {
        "food": serialize_doc(food),
        "default_serving_nutrition": per_default,
    }


@router.get("/{food_id}/image")
async def get_food_image(
    food_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> Response:
    fid = parse_object_id(food_id, "food_id")
    food = await db[Collections.FOODS].find_one({"_id": fid, "is_published": True})
    if not food or not food.get("image_storage"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food image not found.")
    img_meta = food["image_storage"]
    blob = await StorageService().read_private_image(img_meta)
    return Response(
        content=blob,
        media_type=img_meta.get("mime_type", "image/jpeg"),
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=300"},
    )
