"""Admin Nutrient Definitions & Food Composition Value Management (/api/v1/admin/nutrients)."""

from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_admin
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import parse_object_id, serialize_doc, utc_now
from app.nutrition.constants import ALL_NUTRIENT_CODES, MACRO_CODES, MINERAL_CODES, VITAMIN_CODES
from app.services.audit_service import log_admin_activity

router = APIRouter(prefix="/admin/nutrients", tags=["Admin Nutrients"])


class NutrientDefinitionRequest(BaseModel):
    code: str = Field(min_length=2, max_length=50)
    name: str = Field(min_length=2, max_length=100)
    group: str = Field(pattern="^(macronutrient|fat_subtype|vitamin|mineral)$")
    unit: str = Field(min_length=1, max_length=20)
    rda_adult_male: float | None = Field(default=None, ge=0)
    rda_adult_female: float | None = Field(default=None, ge=0)
    upper_limit: float | None = Field(default=None, ge=0)
    description: str = Field(default="", max_length=500)
    display_order: int = Field(default=50, ge=1, le=500)


class FoodNutrientBulkUpdateRequest(BaseModel):
    values: dict[str, float | None]
    data_version: str | None = None
    is_verified: bool | None = None


@router.get("")
async def list_nutrients_admin(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    docs = await db[Collections.NUTRIENTS].find().sort("display_order", 1).to_list(length=200)
    return {"items": [serialize_doc(d) for d in docs]}


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_nutrient_admin(
    payload: NutrientDefinitionRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    code = payload.code.strip().lower()
    if await db[Collections.NUTRIENTS].find_one({"code": code}):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Nutrient code already exists.")
    doc = {
        "_id": ObjectId(),
        "code": code,
        "name": payload.name.strip(),
        "group": payload.group,
        "unit": payload.unit.strip(),
        "rda_adult_male": payload.rda_adult_male,
        "rda_adult_female": payload.rda_adult_female,
        "upper_limit": payload.upper_limit,
        "description": payload.description.strip(),
        "is_core": code in ALL_NUTRIENT_CODES,
        "display_order": payload.display_order,
        "updated_at": utc_now(),
    }
    await db[Collections.NUTRIENTS].insert_one(doc)
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="create_nutrient",
        resource_type="nutrients",
        resource_id=str(doc["_id"]),
        details={"code": code},
        request=request,
    )
    return {"message": "Nutrient definition added.", "nutrient": serialize_doc(doc)}


@router.put("/{nutrient_id}")
async def update_nutrient_admin(
    nutrient_id: str,
    payload: NutrientDefinitionRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    nid = parse_object_id(nutrient_id, "nutrient_id")
    res = await db[Collections.NUTRIENTS].update_one(
        {"_id": nid},
        {
            "$set": {
                "name": payload.name.strip(),
                "group": payload.group,
                "unit": payload.unit.strip(),
                "rda_adult_male": payload.rda_adult_male,
                "rda_adult_female": payload.rda_adult_female,
                "upper_limit": payload.upper_limit,
                "description": payload.description.strip(),
                "display_order": payload.display_order,
                "updated_at": utc_now(),
            }
        },
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nutrient not found.")
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_nutrient",
        resource_type="nutrients",
        resource_id=nutrient_id,
        request=request,
    )
    updated = await db[Collections.NUTRIENTS].find_one({"_id": nid})
    return {"message": "Nutrient updated.", "nutrient": serialize_doc(updated)}


@router.get("/missing-review")
async def review_missing_food_nutrients(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Audit foods for missing macronutrients, vitamins, or minerals."""
    foods = await db[Collections.FOODS].find().limit(150).to_list(length=150)
    audit_rows = []
    for f in foods:
        macros = f.get("macronutrients_per_100g") or {}
        vits = f.get("vitamins_per_100g") or {}
        mins = f.get("minerals_per_100g") or {}
        missing_macros = [c for c in MACRO_CODES if macros.get(c) is None]
        missing_vits = [c for c in VITAMIN_CODES if vits.get(c) is None]
        missing_mins = [c for c in MINERAL_CODES if mins.get(c) is None]
        total_missing = len(missing_macros) + len(missing_vits) + len(missing_mins)
        if total_missing > 0:
            audit_rows.append(
                {
                    "food_id": str(f["_id"]),
                    "name": f["name"],
                    "source": f.get("source"),
                    "data_version": f.get("data_version"),
                    "verification_status": f.get("verification_status"),
                    "missing_count": total_missing,
                    "missing_macros": missing_macros,
                    "missing_vitamins_count": len(missing_vits),
                    "missing_minerals_count": len(missing_mins),
                }
            )
    audit_rows.sort(key=lambda x: x["missing_count"], reverse=True)
    return {"items": audit_rows}


@router.get("/food/{food_id}")
async def get_food_nutrient_values(
    food_id: str,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    fid = parse_object_id(food_id, "food_id")
    food = await db[Collections.FOODS].find_one({"_id": fid})
    if not food:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food not found.")
    rows = await db[Collections.FOOD_NUTRIENTS].find({"food_id": fid}).to_list(length=100)
    return {
        "food": serialize_doc(food),
        "food_nutrients": [serialize_doc(r) for r in rows],
    }


@router.put("/food/{food_id}")
async def update_food_nutrient_values(
    food_id: str,
    payload: FoodNutrientBulkUpdateRequest,
    request: Request,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Update nutrient values per 100g on a food without altering historical confirmed meal snapshots."""
    fid = parse_object_id(food_id, "food_id")
    food = await db[Collections.FOODS].find_one({"_id": fid})
    if not food:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Food not found.")

    now = utc_now()
    macros = dict(food.get("macronutrients_per_100g") or {})
    vits = dict(food.get("vitamins_per_100g") or {})
    mins = dict(food.get("minerals_per_100g") or {})

    nutrient_docs = await db[Collections.NUTRIENTS].find(
        {"code": {"$in": list(payload.values.keys())}},
        {"code": 1, "unit": 1},
    ).to_list(length=200)
    unit_by_code = {n["code"]: n.get("unit", "mg") for n in nutrient_docs}

    for code, val in payload.values.items():
        if code not in unit_by_code and code not in MACRO_CODES and code not in VITAMIN_CODES and code not in MINERAL_CODES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unknown nutrient code '{code}'.",
            )
        clean_val = float(val) if val is not None else None
        if code in MACRO_CODES:
            macros[code] = clean_val
            default_unit = "kcal" if code == "calories" else ("mg" if code == "cholesterol" else "g")
        elif code in VITAMIN_CODES:
            vits[code] = clean_val
            default_unit = "mcg"
        elif code in MINERAL_CODES:
            mins[code] = clean_val
            default_unit = "mg"
        else:
            default_unit = "mg"
        await db[Collections.FOOD_NUTRIENTS].update_one(
            {"food_id": fid, "nutrient_code": code},
            {
                "$set": {
                    "unit": unit_by_code.get(code, default_unit),
                    "amount_per_100g": clean_val,
                    "is_verified": bool(payload.is_verified) if payload.is_verified is not None else (food.get("verification_status") == "verified"),
                    "data_version": payload.data_version or food.get("data_version", "1.0"),
                    "updated_at": now,
                }
            },
            upsert=True,
        )

    food_updates: dict[str, Any] = {
        "macronutrients_per_100g": macros,
        "vitamins_per_100g": vits,
        "minerals_per_100g": mins,
        "updated_at": now,
    }
    if payload.data_version:
        food_updates["data_version"] = payload.data_version
    if payload.is_verified is True:
        food_updates["verification_status"] = "verified"
        food_updates["verified_by"] = current_admin["_id"]

    await db[Collections.FOODS].update_one({"_id": fid}, {"$set": food_updates})
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_food_nutrients",
        resource_type="food_nutrients",
        resource_id=food_id,
        details={"updated_codes": list(payload.values.keys())},
        request=request,
    )
    updated_food = await db[Collections.FOODS].find_one({"_id": fid})
    return {"message": "Food composition values updated.", "food": serialize_doc(updated_food)}
