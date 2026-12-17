"""External nutrition API integrations (USDA FoodData Central, Open Food Facts, Edamam).

Missing nutrients remain None (unavailable) — never coerced to 0.
All external calls log telemetry and errors to api_usage_logs.
"""

import time
from typing import Any

import httpx
from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.core.config import get_settings
from app.core.sanitize import sanitize_sensitive_text
from app.nutrition.constants import MACRO_CODES, MINERAL_CODES, VITAMIN_CODES
from app.services.audit_service import log_api_usage

# USDA FoodData Central nutrient ID -> canonical NutriVision code + unit conversion factor
USDA_NUTRIENT_MAP: dict[int, tuple[str, float]] = {
    1008: ("calories", 1.0),
    1003: ("protein", 1.0),
    1005: ("total_carbohydrates", 1.0),
    1079: ("dietary_fiber", 1.0),
    1004: ("total_fats", 1.0),
    1258: ("saturated_fats", 1.0),
    1292: ("monounsaturated_fats", 1.0),
    1293: ("polyunsaturated_fats", 1.0),
    1257: ("trans_fats", 1.0),
    2000: ("total_sugar", 1.0),
    1235: ("added_sugar", 1.0),
    1253: ("cholesterol", 1.0),
    1106: ("vitamin_a", 1.0),  # mcg RAE
    1165: ("vitamin_b1", 1.0),
    1166: ("vitamin_b2", 1.0),
    1167: ("vitamin_b3", 1.0),
    1170: ("vitamin_b5", 1.0),
    1175: ("vitamin_b6", 1.0),
    1176: ("vitamin_b7", 1.0),
    1177: ("vitamin_b9", 1.0),
    1178: ("vitamin_b12", 1.0),
    1162: ("vitamin_c", 1.0),
    1114: ("vitamin_d", 1.0),
    1109: ("vitamin_e", 1.0),
    1185: ("vitamin_k", 1.0),
    1087: ("calcium", 1.0),
    1089: ("iron", 1.0),
    1090: ("magnesium", 1.0),
    1095: ("zinc", 1.0),
    1092: ("potassium", 1.0),
    1093: ("sodium", 1.0),
    1091: ("phosphorus", 1.0),
    1103: ("selenium", 1.0),
    1100: ("iodine", 1.0),
    1098: ("copper", 1.0),
    1101: ("manganese", 1.0),
}


def _empty_food_nutrient_groups() -> tuple[dict[str, float | None], dict[str, float | None], dict[str, float | None]]:
    return (
        {c: None for c in MACRO_CODES},
        {c: None for c in VITAMIN_CODES},
        {c: None for c in MINERAL_CODES},
    )


def _assign_nutrient(
    macros: dict[str, float | None],
    vits: dict[str, float | None],
    mins: dict[str, float | None],
    code: str,
    val: float,
) -> None:
    if code in macros:
        macros[code] = round(val, 4)
    elif code in vits:
        vits[code] = round(val, 4)
    elif code in mins:
        mins[code] = round(val, 4)


async def search_usda_fdc(
    query: str,
    db: AsyncDatabase | None = None,
    user_id: ObjectId | None = None,
    limit: int = 5,
    transport: httpx.AsyncBaseTransport | None = None,
) -> list[dict[str, Any]]:
    """Query USDA FoodData Central search API if USDA_FDC_API_KEY is configured."""
    settings = get_settings()
    if not settings.USDA_FDC_API_KEY:
        return []

    url = "https://api.nal.usda.gov/fdc/v1/foods/search"
    start = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=8.0, transport=transport) as client:
            resp = await client.get(
                url,
                params={
                    "api_key": settings.USDA_FDC_API_KEY,
                    "query": query,
                    "pageSize": limit,
                },
            )
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            resp.raise_for_status()
            payload = resp.json()
            if db is not None:
                await log_api_usage(
                    db,
                    service="usda_fdc",
                    endpoint="/fdc/v1/foods/search",
                    success=True,
                    status_code=resp.status_code,
                    latency_ms=latency_ms,
                    user_id=user_id,
                )
    except Exception as exc:
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        if db is not None:
            await log_api_usage(
                db,
                service="usda_fdc",
                endpoint="/fdc/v1/foods/search",
                success=False,
                latency_ms=latency_ms,
                user_id=user_id,
                error_detail=sanitize_sensitive_text(exc, 300),
            )
        return []

    results: list[dict[str, Any]] = []
    for item in payload.get("foods", [])[:limit]:
        macros, vits, mins = _empty_food_nutrient_groups()
        for fn in item.get("foodNutrients", []):
            nid = fn.get("nutrientId")
            val = fn.get("value")
            if nid in USDA_NUTRIENT_MAP and val is not None:
                code, mult = USDA_NUTRIENT_MAP[nid]
                _assign_nutrient(macros, vits, mins, code, float(val) * mult)
        results.append(
            {
                "name": item.get("description", "USDA Food"),
                "category_name": item.get("foodCategory") or "International",
                "cuisine": "International",
                "diet_classification": "vegetarian",
                "preparation_method": "raw",
                "food_state": "raw",
                "default_serving_grams": 100.0,
                "serving_sizes": [{"label": "100 g", "grams": 100.0, "is_default": True}],
                "macronutrients_per_100g": macros,
                "vitamins_per_100g": vits,
                "minerals_per_100g": mins,
                "source": "USDA_FDC",
                "external_source_id": str(item.get("fdcId", "")),
                "verification_status": "verified",
                "is_published": False,
            }
        )
    return results


