"""Admin Food Database CRUD, Verification, and Publishing (/api/v1/admin/foods)."""

import math
import re
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, Field
from pymongo import UpdateOne
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_admin
from app.core.config import get_settings
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.integrations.storage import StorageService, read_upload_bounded, validate_and_inspect_image
from app.models.common import parse_object_id, serialize_doc, slugify, utc_now
from app.nutrition.constants import ALL_NUTRIENT_SPECS, MACRO_CODES, MINERAL_CODES, VITAMIN_CODES
from app.schemas.common import MessageResponse
from app.services.audit_service import log_admin_activity

router = APIRouter(prefix="/admin/foods", tags=["Admin Foods"])


class ServingSizeInput(BaseModel):
    label: str = Field(min_length=1, max_length=60)
    grams: float = Field(gt=0, le=5000)
    is_default: bool = False


class FoodUpsertRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str = Field(default="", max_length=1000)
    aliases: list[str] = Field(default_factory=list)
    category_id: str | None = None
    category_name: str = Field(default="General", min_length=2, max_length=80)
    cuisine: str = Field(default="Indian", max_length=60)
    diet_classification: str = Field(default="vegetarian", pattern="^(vegetarian|vegan|eggetarian|non_vegetarian)$")
    preparation_method: str = Field(default="mixed_dish", max_length=50)
    food_state: str = Field(default="mixed_dish", max_length=40)
    default_serving_grams: float = Field(default=100.0, gt=0, le=5000)
    serving_sizes: list[ServingSizeInput] = Field(default_factory=lambda: [ServingSizeInput(label="100 g", grams=100.0, is_default=True)])
    macronutrients_per_100g: dict[str, float | None] = Field(default_factory=dict)
    vitamins_per_100g: dict[str, float | None] = Field(default_factory=dict)
    minerals_per_100g: dict[str, float | None] = Field(default_factory=dict)
    allergen_tags: list[str] = Field(default_factory=list)
    source: str = Field(default="ADMIN_CURATED", max_length=60)
    external_source_id: str | None = None
    verification_status: str = Field(default="pending_review", pattern="^(verified|pending_review|draft|rejected)$")
    is_published: bool = True
    data_version: str = Field(default="1.0", max_length=20)
    image_url: str | None = None


def _normalize_nutrient_group(raw: dict[str, float | None], allowed_codes: list[str]) -> dict[str, float | None]:
    return {code: (float(raw[code]) if code in raw and raw[code] is not None else None) for code in allowed_codes}


async def sync_food_nutrients_collection(
    db: AsyncDatabase,
    food_id: ObjectId,
    macros: dict[str, float | None],
    vits: dict[str, float | None],
    mins: dict[str, float | None],
    source: str,
    data_version: str,
    is_verified: bool,
) -> None:
    """Keep normalized food_nutrients rows synchronized with food composition maps."""
    now = utc_now()
    nutrients_docs = await db[Collections.NUTRIENTS].find().to_list(length=100)
    nutrient_id_by_code = {n["code"]: n["_id"] for n in nutrients_docs}

    combined = {**macros, **vits, **mins}
    ops = [
        UpdateOne(
            {"food_id": food_id, "nutrient_code": spec["code"]},
            {
                "$set": {
                    "food_id": food_id,
                    "nutrient_id": nutrient_id_by_code.get(spec["code"]),
                    "nutrient_code": spec["code"],
                    "amount_per_100g": combined.get(spec["code"]),
                    "unit": spec["unit"],
                    "source": source,
                    "data_version": data_version,
                    "is_verified": is_verified,
                    "updated_at": now,
                }
            },
            upsert=True,
        )
        for spec in ALL_NUTRIENT_SPECS
    ]
    if ops:
        await db[Collections.FOOD_NUTRIENTS].bulk_write(ops, ordered=False)


