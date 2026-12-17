"""Centralized Python Nutrition Calculation Engine for NutriVision AI.

Handles all 36 tracked nutrients (12 macronutrients/lipids/sugars/cholesterol,
13 vitamins, and 11 minerals) plus derived healthy_fats. Missing values remain
None (unavailable) and are NEVER coerced to zero.
"""

from typing import Any

from app.nutrition.constants import MACRO_CODES, MINERAL_CODES, VITAMIN_CODES

# Optional cooking state yield adjustments when converting raw reference to cooked weight
# Applied only when explicitly requested via yield_factor != 1.0
PREPARATION_NOTES: dict[str, str] = {
    "raw": "Uncooked state",
    "boiled": "Water-cooked; water-soluble vitamins may vary",
    "steamed": "Gentle steam retention",
    "grilled": "Dry-heat grilled; moisture loss concentrates solids",
    "roasted": "Dry-heat roasted",
    "fried": "Oil-cooked; fat absorption depends on oil amount",
    "sauteed": "Pan-cooked with modest cooking fat",
    "curried": "Simmered mixed preparation",
    "baked": "Oven-baked",
    "mixed_dish": "Composite multi-ingredient dish",
}


def empty_nutrient_map(codes: list[str]) -> dict[str, float | None]:
    return {code: None for code in codes}


def _round_val(value: float | None, code: str) -> float | None:
    if value is None:
        return None
    if code == "calories":
        return round(value, 1)
    if code in ("vitamin_b12", "vitamin_d", "selenium", "iodine", "copper", "manganese", "vitamin_b1", "vitamin_b2", "vitamin_b6"):
        return round(value, 3)
    return round(value, 2)


def _extract_per_100g(food_doc: dict[str, Any]) -> tuple[dict[str, float | None], dict[str, float | None], dict[str, float | None]]:
    """Extract normalized per-100g maps preserving None for missing values."""
    raw_macros = food_doc.get("macronutrients_per_100g") or {}
    raw_vits = food_doc.get("vitamins_per_100g") or {}
    raw_mins = food_doc.get("minerals_per_100g") or {}

    macros: dict[str, float | None] = {}
    for code in MACRO_CODES:
        val = raw_macros.get(code)
        macros[code] = float(val) if val is not None else None

    vits: dict[str, float | None] = {}
    for code in VITAMIN_CODES:
        val = raw_vits.get(code)
        vits[code] = float(val) if val is not None else None

    mins: dict[str, float | None] = {}
    for code in MINERAL_CODES:
        val = raw_mins.get(code)
        mins[code] = float(val) if val is not None else None

    return macros, vits, mins


def compute_healthy_fats(macros: dict[str, float | None]) -> float | None:
    """Healthy fats = monounsaturated + polyunsaturated when at least one is available."""
    mufa = macros.get("monounsaturated_fats")
    pufa = macros.get("polyunsaturated_fats")
    if mufa is None and pufa is None:
        return None
    return round((mufa or 0.0) + (pufa or 0.0), 2)


def calculate_food_item_nutrition(
    food_doc: dict[str, Any],
    quantity_grams: float,
    yield_factor: float = 1.0,
) -> dict[str, Any]:
    """Scale a single food's per-100g profile to confirmed grams.

    Missing nutrient values remain None and are listed in unavailable_nutrients.
    """
    if quantity_grams < 0:
        raise ValueError("quantity_grams must be non-negative")
    if yield_factor <= 0:
        raise ValueError("yield_factor must be positive")

    scale = (quantity_grams / 100.0) * yield_factor
    raw_macros, raw_vits, raw_mins = _extract_per_100g(food_doc)

    unavailable: list[str] = []
    macros: dict[str, float | None] = {}
    for code in MACRO_CODES:
        base = raw_macros[code]
        if base is None:
            macros[code] = None
            unavailable.append(code)
        else:
            macros[code] = _round_val(base * scale, code)

    macros["healthy_fats"] = compute_healthy_fats(macros)
    if macros["healthy_fats"] is None:
        unavailable.append("healthy_fats")

    vitamins: dict[str, float | None] = {}
    for code in VITAMIN_CODES:
        base = raw_vits[code]
        if base is None:
            vitamins[code] = None
            unavailable.append(code)
        else:
            vitamins[code] = _round_val(base * scale, code)

    minerals: dict[str, float | None] = {}
    for code in MINERAL_CODES:
        base = raw_mins[code]
        if base is None:
            minerals[code] = None
            unavailable.append(code)
        else:
            minerals[code] = _round_val(base * scale, code)

    return {
        "macronutrients": macros,
        "vitamins": vitamins,
        "minerals": minerals,
        "unavailable_nutrients": unavailable,
        "partial_nutrients": [],
        "quantity_grams": round(quantity_grams, 2),
    }