async def lookup_open_food_facts_barcode(
    barcode: str,
    db: AsyncDatabase | None = None,
    user_id: ObjectId | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any] | None:
    """Lookup packaged food barcode from Open Food Facts API v2."""
    settings = get_settings()
    url = f"https://world.openfoodfacts.org/api/v2/product/{barcode}.json"
    start = time.perf_counter()
    try:
        async with httpx.AsyncClient(
            timeout=8.0,
            headers={"User-Agent": settings.OPEN_FOOD_FACTS_USER_AGENT},
            transport=transport,
        ) as client:
            resp = await client.get(url)
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            resp.raise_for_status()
            data = resp.json()
            if db is not None:
                await log_api_usage(
                    db,
                    service="open_food_facts",
                    endpoint="/api/v2/product",
                    success=True,
                    status_code=resp.status_code,
                    latency_ms=latency_ms,
                    user_id=user_id,
                )
    except Exception as exc:
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        if db is not None:
            await log_api_usage(
                db,
                service="open_food_facts",
                endpoint="/api/v2/product",
                success=False,
                latency_ms=latency_ms,
                user_id=user_id,
                error_detail=sanitize_sensitive_text(exc, 300),
            )
        return None

    if data.get("status") != 1 or not data.get("product"):
        return None

    product = data["product"]
    nut = product.get("nutriments") or {}
    macros, vits, mins = _empty_food_nutrient_groups()
    mapping = {
        "energy-kcal_100g": ("calories", 1.0),
        "proteins_100g": ("protein", 1.0),
        "carbohydrates_100g": ("total_carbohydrates", 1.0),
        "fiber_100g": ("dietary_fiber", 1.0),
        "fat_100g": ("total_fats", 1.0),
        "saturated-fat_100g": ("saturated_fats", 1.0),
        "monounsaturated-fat_100g": ("monounsaturated_fats", 1.0),
        "polyunsaturated-fat_100g": ("polyunsaturated_fats", 1.0),
        "trans-fat_100g": ("trans_fats", 1.0),
        "sugars_100g": ("total_sugar", 1.0),
        "cholesterol_100g": ("cholesterol", 1000.0),  # OFF g -> mg
        "vitamin-c_100g": ("vitamin_c", 1000.0),
        "vitamin-a_100g": ("vitamin_a", 1000000.0),
        "calcium_100g": ("calcium", 1000.0),
        "iron_100g": ("iron", 1000.0),
        "sodium_100g": ("sodium", 1000.0),
        "potassium_100g": ("potassium", 1000.0),
    }
    for key, (code, mult) in mapping.items():
        if key in nut and nut[key] is not None:
            try:
                _assign_nutrient(macros, vits, mins, code, float(nut[key]) * mult)
            except (TypeError, ValueError):
                pass

    return {
        "barcode": barcode,
        "product_name": product.get("product_name") or f"Product {barcode}",
        "brand": product.get("brands") or "",
        "macronutrients_per_100g": macros,
        "vitamins_per_100g": vits,
        "minerals_per_100g": mins,
        "source": "OPEN_FOOD_FACTS",
        "external_source_id": barcode,
    }


async def search_edamam_food(
    query: str,
    db: AsyncDatabase | None = None,
    user_id: ObjectId | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> list[dict[str, Any]]:
    """Query Edamam Food Database parser API when credentials are configured."""
    settings = get_settings()
    if not (settings.EDAMAM_APP_ID and settings.EDAMAM_APP_KEY):
        return []

    url = "https://api.edamam.com/api/food-database/v2/parser"
    start = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=8.0, transport=transport) as client:
            resp = await client.get(
                url,
                params={
                    "app_id": settings.EDAMAM_APP_ID,
                    "app_key": settings.EDAMAM_APP_KEY,
                    "ingr": query,
                },
            )
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            resp.raise_for_status()
            payload = resp.json()
            if db is not None:
                await log_api_usage(
                    db,
                    service="edamam",
                    endpoint="/api/food-database/v2/parser",
                    success=True,
                    status_code=resp.status_code,
                    latency_ms=latency_ms,
                    user_id=user_id,
                )
    except Exception as exc:
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        if db is not None:
            await log_api_usage(
                db,
                service="edamam",
                endpoint="/api/food-database/v2/parser",
                success=False,
                latency_ms=latency_ms,
                user_id=user_id,
                error_detail=sanitize_sensitive_text(exc, 300),
            )
        return []

    out: list[dict[str, Any]] = []
    for hint in payload.get("hints", [])[:5]:
        food = hint.get("food") or {}
        nutrients = food.get("nutrients") or {}
        macros, vits, mins = _empty_food_nutrient_groups()
        edamam_map = {
            "ENERC_KCAL": "calories",
            "PROCNT": "protein",
            "CHOCDF": "total_carbohydrates",
            "FIBTG": "dietary_fiber",
            "FAT": "total_fats",
        }
        for ekey, code in edamam_map.items():
            if ekey in nutrients and nutrients[ekey] is not None:
                macros[code] = round(float(nutrients[ekey]), 2)
        out.append(
            {
                "name": food.get("label", query),
                "category_name": food.get("category") or "International",
                "cuisine": "International",
                "diet_classification": "vegetarian",
                "preparation_method": "raw",
                "food_state": "raw",
                "default_serving_grams": 100.0,
                "serving_sizes": [{"label": "100 g", "grams": 100.0, "is_default": True}],
                "macronutrients_per_100g": macros,
                "vitamins_per_100g": vits,
                "minerals_per_100g": mins,
                "source": "EDAMAM",
                "external_source_id": str(food.get("foodId", "")),
                "verification_status": "verified",
                "is_published": False,
            }
        )
    return out
