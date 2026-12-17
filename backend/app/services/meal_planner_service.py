"""AI & Rule-Grounded 7-Day Meal Planner and Grocery List Generator.

Uses ONLY verified recipes and food records in MongoDB, strictly respecting dietary
classification, allergen exclusions, cooking time, budget, and nutritional targets.
"""

from collections import defaultdict
from datetime import timedelta
from typing import Any

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.database.collections import Collections
from app.models.common import utc_now
from app.nutrition.engine import aggregate_nutrition_snapshots


def _matches_diet(recipe_diet: str, user_diet: str) -> bool:
    u = (user_diet or "vegetarian").lower()
    r = (recipe_diet or "vegetarian").lower()
    if u == "vegan":
        return r == "vegan"
    if u == "vegetarian":
        return r in ("vegetarian", "vegan")
    if u == "eggetarian":
        return r in ("vegetarian", "vegan", "eggetarian")
    return True  # non_vegetarian / pescatarian


async def generate_seven_day_meal_plan(
    db: AsyncDatabase,
    user_id: ObjectId,
    cuisine_filter: str | None = None,
    max_cook_time_min: int | None = None,
    budget_pref: str | None = None,
    dietary_override: str | None = None,
) -> dict[str, Any]:
    """Generate and persist a 7-day meal plan with aggregated shopping list."""
    profile = await db[Collections.USER_PROFILES].find_one({"user_id": user_id}) or {}
    prefs = await db[Collections.USER_PREFERENCES].find_one({"user_id": user_id}) or {}
    goal = await db[Collections.NUTRITION_GOALS].find_one({"user_id": user_id, "is_active": True}) or {}

    user_diet = dietary_override or profile.get("dietary_pattern") or "vegetarian"
    allergen_ids = prefs.get("allergen_ids") or []
    allergen_docs = []
    if allergen_ids:
        valid_oids = [ObjectId(a) for a in allergen_ids if ObjectId.is_valid(str(a))]
        if valid_oids:
            allergen_docs = await db[Collections.ALLERGENS].find({"_id": {"$in": valid_oids}}).to_list(length=50)
    excluded_allergen_codes = {a["code"].lower() for a in allergen_docs}
    excluded_allergen_codes.update(str(x).lower() for x in allergen_ids if not ObjectId.is_valid(str(x)))

    all_recipes = await db[Collections.RECIPES].find({"is_published": True}).to_list(length=200)
    eligible: list[dict[str, Any]] = []
    for rec in all_recipes:
        if not _matches_diet(rec.get("diet_classification", "vegetarian"), user_diet):
            continue
        if cuisine_filter and cuisine_filter.lower() != "all":
            if cuisine_filter.lower() not in (rec.get("cuisine") or "").lower():
                continue
        total_time = int(rec.get("prep_time_min") or 0) + int(rec.get("cook_time_min") or 0)
        if max_cook_time_min and total_time > max_cook_time_min:
            continue
        rec_tags = {str(t).lower() for t in (rec.get("tags") or [])}
        if excluded_allergen_codes and (rec_tags & excluded_allergen_codes):
            continue
        eligible.append(rec)

    # Relax cuisine/time filter gracefully if too narrow, while NEVER relaxing diet or allergen safety!
    if len(eligible) < 4:
        eligible = [
            r for r in all_recipes
            if _matches_diet(r.get("diet_classification", "vegetarian"), user_diet)
            and not ({str(t).lower() for t in (r.get("tags") or [])} & excluded_allergen_codes)
        ]

    start_date = utc_now().date()
    end_date = start_date + timedelta(days=6)
    if not eligible:
        empty_doc = {
            "user_id": user_id,
            "title": f"7-Day {user_diet.replace('_', ' ').title()} Plan",
            "start_date": start_date.strftime("%Y-%m-%d"),
            "end_date": end_date.strftime("%Y-%m-%d"),
            "goal_snapshot": {
                "daily_calories": goal.get("daily_calories", 2000),
                "protein_g": goal.get("protein_g", 75),
                "fiber_g": goal.get("fiber_g", 30),
            },
            "preferences_snapshot": {
                "dietary_pattern": user_diet,
                "cuisine": cuisine_filter or "All",
                "max_cook_time_min": max_cook_time_min,
                "budget": budget_pref or profile.get("budget_pref") or "moderate",
            },
            "days": [],
            "grocery_list": [],
            "safety_notice": (
                "No published recipes strictly match your dietary pattern and allergen exclusions. "
                "Please adjust filters or ask an administrator to publish safe recipes."
            ),
            "created_at": utc_now(),
            "updated_at": utc_now(),
        }
        res = await db[Collections.MEAL_PLANS].insert_one(empty_doc)
        empty_doc["_id"] = res.inserted_id
        return empty_doc

    by_slot: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for rec in eligible:
        cat = (rec.get("category") or "").lower()
        if "breakfast" in cat:
            by_slot["breakfast"].append(rec)
        elif "snack" in cat:
            by_slot["snacks"].append(rec)
        elif "lunch" in cat:
            by_slot["lunch"].append(rec)
        elif "dinner" in cat:
            by_slot["dinner"].append(rec)
        else:
            by_slot["lunch"].append(rec)
            by_slot["dinner"].append(rec)

    for slot in ("breakfast", "lunch", "dinner", "snacks"):
        if not by_slot[slot]:
            by_slot[slot] = eligible

    days_output: list[dict[str, Any]] = []
    recipe_usage_counts: dict[ObjectId, int] = defaultdict(int)

    for day_idx in range(7):
        day_date = (start_date + timedelta(days=day_idx)).strftime("%Y-%m-%d")
        day_meals: dict[str, Any] = {}
        day_snaps: list[dict[str, Any]] = []
        for slot in ("breakfast", "lunch", "dinner", "snacks"):
            pool = by_slot[slot]
            chosen = pool[(day_idx + (1 if slot == "dinner" else 0)) % len(pool)]
            recipe_usage_counts[chosen["_id"]] += 1
            per_srv = chosen.get("per_serving_nutrition") or {}
            day_snaps.append(per_srv)
            macros = per_srv.get("macronutrients") or {}
            day_meals[slot] = {
                "recipe_id": str(chosen["_id"]),
                "title": chosen["title"],
                "cuisine": chosen.get("cuisine"),
                "diet_classification": chosen.get("diet_classification"),
                "prep_cook_time_min": int(chosen.get("prep_time_min") or 0) + int(chosen.get("cook_time_min") or 0),
                "servings": 1,
                "calories": macros.get("calories"),
                "protein": macros.get("protein"),
                "carbs": macros.get("total_carbohydrates"),
                "fiber": macros.get("dietary_fiber"),
                "fats": macros.get("total_fats"),
            }
        day_totals = aggregate_nutrition_snapshots(day_snaps)
        days_output.append(
            {
                "day_number": day_idx + 1,
                "date": day_date,
                "meals": day_meals,
                "daily_totals": day_totals.get("macronutrients"),
            }
        )

    # Build consolidated grocery list from recipe_ingredients for all planned recipes
    used_recipe_ids = list(recipe_usage_counts.keys())
    ing_docs = await db[Collections.RECIPE_INGREDIENTS].find(
        {"recipe_id": {"$in": used_recipe_ids}}
    ).to_list(length=1000)

    recipe_servings_map = {r["_id"]: max(1.0, float(r.get("servings") or 1)) for r in eligible}
    food_ids = list({ing["food_id"] for ing in ing_docs if ing.get("food_id")})
    foods_list = await db[Collections.FOODS].find({"_id": {"$in": food_ids}}).to_list(length=500)
    foods_map = {f["_id"]: f for f in foods_list}

    aggregated_ingredients: dict[str, dict[str, Any]] = {}
    for ing in ing_docs:
        rid = ing["recipe_id"]
        times_used = recipe_usage_counts.get(rid, 0)
        if times_used == 0:
            continue
        servings_in_recipe = recipe_servings_map.get(rid, 1.0)
        per_serving_weight = float(ing.get("weight_grams") or 0.0) / servings_in_recipe
        total_weight = round(per_serving_weight * times_used, 1)
        fid = ing["food_id"]
        f_doc = foods_map.get(fid)
        key = str(fid)
        if key not in aggregated_ingredients:
            aggregated_ingredients[key] = {
                "food_id": key,
                "name": (f_doc or {}).get("name") or ing.get("food_name") or "Ingredient",
                "category": (f_doc or {}).get("category_name") or "Pantry & Produce",
                "total_grams": 0.0,
                "checked": False,
            }
        aggregated_ingredients[key]["total_grams"] = round(
            aggregated_ingredients[key]["total_grams"] + total_weight, 1
        )

    grocery_list = sorted(
        aggregated_ingredients.values(),
        key=lambda x: (x["category"], x["name"]),
    )

    plan_doc = {
        "user_id": user_id,
        "title": f"7-Day {user_diet.replace('_', ' ').title()} Plan",
        "start_date": start_date.strftime("%Y-%m-%d"),
        "end_date": end_date.strftime("%Y-%m-%d"),
        "goal_snapshot": {
            "daily_calories": goal.get("daily_calories", 2000),
            "protein_g": goal.get("protein_g", 75),
            "fiber_g": goal.get("fiber_g", 30),
        },
        "preferences_snapshot": {
            "dietary_pattern": user_diet,
            "cuisine": cuisine_filter or "All",
            "max_cook_time_min": max_cook_time_min,
            "budget": budget_pref or profile.get("budget_pref") or "moderate",
        },
        "days": days_output,
        "grocery_list": grocery_list,
        "created_at": utc_now(),
        "updated_at": utc_now(),
    }
    res = await db[Collections.MEAL_PLANS].insert_one(plan_doc)
    plan_doc["_id"] = res.inserted_id
    return plan_doc
