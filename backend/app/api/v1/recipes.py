"""User Recipe Discovery and Detail endpoints (/api/v1/recipes)."""

import math
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.integrations.storage import StorageService
from app.models.common import parse_object_id, serialize_doc

router = APIRouter(prefix="/recipes", tags=["Recipes"])


@router.get("")
async def list_published_recipes(
    q: str = Query(default="", max_length=120),
    cuisine: str | None = Query(default=None),
    diet: str | None = Query(default=None),
    category: str | None = Query(default=None),
    max_time_min: int | None = Query(default=None, ge=5, le=300),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=50),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    query: dict[str, Any] = {"is_published": True}
    if q.strip():
        escaped = re.escape(q.strip())
        query["$or"] = [
            {"title": {"$regex": escaped, "$options": "i"}},
            {"description": {"$regex": escaped, "$options": "i"}},
            {"tags": {"$regex": escaped, "$options": "i"}},
        ]
    if cuisine and cuisine.lower() != "all":
        query["cuisine"] = {"$regex": re.escape(cuisine), "$options": "i"}
    if diet and diet.lower() != "all":
        query["diet_classification"] = diet.lower()
    if category and category.lower() != "all":
        query["category"] = {"$regex": re.escape(category), "$options": "i"}

    docs = await db[Collections.RECIPES].find(query).sort("popularity_score", -1).to_list(length=200)
    if max_time_min:
        docs = [
            d for d in docs
            if (int(d.get("prep_time_min") or 0) + int(d.get("cook_time_min") or 0)) <= max_time_min
        ]

    total = len(docs)
    start = (page - 1) * page_size
    page_docs = docs[start : start + page_size]

    return {
        "items": [serialize_doc(d) for d in page_docs],
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": math.ceil(total / page_size) if total else 0,
    }


@router.get("/{recipe_id}")
async def get_recipe_detail(
    recipe_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    rid = parse_object_id(recipe_id, "recipe_id")
    recipe = await db[Collections.RECIPES].find_one({"_id": rid, "is_published": True})
    if not recipe:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipe not found.")

    ingredients = await db[Collections.RECIPE_INGREDIENTS].find({"recipe_id": rid}).sort("order_index", 1).to_list(length=100)
    return {
        "recipe": serialize_doc(recipe),
        "ingredients": [serialize_doc(i) for i in ingredients],
    }


@router.get("/{recipe_id}/image")
async def get_recipe_image(
    recipe_id: str,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> Response:
    rid = parse_object_id(recipe_id, "recipe_id")
    recipe = await db[Collections.RECIPES].find_one({"_id": rid, "is_published": True})
    if not recipe or not recipe.get("image_storage"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipe image not found.")
    img_meta = recipe["image_storage"]
    blob = await StorageService().read_private_image(img_meta)
    return Response(
        content=blob,
        media_type=img_meta.get("mime_type", "image/jpeg"),
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=300"},
    )
