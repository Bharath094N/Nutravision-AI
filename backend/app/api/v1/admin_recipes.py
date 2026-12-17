"""Admin Recipe Management using centralized Python Nutrition Engine (/api/v1/admin/recipes)."""

import re
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_admin
from app.core.config import get_settings
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.integrations.storage import StorageService, read_upload_bounded, validate_and_inspect_image
from app.models.common import parse_object_id, serialize_doc, slugify, utc_now
from app.nutrition.engine import calculate_recipe_nutrition
from app.schemas.common import MessageResponse
from app.services.audit_service import log_admin_activity

router = APIRouter(prefix="/admin/recipes", tags=["Admin Recipes"])


class RecipeIngredientInput(BaseModel):
    food_id: str
    weight_grams: float = Field(gt=0, le=10000)
    preparation_note: str = Field(default="", max_length=120)


class RecipeUpsertRequest(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    description: str = Field(default="", max_length=1000)
    cuisine: str = Field(default="Indian", max_length=60)
    diet_classification: str = Field(default="vegetarian", pattern="^(vegetarian|vegan|eggetarian|non_vegetarian)$")
    category: str = Field(default="lunch", max_length=60)
    prep_time_min: int = Field(default=15, ge=0, le=360)
    cook_time_min: int = Field(default=20, ge=0, le=360)
    servings: int = Field(default=2, ge=1, le=50)
    instructions: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    ingredients: list[RecipeIngredientInput] = Field(min_length=1)
    is_published: bool = True
    is_verified: bool = True
    image_url: str | None = None


async def _resolve_and_compute_recipe(
    db: AsyncDatabase,
    ingredients: list[RecipeIngredientInput],
    servings: int,
) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
    pairs: list[tuple[dict[str, Any], float]] = []
    ing_docs: list[dict[str, Any]] = []

    for idx, ing in enumerate(ingredients):
        fid = parse_object_id(ing.food_id, "food_id")
        food = await db[Collections.FOODS].find_one({"_id": fid})
        if not food:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Ingredient food '{ing.food_id}' not found.",
            )
        pairs.append((food, ing.weight_grams))
        ing_docs.append(
            {
                "food_id": fid,
                "food_name": food["name"],
                "weight_grams": round(ing.weight_grams, 2),
                "preparation_note": ing.preparation_note.strip(),
                "order_index": idx,
            }
        )

    total_nutrition, per_serving_nutrition = calculate_recipe_nutrition(pairs, servings)
    return ing_docs, total_nutrition, per_serving_nutrition