def aggregate_nutrition_snapshots(snapshots: list[dict[str, Any]]) -> dict[str, Any]:
    """Sum multiple nutrition snapshots while preserving unavailable vs partial semantics.

    - If ALL snapshots have None for nutrient k -> total[k] = None, listed in unavailable_nutrients.
    - If SOME snapshots have numeric values and SOME have None -> sum known values, list k in partial_nutrients.
    - Never coerces completely missing nutrients to 0.
    """
    if not snapshots:
        macros = empty_nutrient_map(MACRO_CODES)
        macros["healthy_fats"] = None
        vits = empty_nutrient_map(VITAMIN_CODES)
        mins = empty_nutrient_map(MINERAL_CODES)
        return {
            "macronutrients": macros,
            "vitamins": vits,
            "minerals": mins,
            "unavailable_nutrients": MACRO_CODES + ["healthy_fats"] + VITAMIN_CODES + MINERAL_CODES,
            "partial_nutrients": [],
        }

    unavailable: list[str] = []
    partial: list[str] = []

    def _sum_group(group_key: str, codes: list[str]) -> dict[str, float | None]:
        out: dict[str, float | None] = {}
        for code in codes:
            present_vals: list[float] = []
            missing_count = 0
            for snap in snapshots:
                group_data = snap.get(group_key) or {}
                val = group_data.get(code)
                if val is None:
                    missing_count += 1
                else:
                    present_vals.append(float(val))
            if not present_vals:
                out[code] = None
                unavailable.append(code)
            else:
                out[code] = _round_val(sum(present_vals), code)
                if missing_count > 0:
                    partial.append(code)
        return out

    macros = _sum_group("macronutrients", MACRO_CODES)
    macros["healthy_fats"] = compute_healthy_fats(macros)
    if macros["healthy_fats"] is None:
        unavailable.append("healthy_fats")
    elif "monounsaturated_fats" in partial or "polyunsaturated_fats" in partial:
        partial.append("healthy_fats")

    vitamins = _sum_group("vitamins", VITAMIN_CODES)
    minerals = _sum_group("minerals", MINERAL_CODES)

    return {
        "macronutrients": macros,
        "vitamins": vitamins,
        "minerals": minerals,
        "unavailable_nutrients": unavailable,
        "partial_nutrients": partial,
    }


def scale_nutrition_snapshot(snapshot: dict[str, Any], factor: float) -> dict[str, Any]:
    """Scale an existing nutrition snapshot by a multiplier (e.g. servings_count or 1/servings)."""
    if factor <= 0:
        raise ValueError("factor must be positive")

    def _scale_group(group_key: str, codes: list[str]) -> dict[str, float | None]:
        src = snapshot.get(group_key) or {}
        out: dict[str, float | None] = {}
        for code in codes:
            val = src.get(code)
            out[code] = _round_val(float(val) * factor, code) if val is not None else None
        return out

    macros = _scale_group("macronutrients", MACRO_CODES)
    macros["healthy_fats"] = compute_healthy_fats(macros)
    vitamins = _scale_group("vitamins", VITAMIN_CODES)
    minerals = _scale_group("minerals", MINERAL_CODES)

    return {
        "macronutrients": macros,
        "vitamins": vitamins,
        "minerals": minerals,
        "unavailable_nutrients": list(snapshot.get("unavailable_nutrients") or []),
        "partial_nutrients": list(snapshot.get("partial_nutrients") or []),
    }


def calculate_recipe_nutrition(
    ingredients_with_foods: list[tuple[dict[str, Any], float]],
    servings: int | float,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Calculate total recipe nutrition and per-serving nutrition via centralized engine."""
    if servings <= 0:
        raise ValueError("servings must be greater than 0")
    item_snaps = [
        calculate_food_item_nutrition(food_doc, weight_grams)
        for food_doc, weight_grams in ingredients_with_foods
    ]
    total_nutrition = aggregate_nutrition_snapshots(item_snaps)
    per_serving_nutrition = scale_nutrition_snapshot(total_nutrition, 1.0 / float(servings))
    return total_nutrition, per_serving_nutrition


def calculate_personalized_targets(
    age: int | None,
    gender: str | None,
    height_cm: float | None,
    weight_kg: float | None,
    activity_level: str | None,
    goal_type: str | None,
) -> dict[str, Any]:
    """Compute BMI, BMR (Mifflin-St Jeor), TDEE, and daily macro/water targets."""
    bmi = None
    if height_cm and weight_kg and height_cm > 0:
        h_m = height_cm / 100.0
        bmi = round(weight_kg / (h_m * h_m), 1)

    bmr = None
    if weight_kg and height_cm and age:
        base = (10.0 * weight_kg) + (6.25 * height_cm) - (5.0 * age)
        if gender and gender.lower() == "male":
            bmr = round(base + 5.0, 1)
        elif gender and gender.lower() == "female":
            bmr = round(base - 161.0, 1)
        else:
            bmr = round(base - 78.0, 1)

    activity_multipliers = {
        "sedentary": 1.2,
        "light": 1.375,
        "moderate": 1.55,
        "active": 1.725,
        "very_active": 1.9,
    }
    mult = activity_multipliers.get((activity_level or "moderate").lower(), 1.55)
    tdee = round(bmr * mult, 1) if bmr is not None else 2100.0

    goal = (goal_type or "balanced_micronutrients").lower()
    if goal == "lose_weight":
        daily_calories = max(1300.0, round(tdee - 400.0, 0))
    elif goal == "gain_muscle":
        daily_calories = round(tdee + 300.0, 0)
    else:
        daily_calories = round(tdee, 0)

    # Balanced evidence-based macro split
    protein_pct = 0.25 if goal == "gain_muscle" else 0.20
    fat_pct = 0.28
    carb_pct = 1.0 - protein_pct - fat_pct

    protein_g = round((daily_calories * protein_pct) / 4.0, 1)
    carbs_g = round((daily_calories * carb_pct) / 4.0, 1)
    fat_g = round((daily_calories * fat_pct) / 9.0, 1)
    healthy_fat_g = round(fat_g * 0.65, 1)
    fiber_g = round(max(25.0, (daily_calories / 1000.0) * 14.0), 1)
    water_ml = int(round((weight_kg or 68.0) * 35))

    return {
        "bmi": bmi,
        "bmr": bmr,
        "tdee": tdee,
        "daily_calories": daily_calories,
        "protein_g": protein_g,
        "carbs_g": carbs_g,
        "fiber_g": fiber_g,
        "fat_g": fat_g,
        "healthy_fat_g": healthy_fat_g,
        "water_ml": max(1800, min(4500, water_ml)),
    }