@router.get("")
async def list_foods_admin(
    q: str = Query(default="", max_length=120),
    category: str | None = Query(default=None),
    cuisine: str | None = Query(default=None),
    diet: str | None = Query(default=None),
    verification_status: str | None = Query(default=None),
    is_published: bool | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    query: dict[str, Any] = {}
    if q.strip():
        escaped = re.escape(q.strip())
        query["$or"] = [
            {"name": {"$regex": escaped, "$options": "i"}},
            {"aliases": {"$regex": escaped, "$options": "i"}},
            {"external_source_id": {"$regex": escaped, "$options": "i"}},
        ]
    if category and category.lower() != "all":
        query["category_name"] = {"$regex": f"^{re.escape(category)}$", "$options": "i"}
    if cuisine and cuisine.lower() != "all":
        query["cuisine"] = {"$regex": re.escape(cuisine), "$options": "i"}
    if diet and diet.lower() != "all":
        query["diet_classification"] = diet.lower()
    if verification_status and verification_status.lower() != "all":
        query["verification_status"] = verification_status.lower()
    if is_published is not None:
        query["is_published"] = is_published

    total = await db[Collections.FOODS].count_documents(query)
    skip = (page - 1) * page_size
    docs = (
        await db[Collections.FOODS]
        .find(query)
        .sort("updated_at", -1)
        .skip(skip)
        .limit(page_size)
        .to_list(length=page_size)
    )
    return {
        "items": [serialize_doc(d) for d in docs],
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": math.ceil(total / page_size) if total else 0,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_food_admin(
    payload: FoodUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    food_id = ObjectId()
    macros = _normalize_nutrient_group(payload.macronutrients_per_100g, MACRO_CODES)
    vits = _normalize_nutrient_group(payload.vitamins_per_100g, VITAMIN_CODES)
    mins = _normalize_nutrient_group(payload.minerals_per_100g, MINERAL_CODES)

    category_oid = parse_object_id(payload.category_id, "category_id") if payload.category_id else None
    doc = {
        "_id": food_id,
        "name": payload.name.strip(),
        "slug": f"{slugify(payload.name)}-{str(food_id)[-6:]}",
        "aliases": [a.strip() for a in payload.aliases if a.strip()],
        "description": payload.description.strip(),
        "category_id": category_oid,
        "category_name": payload.category_name.strip(),
        "cuisine": payload.cuisine.strip(),
        "diet_classification": payload.diet_classification,
        "preparation_method": payload.preparation_method,
        "food_state": payload.food_state,
        "default_serving_grams": payload.default_serving_grams,
        "serving_sizes": [s.model_dump() for s in payload.serving_sizes],
        "macronutrients_per_100g": macros,
        "vitamins_per_100g": vits,
        "minerals_per_100g": mins,
        "allergen_tags": payload.allergen_tags,
        "image_url": payload.image_url,
        "source": payload.source,
        "external_source_id": payload.external_source_id,
        "verification_status": payload.verification_status,
        "is_published": payload.is_published,
        "data_version": payload.data_version,
        "created_by": current_admin["_id"],
        "verified_by": current_admin["_id"] if payload.verification_status == "verified" else None,
        "created_at": now,
        "updated_at": now,
    }
    await db[Collections.FOODS].insert_one(doc)
    await sync_food_nutrients_collection(
        db, food_id, macros, vits, mins, payload.source, payload.data_version, payload.verification_status == "verified"
    )
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="create_food",
        resource_type="foods",
        resource_id=str(food_id),
        details={"name": doc["name"], "verification_status": doc["verification_status"]},
        request=request,
    )
    return {"message": "Food record created.", "food": serialize_doc(doc)}


@router.get("/{food_id}")
async def get_food_admin(
    food_id: str,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    fid = parse_object_id(food_id, "food_id")
    food = await db[Collections.FOODS].find_one({"_id": fid})
    if not food:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food not found.")
    return {"food": serialize_doc(food)}


@router.put("/{food_id}")
async def update_food_admin(
    food_id: str,
    payload: FoodUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Update food record. Historical confirmed meals remain untouched because meals store immutable snapshots."""
    fid = parse_object_id(food_id, "food_id")
    existing = await db[Collections.FOODS].find_one({"_id": fid})
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food not found.")

    now = utc_now()
    macros = _normalize_nutrient_group(payload.macronutrients_per_100g, MACRO_CODES)
    vits = _normalize_nutrient_group(payload.vitamins_per_100g, VITAMIN_CODES)
    mins = _normalize_nutrient_group(payload.minerals_per_100g, MINERAL_CODES)
    category_oid = parse_object_id(payload.category_id, "category_id") if payload.category_id else existing.get("category_id")

    updates = {
        "name": payload.name.strip(),
        "aliases": [a.strip() for a in payload.aliases if a.strip()],
        "description": payload.description.strip(),
        "category_id": category_oid,
        "category_name": payload.category_name.strip(),
        "cuisine": payload.cuisine.strip(),
        "diet_classification": payload.diet_classification,
        "preparation_method": payload.preparation_method,
        "food_state": payload.food_state,
        "default_serving_grams": payload.default_serving_grams,
        "serving_sizes": [s.model_dump() for s in payload.serving_sizes],
        "macronutrients_per_100g": macros,
        "vitamins_per_100g": vits,
        "minerals_per_100g": mins,
        "allergen_tags": payload.allergen_tags,
        "image_url": payload.image_url if payload.image_url is not None else existing.get("image_url"),
        "source": payload.source,
        "external_source_id": payload.external_source_id,
        "verification_status": payload.verification_status,
        "is_published": payload.is_published,
        "data_version": payload.data_version,
        "verified_by": current_admin["_id"] if payload.verification_status == "verified" else existing.get("verified_by"),
        "updated_at": now,
    }
    await db[Collections.FOODS].update_one({"_id": fid}, {"$set": updates})
    await sync_food_nutrients_collection(
        db, fid, macros, vits, mins, payload.source, payload.data_version, payload.verification_status == "verified"
    )
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_food",
        resource_type="foods",
        resource_id=food_id,
        details={"name": updates["name"], "data_version": payload.data_version},
        request=request,
    )
    updated = await db[Collections.FOODS].find_one({"_id": fid})
    return {"message": "Food record updated.", "food": serialize_doc(updated)}


@router.post("/{food_id}/verify")
async def verify_food_admin(
    food_id: str,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    fid = parse_object_id(food_id, "food_id")
    res = await db[Collections.FOODS].update_one(
        {"_id": fid},
        {
            "$set": {
                "verification_status": "verified",
                "verified_by": current_admin["_id"],
                "is_published": True,
                "updated_at": utc_now(),
            }
        },
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food not found.")
    await db[Collections.FOOD_NUTRIENTS].update_many(
        {"food_id": fid}, {"$set": {"is_verified": True, "updated_at": utc_now()}}
    )
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="verify_food",
        resource_type="foods",
        resource_id=food_id,
        request=request,
    )
    food = await db[Collections.FOODS].find_one({"_id": fid})
    return {"message": "Food record verified and published.", "food": serialize_doc(food)}


@router.post("/{food_id}/publish")
async def toggle_publish_food(
    food_id: str,
    request: Request,
    is_published: bool = Query(...),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    fid = parse_object_id(food_id, "food_id")
    res = await db[Collections.FOODS].update_one(
        {"_id": fid},
        {"$set": {"is_published": is_published, "updated_at": utc_now()}},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food not found.")
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="publish_food" if is_published else "unpublish_food",
        resource_type="foods",
        resource_id=food_id,
        request=request,
    )
    food = await db[Collections.FOODS].find_one({"_id": fid})
    return {"message": "Food publication status updated.", "food": serialize_doc(food)}


@router.post("/{food_id}/image")
async def upload_food_reference_image(
    food_id: str,
    request: Request,
    file: UploadFile = File(...),
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    fid = parse_object_id(food_id, "food_id")
    food = await db[Collections.FOODS].find_one({"_id": fid})
    if not food:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food not found.")
    data = await read_upload_bounded(file, get_settings().MAX_IMAGE_SIZE_BYTES, "Food image")
    processed_bytes, meta = validate_and_inspect_image(data, file.content_type)
    storage = StorageService()
    stored = await storage.upload_private_image(f"catalog_food_{food_id}", processed_bytes, meta)
    image_url = f"/api/v1/foods/{food_id}/image"
    await db[Collections.FOODS].update_one(
        {"_id": fid},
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
        action="upload_food_image",
        resource_type="foods",
        resource_id=food_id,
        request=request,
    )
    return {"message": "Food image uploaded.", "image_url": image_url}


@router.delete("/{food_id}", response_model=MessageResponse)
async def delete_food_admin(
    food_id: str,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    fid = parse_object_id(food_id, "food_id")
    res = await db[Collections.FOODS].delete_one({"_id": fid})
    if res.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food not found.")
    await db[Collections.FOOD_NUTRIENTS].delete_many({"food_id": fid})
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="delete_food",
        resource_type="foods",
        resource_id=food_id,
        request=request,
    )
    return MessageResponse(message="Food record deleted.")