@router.get("")
async def list_recipes_admin(
    q: str = Query(default="", max_length=120),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    query: dict[str, Any] = {}
    if q.strip():
        escaped = re.escape(q.strip())
        query["$or"] = [
            {"title": {"$regex": escaped, "$options": "i"}},
            {"cuisine": {"$regex": escaped, "$options": "i"}},
        ]
    docs = await db[Collections.RECIPES].find(query).sort("updated_at", -1).limit(100).to_list(length=100)
    return {"items": [serialize_doc(d) for d in docs]}


@router.get("/{recipe_id}")
async def get_recipe_admin(
    recipe_id: str,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    rid = parse_object_id(recipe_id, "recipe_id")
    recipe = await db[Collections.RECIPES].find_one({"_id": rid})
    if not recipe:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipe not found.")
    ingredients = await db[Collections.RECIPE_INGREDIENTS].find({"recipe_id": rid}).sort("order_index", 1).to_list(length=100)
    return {"recipe": serialize_doc(recipe), "ingredients": [serialize_doc(i) for i in ingredients]}


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_recipe_admin(
    payload: RecipeUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    ing_docs, total_nut, per_srv_nut = await _resolve_and_compute_recipe(
        db, payload.ingredients, payload.servings
    )
    now = utc_now()
    recipe_id = ObjectId()
    doc = {
        "_id": recipe_id,
        "title": payload.title.strip(),
        "slug": f"{slugify(payload.title)}-{str(recipe_id)[-6:]}",
        "description": payload.description.strip(),
        "cuisine": payload.cuisine.strip(),
        "diet_classification": payload.diet_classification,
        "category": payload.category.strip().lower(),
        "prep_time_min": payload.prep_time_min,
        "cook_time_min": payload.cook_time_min,
        "servings": payload.servings,
        "instructions": [s.strip() for s in payload.instructions if s.strip()],
        "image_url": payload.image_url,
        "tags": [t.strip() for t in payload.tags if t.strip()],
        "total_nutrition": total_nut,
        "per_serving_nutrition": per_srv_nut,
        "is_published": payload.is_published,
        "is_verified": payload.is_verified,
        "popularity_score": 50,
        "created_by": current_admin["_id"],
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.RECIPES].insert_one(doc)
    for ing in ing_docs:
        ing["recipe_id"] = recipe_id
    if ing_docs:
        await db[Collections.RECIPE_INGREDIENTS].insert_many(ing_docs)

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="create_recipe",
        resource_type="recipes",
        resource_id=str(recipe_id),
        details={"title": doc["title"]},
        request=request,
    )
    return {
        "message": "Recipe created and nutrition calculated.",
        "recipe": serialize_doc(doc),
        "ingredients": [serialize_doc(i) for i in ing_docs],
    }


@router.put("/{recipe_id}")
async def update_recipe_admin(
    recipe_id: str,
    payload: RecipeUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    rid = parse_object_id(recipe_id, "recipe_id")
    existing = await db[Collections.RECIPES].find_one({"_id": rid})
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipe not found.")

    ing_docs, total_nut, per_srv_nut = await _resolve_and_compute_recipe(
        db, payload.ingredients, payload.servings
    )
    now = utc_now()
    updates = {
        "title": payload.title.strip(),
        "description": payload.description.strip(),
        "cuisine": payload.cuisine.strip(),
        "diet_classification": payload.diet_classification,
        "category": payload.category.strip().lower(),
        "prep_time_min": payload.prep_time_min,
        "cook_time_min": payload.cook_time_min,
        "servings": payload.servings,
        "instructions": [s.strip() for s in payload.instructions if s.strip()],
        "image_url": payload.image_url if payload.image_url is not None else existing.get("image_url"),
        "tags": [t.strip() for t in payload.tags if t.strip()],
        "total_nutrition": total_nut,
        "per_serving_nutrition": per_srv_nut,
        "is_published": payload.is_published,
        "is_verified": payload.is_verified,
        "updated_at": now,
    }
    await db[Collections.RECIPES].update_one({"_id": rid}, {"$set": updates})
    await db[Collections.RECIPE_INGREDIENTS].delete_many({"recipe_id": rid})
    for ing in ing_docs:
        ing["recipe_id"] = rid
    if ing_docs:
        await db[Collections.RECIPE_INGREDIENTS].insert_many(ing_docs)

    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_recipe",
        resource_type="recipes",
        resource_id=recipe_id,
        details={"title": updates["title"]},
        request=request,
    )
    updated = await db[Collections.RECIPES].find_one({"_id": rid})
    return {
        "message": "Recipe updated and nutrition recalculated.",
        "recipe": serialize_doc(updated),
        "ingredients": [serialize_doc(i) for i in ing_docs],
    }


@router.post("/{recipe_id}/image")
async def upload_recipe_image(
    recipe_id: str,
    request: Request,
    file: UploadFile = File(...),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    rid = parse_object_id(recipe_id, "recipe_id")
    recipe = await db[Collections.RECIPES].find_one({"_id": rid})
    if not recipe:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipe not found.")
    data = await read_upload_bounded(file, get_settings().MAX_IMAGE_SIZE_BYTES, "Recipe image")
    processed_bytes, meta = validate_and_inspect_image(data, file.content_type)
    storage = StorageService()
    stored = await storage.upload_private_image(f"recipe_{recipe_id}", processed_bytes, meta)
    image_url = f"/api/v1/recipes/{recipe_id}/image"
    await db[Collections.RECIPES].update_one(
        {"_id": rid},
        {
            "$set": {
                "image_url": image_url,
                "image_storage": {
                    "storage_provider": stored["storage_provider"],
                    "storage_key": stored["storage_key"],
                    "mime_type": meta["mime_type"],
                },
                "updated_at": utc_now(),
            }
        },
    )
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="upload_recipe_image",
        resource_type="recipes",
        resource_id=recipe_id,
        request=request,
    )
    return {"message": "Recipe image uploaded.", "image_url": image_url}


@router.delete("/{recipe_id}", response_model=MessageResponse)
async def delete_recipe_admin(
    recipe_id: str,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    rid = parse_object_id(recipe_id, "recipe_id")
    res = await db[Collections.RECIPES].delete_one({"_id": rid})
    if res.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Recipe not found.")
    await db[Collections.RECIPE_INGREDIENTS].delete_many({"recipe_id": rid})
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="delete_recipe",
        resource_type="recipes",
        resource_id=recipe_id,
        request=request,
    )
    return MessageResponse(message="Recipe deleted.")
