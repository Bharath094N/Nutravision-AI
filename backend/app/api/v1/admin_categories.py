"""Admin Food Categories and Allergens Management (/api/v1/admin/categories)."""

from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_admin
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import parse_object_id, serialize_doc, slugify, utc_now
from app.schemas.common import MessageResponse
from app.services.audit_service import log_admin_activity

router = APIRouter(prefix="/admin/categories", tags=["Admin Categories"])


class CategoryUpsertRequest(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=400)
    icon: str = Field(default="utensils", max_length=40)
    display_order: int = Field(default=10, ge=0, le=500)
    is_active: bool = True


class AllergenCreateRequest(BaseModel):
    code: str = Field(min_length=2, max_length=40)
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=300)


@router.get("")
async def list_categories_admin(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    cats = await db[Collections.FOOD_CATEGORIES].find().sort("display_order", 1).to_list(length=100)
    allergens = await db[Collections.ALLERGENS].find().sort("name", 1).to_list(length=100)
    return {
        "items": [serialize_doc(c) for c in cats],
        "allergens": [serialize_doc(a) for a in allergens],
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_category_admin(
    payload: CategoryUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    slug = slugify(payload.name)
    if await db[Collections.FOOD_CATEGORIES].find_one({"slug": slug}):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Category already exists.")
    doc = {
        "_id": ObjectId(),
        "name": payload.name.strip(),
        "slug": slug,
        "description": payload.description.strip(),
        "parent_category_id": None,
        "icon": payload.icon,
        "display_order": payload.display_order,
        "is_active": payload.is_active,
        "created_at": utc_now(),
    }
    await db[Collections.FOOD_CATEGORIES].insert_one(doc)
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="create_category",
        resource_type="food_categories",
        resource_id=str(doc["_id"]),
        details={"name": doc["name"]},
        request=request,
    )
    return {"message": "Category created.", "category": serialize_doc(doc)}


@router.put("/{category_id}")
async def update_category_admin(
    category_id: str,
    payload: CategoryUpsertRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    cid = parse_object_id(category_id, "category_id")
    res = await db[Collections.FOOD_CATEGORIES].update_one(
        {"_id": cid},
        {
            "$set": {
                "name": payload.name.strip(),
                "description": payload.description.strip(),
                "icon": payload.icon,
                "display_order": payload.display_order,
                "is_active": payload.is_active,
            }
        },
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found.")
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_category",
        resource_type="food_categories",
        resource_id=category_id,
        request=request,
    )
    updated = await db[Collections.FOOD_CATEGORIES].find_one({"_id": cid})
    return {"message": "Category updated.", "category": serialize_doc(updated)}


@router.delete("/{category_id}", response_model=MessageResponse)
async def delete_category_admin(
    category_id: str,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    cid = parse_object_id(category_id, "category_id")
    res = await db[Collections.FOOD_CATEGORIES].delete_one({"_id": cid})
    if res.deleted_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found.")
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="delete_category",
        resource_type="food_categories",
        resource_id=category_id,
        request=request,
    )
    return MessageResponse(message="Category deleted.")


@router.post("/allergens", status_code=status.HTTP_201_CREATED)
async def create_allergen_admin(
    payload: AllergenCreateRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    code = slugify(payload.code)
    if await db[Collections.ALLERGENS].find_one({"code": code}):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Allergen code already exists.")
    doc = {
        "_id": ObjectId(),
        "code": code,
        "name": payload.name.strip(),
        "description": payload.description.strip(),
        "severity_note": "Standard dietary allergen tag",
    }
    await db[Collections.ALLERGENS].insert_one(doc)
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="create_allergen",
        resource_type="allergens",
        resource_id=str(doc["_id"]),
        request=request,
    )
    return {"message": "Allergen created.", "allergen": serialize_doc(doc)}
