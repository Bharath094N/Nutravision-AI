"""Idempotent seed helpers for canonical nutrients, allergens, food categories, foods, recipes, AI config, and fitness."""

import asyncio
from typing import Any

from bson import ObjectId
from pymongo import UpdateOne
from pymongo.asynchronous.database import AsyncDatabase

from app.api.v1.admin_foods import sync_food_nutrients_collection
from app.core.config import get_settings
from app.database.collections import Collections
from app.database.mongodb import MongoDBManager
from app.database.schema_init import ensure_collections_and_indexes
from app.database.seed_fitness import seed_fitness_into_db
from app.models.common import slugify, utc_now
from app.nutrition.constants import ALL_NUTRIENT_SPECS, MACRO_CODES, MINERAL_CODES, VITAMIN_CODES
from app.nutrition.engine import calculate_recipe_nutrition

CATEGORIES = [
    {"name": "Grains & Staples", "slug": "grains-staples", "icon": "wheat", "display_order": 1},
    {"name": "Lentils & Legumes", "slug": "lentils-legumes", "icon": "bean", "display_order": 2},
    {"name": "Dairy & Paneer", "slug": "dairy-paneer", "icon": "milk", "display_order": 3},
    {"name": "Poultry & Eggs", "slug": "poultry-eggs", "icon": "egg", "display_order": 4},
    {"name": "Seafood", "slug": "seafood", "icon": "fish", "display_order": 5},
    {"name": "Vegetables & Greens", "slug": "vegetables-greens", "icon": "leaf", "display_order": 6},
    {"name": "Fruits", "slug": "fruits", "icon": "apple", "display_order": 7},
    {"name": "Nuts & Healthy Fats", "slug": "nuts-healthy-fats", "icon": "droplet", "display_order": 8},
    {"name": "Indian Prepared Dishes", "slug": "indian-prepared-dishes", "icon": "utensils", "display_order": 9},
]

ALLERGENS = [
    {"code": "dairy", "name": "Dairy / Milk", "description": "Milk proteins, paneer, curd, ghee, butter."},
    {"code": "gluten", "name": "Gluten / Wheat", "description": "Wheat, barley, rye, chapati/roti flour."},
    {"code": "peanuts", "name": "Peanuts", "description": "Groundnuts and peanut oil."},
    {"code": "tree_nuts", "name": "Tree Nuts", "description": "Almonds, cashews, walnuts, pistachios."},
    {"code": "eggs", "name": "Eggs", "description": "Chicken eggs and egg-based dishes."},
    {"code": "soy", "name": "Soy", "description": "Soybeans, tofu, soy milk."},
    {"code": "fish", "name": "Fish & Seafood", "description": "Finfish and shellfish."},
    {"code": "sesame", "name": "Sesame", "description": "Til / sesame seeds and tahini."},
]


def _build_food_record(
    name: str,
    cat: str,
    cuisine: str,
    diet: str,
    prep: str,
    state: str,
    default_g: float,
    servings: list[dict[str, Any]],
    aliases: list[str],
    source: str,
    ext_id: str,
    macros: dict[str, float | None],
    vits: dict[str, float | None],
    mins: dict[str, float | None],
    allergens: list[str] | None = None,
    desc: str = "",
) -> dict[str, Any]:
    return {
        "name": name,
        "category_name": cat,
        "cuisine": cuisine,
        "diet_classification": diet,
        "preparation_method": prep,
        "food_state": state,
        "default_serving_grams": default_g,
        "serving_sizes": servings,
        "aliases": aliases,
        "description": desc,
        "source": source,
        "external_source_id": ext_id,
        "allergen_tags": allergens or [],
        "macronutrients_per_100g": {c: macros.get(c) for c in MACRO_CODES},
        "vitamins_per_100g": {c: vits.get(c) for c in VITAMIN_CODES},
        "minerals_per_100g": {c: mins.get(c) for c in MINERAL_CODES},
    }


SEED_FOODS: list[dict[str, Any]] = [
    _build_food_record(
        name="Whole Wheat Roti",
        cat="Grains & Staples",
        cuisine="Indian",
        diet="vegan",
        prep="baked",
        state="cooked",
        default_g=35.0,
        servings=[{"label": "1 medium roti (35g)", "grams": 35.0, "is_default": True}, {"label": "2 rotis (70g)", "grams": 70.0, "is_default": False}],
        aliases=["chapati", "phulka", "roti", "wheat flatbread"],
        source="IFCT_INDIAN",
        ext_id="IFCT-A001",
        allergens=["gluten"],
        desc="Traditional Indian unleavened whole wheat flatbread cooked on tawa without added ghee.",
        macros={"calories": 264.0, "protein": 9.6, "total_carbohydrates": 51.2, "dietary_fiber": 7.8, "total_fats": 2.4, "saturated_fats": 0.4, "monounsaturated_fats": 0.5, "polyunsaturated_fats": 1.1, "trans_fats": 0.0, "total_sugar": 1.2, "added_sugar": 0.0, "cholesterol": 0.0},
        vits={"vitamin_a": 2.0, "vitamin_b1": 0.34, "vitamin_b2": 0.14, "vitamin_b3": 4.1, "vitamin_b5": 0.72, "vitamin_b6": 0.28, "vitamin_b7": 6.5, "vitamin_b9": 32.0, "vitamin_b12": 0.0, "vitamin_c": 0.0, "vitamin_d": 0.0, "vitamin_e": 0.8, "vitamin_k": 1.5},
        mins={"calcium": 34.0, "iron": 3.5, "magnesium": 92.0, "zinc": 2.1, "potassium": 285.0, "sodium": 12.0, "phosphorus": 260.0, "selenium": 28.0, "iodine": None, "copper": 0.36, "manganese": 2.4},
    ),
    _build_food_record(
        name="Steamed Basmati Rice",
        cat="Grains & Staples",
        cuisine="Indian",
        diet="vegan",
        prep="steamed",
        state="cooked",
        default_g=160.0,
        servings=[{"label": "1 bowl (160g)", "grams": 160.0, "is_default": True}, {"label": "100 g", "grams": 100.0, "is_default": False}],
        aliases=["cooked white rice", "chawal", "steamed rice", "basmati rice"],
        source="IFCT_INDIAN",
        ext_id="IFCT-A004",
        desc="Fluffy steamed long-grain basmati rice.",
        macros={"calories": 130.0, "protein": 2.7, "total_carbohydrates": 28.2, "dietary_fiber": 0.4, "total_fats": 0.3, "saturated_fats": 0.1, "monounsaturated_fats": 0.1, "polyunsaturated_fats": 0.1, "trans_fats": 0.0, "total_sugar": 0.1, "added_sugar": 0.0, "cholesterol": 0.0},
        vits={"vitamin_a": 0.0, "vitamin_b1": 0.02, "vitamin_b2": 0.01, "vitamin_b3": 0.4, "vitamin_b5": 0.39, "vitamin_b6": 0.09, "vitamin_b7": None, "vitamin_b9": 3.0, "vitamin_b12": 0.0, "vitamin_c": 0.0, "vitamin_d": 0.0, "vitamin_e": 0.04, "vitamin_k": 0.0},
        mins={"calcium": 10.0, "iron": 0.2, "magnesium": 12.0, "zinc": 0.49, "potassium": 35.0, "sodium": 1.0, "phosphorus": 43.0, "selenium": 7.5, "iodine": None, "copper": 0.07, "manganese": 0.47},
    ),
    _build_food_record(
        name="Yellow Dal Tadka",
        cat="Indian Prepared Dishes",
        cuisine="Indian",
        diet="vegetarian",
        prep="curried",
        state="mixed_dish",
        default_g=180.0,
        servings=[{"label": "1 bowl (180g)", "grams": 180.0, "is_default": True}],
        aliases=["dal", "toor dal", "dal fry", "yellow lentil curry"],
        source="IFCT_INDIAN",
        ext_id="IFCT-B012",
        allergens=["dairy"],
        desc="Tempered split pigeon pea lentils simmered with turmeric, tomato, cumin, and mild ghee tadka.",
        macros={"calories": 138.0, "protein": 6.8, "total_carbohydrates": 17.5, "dietary_fiber": 4.9, "total_fats": 4.4, "saturated_fats": 1.7, "monounsaturated_fats": 1.5, "polyunsaturated_fats": 0.8, "trans_fats": 0.0, "total_sugar": 1.8, "added_sugar": 0.0, "cholesterol": 5.0},
        vits={"vitamin_a": 38.0, "vitamin_b1": 0.16, "vitamin_b2": 0.07, "vitamin_b3": 0.9, "vitamin_b5": 0.42, "vitamin_b6": 0.14, "vitamin_b7": None, "vitamin_b9": 78.0, "vitamin_b12": 0.0, "vitamin_c": 4.5, "vitamin_d": 0.0, "vitamin_e": 0.45, "vitamin_k": 5.2},
        mins={"calcium": 28.0, "iron": 1.9, "magnesium": 42.0, "zinc": 0.95, "potassium": 310.0, "sodium": 240.0, "phosphorus": 115.0, "selenium": 4.2, "iodine": None, "copper": 0.24, "manganese": 0.41},
    ),
    _build_food_record(
        name="Paneer (Indian Cottage Cheese)",
        cat="Dairy & Paneer",
        cuisine="Indian",
        diet="vegetarian",
        prep="raw",
        state="raw",
        default_g=100.0,
        servings=[{"label": "100 g cubes", "grams": 100.0, "is_default": True}, {"label": "150 g portion", "grams": 150.0, "is_default": False}],
        aliases=["paneer", "cottage cheese", "paneer tikka", "malai paneer"],
        source="IFCT_INDIAN",
        ext_id="IFCT-D003",
        allergens=["dairy"],
        desc="Fresh pressed unaged Indian cottage cheese rich in casein protein and calcium.",
        macros={"calories": 265.0, "protein": 18.3, "total_carbohydrates": 3.6, "dietary_fiber": 0.0, "total_fats": 20.8, "saturated_fats": 13.1, "monounsaturated_fats": 5.2, "polyunsaturated_fats": 0.8, "trans_fats": 0.4, "total_sugar": 2.8, "added_sugar": 0.0, "cholesterol": 68.0},
        vits={"vitamin_a": 165.0, "vitamin_b1": 0.04, "vitamin_b2": 0.29, "vitamin_b3": 0.2, "vitamin_b5": 0.4, "vitamin_b6": 0.07, "vitamin_b7": 2.5, "vitamin_b9": 18.0, "vitamin_b12": 0.8, "vitamin_c": 0.0, "vitamin_d": 0.3, "vitamin_e": 0.4, "vitamin_k": 1.8},
        mins={"calcium": 480.0, "iron": 0.2, "magnesium": 24.0, "zinc": 2.6, "potassium": 125.0, "sodium": 22.0, "phosphorus": 330.0, "selenium": 14.5, "iodine": 18.0, "copper": 0.04, "manganese": 0.03},
    ),
    _build_food_record(
        name="Grilled Chicken Breast",
        cat="Poultry & Eggs",
        cuisine="International",
        diet="non_vegetarian",
        prep="grilled",
        state="cooked",
        default_g=150.0,
        servings=[{"label": "1 fillet (150g)", "grams": 150.0, "is_default": True}, {"label": "100 g", "grams": 100.0, "is_default": False}],
        aliases=["chicken", "chicken breast", "roast chicken", "tandoori chicken breast"],
        source="USDA_FDC",
        ext_id="171477",
        desc="Skinless boneless grilled chicken breast.",
        macros={"calories": 165.0, "protein": 31.0, "total_carbohydrates": 0.0, "dietary_fiber": 0.0, "total_fats": 3.6, "saturated_fats": 1.0, "monounsaturated_fats": 1.2, "polyunsaturated_fats": 0.8, "trans_fats": 0.0, "total_sugar": 0.0, "added_sugar": 0.0, "cholesterol": 85.0},
        vits={"vitamin_a": 6.0, "vitamin_b1": 0.07, "vitamin_b2": 0.11, "vitamin_b3": 13.7, "vitamin_b5": 0.97, "vitamin_b6": 0.6, "vitamin_b7": 2.0, "vitamin_b9": 4.0, "vitamin_b12": 0.34, "vitamin_c": 0.0, "vitamin_d": 0.1, "vitamin_e": 0.27, "vitamin_k": 0.3},
        mins={"calcium": 15.0, "iron": 1.04, "magnesium": 29.0, "zinc": 1.0, "potassium": 256.0, "sodium": 74.0, "phosphorus": 228.0, "selenium": 27.6, "iodine": None, "copper": 0.05, "manganese": 0.02},
    ),
    _build_food_record(
        name="Spinach (Palak), Raw",
        cat="Vegetables & Greens",
        cuisine="Indian",
        diet="vegan",
        prep="raw",
        state="raw",
        default_g=100.0,
        servings=[{"label": "100 g", "grams": 100.0, "is_default": True}],
        aliases=["palak", "spinach", "baby spinach"],
        source="IFCT_INDIAN",
        ext_id="IFCT-V014",
        desc="Nutrient-dense dark leafy greens high in vitamin K, folate, iron, and magnesium.",
        macros={"calories": 23.0, "protein": 2.9, "total_carbohydrates": 3.6, "dietary_fiber": 2.2, "total_fats": 0.4, "saturated_fats": 0.06, "monounsaturated_fats": 0.01, "polyunsaturated_fats": 0.17, "trans_fats": 0.0, "total_sugar": 0.4, "added_sugar": 0.0, "cholesterol": 0.0},
        vits={"vitamin_a": 469.0, "vitamin_b1": 0.08, "vitamin_b2": 0.19, "vitamin_b3": 0.72, "vitamin_b5": 0.07, "vitamin_b6": 0.2, "vitamin_b7": 1.0, "vitamin_b9": 194.0, "vitamin_b12": 0.0, "vitamin_c": 28.1, "vitamin_d": 0.0, "vitamin_e": 2.0, "vitamin_k": 483.0},
        mins={"calcium": 99.0, "iron": 2.71, "magnesium": 79.0, "zinc": 0.53, "potassium": 558.0, "sodium": 79.0, "phosphorus": 49.0, "selenium": 1.0, "iodine": None, "copper": 0.13, "manganese": 0.9},
    ),
    _build_food_record(
        name="Rolled Oats",
        cat="Grains & Staples",
        cuisine="International",
        diet="vegan",
        prep="raw",
        state="raw",
        default_g=50.0,
        servings=[{"label": "1/2 cup dry (50g)", "grams": 50.0, "is_default": True}, {"label": "100 g", "grams": 100.0, "is_default": False}],
        aliases=["oats", "oatmeal", "rolled oats", "porridge oats"],
        source="USDA_FDC",
        ext_id="173904",
        desc="Whole-grain rolled oats rich in beta-glucan soluble dietary fiber.",
        macros={"calories": 389.0, "protein": 16.9, "total_carbohydrates": 66.3, "dietary_fiber": 10.6, "total_fats": 6.9, "saturated_fats": 1.2, "monounsaturated_fats": 2.2, "polyunsaturated_fats": 2.5, "trans_fats": 0.0, "total_sugar": 0.9, "added_sugar": 0.0, "cholesterol": 0.0},
        vits={"vitamin_a": 0.0, "vitamin_b1": 0.76, "vitamin_b2": 0.14, "vitamin_b3": 0.96, "vitamin_b5": 1.35, "vitamin_b6": 0.12, "vitamin_b7": 20.0, "vitamin_b9": 56.0, "vitamin_b12": 0.0, "vitamin_c": 0.0, "vitamin_d": 0.0, "vitamin_e": 0.42, "vitamin_k": 2.0},
        mins={"calcium": 54.0, "iron": 4.72, "magnesium": 177.0, "zinc": 3.97, "potassium": 429.0, "sodium": 2.0, "phosphorus": 523.0, "selenium": 28.9, "iodine": None, "copper": 0.63, "manganese": 4.92},
    ),
    _build_food_record(
        name="Boiled Whole Egg",
        cat="Poultry & Eggs",
        cuisine="International",
        diet="eggetarian",
        prep="boiled",
        state="cooked",
        default_g=50.0,
        servings=[{"label": "1 large egg (50g)", "grams": 50.0, "is_default": True}, {"label": "2 eggs (100g)", "grams": 100.0, "is_default": False}],
        aliases=["egg", "boiled egg", "hard boiled egg"],
        source="USDA_FDC",
        ext_id="173424",
        allergens=["eggs"],
        desc="Whole hard-boiled chicken egg with complete bioavailable protein, choline, and vitamin B12.",
        macros={"calories": 155.0, "protein": 12.6, "total_carbohydrates": 1.1, "dietary_fiber": 0.0, "total_fats": 10.6, "saturated_fats": 3.3, "monounsaturated_fats": 4.1, "polyunsaturated_fats": 1.4, "trans_fats": 0.0, "total_sugar": 1.1, "added_sugar": 0.0, "cholesterol": 373.0},
        vits={"vitamin_a": 149.0, "vitamin_b1": 0.07, "vitamin_b2": 0.51, "vitamin_b3": 0.06, "vitamin_b5": 1.4, "vitamin_b6": 0.12, "vitamin_b7": 20.0, "vitamin_b9": 44.0, "vitamin_b12": 1.11, "vitamin_c": 0.0, "vitamin_d": 2.2, "vitamin_e": 1.03, "vitamin_k": 0.3},
        mins={"calcium": 50.0, "iron": 1.19, "magnesium": 10.0, "zinc": 1.05, "potassium": 126.0, "sodium": 124.0, "phosphorus": 172.0, "selenium": 30.8, "iodine": 49.0, "copper": 0.01, "manganese": 0.03},
    ),
    _build_food_record(
        name="Steamed Idli",
        cat="Indian Prepared Dishes",
        cuisine="South Indian",
        diet="vegan",
        prep="steamed",
        state="cooked",
        default_g=120.0,
        servings=[{"label": "3 medium idlis (120g)", "grams": 120.0, "is_default": True}],
        aliases=["idli", "rice idli", "steamed idli"],
        source="IFCT_INDIAN",
        ext_id="IFCT-S001",
        desc="Fermented steamed rice and urad dal savory cake.",
        macros={"calories": 146.0, "protein": 4.5, "total_carbohydrates": 30.5, "dietary_fiber": 1.8, "total_fats": 0.5, "saturated_fats": 0.1, "monounsaturated_fats": 0.1, "polyunsaturated_fats": 0.2, "trans_fats": 0.0, "total_sugar": 0.4, "added_sugar": 0.0, "cholesterol": 0.0},
        vits={"vitamin_a": 0.0, "vitamin_b1": 0.09, "vitamin_b2": 0.06, "vitamin_b3": 0.8, "vitamin_b5": 0.22, "vitamin_b6": 0.07, "vitamin_b7": None, "vitamin_b9": 18.0, "vitamin_b12": 0.0, "vitamin_c": 0.0, "vitamin_d": 0.0, "vitamin_e": 0.1, "vitamin_k": 0.0},
        mins={"calcium": 18.0, "iron": 0.7, "magnesium": 22.0, "zinc": 0.6, "potassium": 88.0, "sodium": 195.0, "phosphorus": 65.0, "selenium": 4.5, "iodine": None, "copper": 0.1, "manganese": 0.32},
    ),
    _build_food_record(
        name="Chickpeas (Kabuli Chana), Boiled",
        cat="Lentils & Legumes",
        cuisine="Indian",
        diet="vegan",
        prep="boiled",
        state="cooked",
        default_g=150.0,
        servings=[{"label": "1 cup cooked (150g)", "grams": 150.0, "is_default": True}],
        aliases=["chana", "chickpeas", "garbanzo beans", "chole"],
        source="IFCT_INDIAN",
        ext_id="IFCT-L009",
        desc="Boiled chickpeas high in plant protein, folate, iron, and soluble fiber.",
        macros={"calories": 164.0, "protein": 8.9, "total_carbohydrates": 27.4, "dietary_fiber": 7.6, "total_fats": 2.6, "saturated_fats": 0.27, "monounsaturated_fats": 0.58, "polyunsaturated_fats": 1.16, "trans_fats": 0.0, "total_sugar": 4.8, "added_sugar": 0.0, "cholesterol": 0.0},
        vits={"vitamin_a": 1.0, "vitamin_b1": 0.12, "vitamin_b2": 0.06, "vitamin_b3": 0.53, "vitamin_b5": 0.29, "vitamin_b6": 0.14, "vitamin_b7": None, "vitamin_b9": 172.0, "vitamin_b12": 0.0, "vitamin_c": 1.3, "vitamin_d": 0.0, "vitamin_e": 0.35, "vitamin_k": 4.0},
        mins={"calcium": 49.0, "iron": 2.89, "magnesium": 48.0, "zinc": 1.53, "potassium": 291.0, "sodium": 7.0, "phosphorus": 168.0, "selenium": 3.7, "iodine": None, "copper": 0.35, "manganese": 1.03},
    ),
    _build_food_record(
        name="Plain Greek Yogurt (Dahi)",
        cat="Dairy & Paneer",
        cuisine="International",
        diet="vegetarian",
        prep="raw",
        state="raw",
        default_g=150.0,
        servings=[{"label": "1 bowl (150g)", "grams": 150.0, "is_default": True}],
        aliases=["greek yogurt", "hung curd", "dahi", "yogurt"],
        source="USDA_FDC",
        ext_id="170903",
        allergens=["dairy"],
        desc="Strained high-protein cultured yogurt.",
        macros={"calories": 73.0, "protein": 10.0, "total_carbohydrates": 3.9, "dietary_fiber": 0.0, "total_fats": 1.9, "saturated_fats": 1.2, "monounsaturated_fats": 0.5, "polyunsaturated_fats": 0.1, "trans_fats": 0.0, "total_sugar": 3.6, "added_sugar": 0.0, "cholesterol": 10.0},
        vits={"vitamin_a": 14.0, "vitamin_b1": 0.04, "vitamin_b2": 0.23, "vitamin_b3": 0.2, "vitamin_b5": 0.33, "vitamin_b6": 0.06, "vitamin_b7": 2.0, "vitamin_b9": 7.0, "vitamin_b12": 0.52, "vitamin_c": 0.0, "vitamin_d": 0.0, "vitamin_e": 0.03, "vitamin_k": 0.2},
        mins={"calcium": 115.0, "iron": 0.05, "magnesium": 11.0, "zinc": 0.57, "potassium": 141.0, "sodium": 35.0, "phosphorus": 135.0, "selenium": 9.7, "iodine": 32.0, "copper": 0.02, "manganese": 0.01},
    ),
    _build_food_record(
        name="Banana, Fresh",
        cat="Fruits",
        cuisine="International",
        diet="vegan",
        prep="raw",
        state="raw",
        default_g=118.0,
        servings=[{"label": "1 medium banana (118g)", "grams": 118.0, "is_default": True}],
        aliases=["banana", "kela"],
        source="USDA_FDC",
        ext_id="173944",
        desc="Ripe fresh banana rich in potassium and vitamin B6.",
        macros={"calories": 89.0, "protein": 1.1, "total_carbohydrates": 22.8, "dietary_fiber": 2.6, "total_fats": 0.3, "saturated_fats": 0.11, "monounsaturated_fats": 0.03, "polyunsaturated_fats": 0.07, "trans_fats": 0.0, "total_sugar": 12.2, "added_sugar": 0.0, "cholesterol": 0.0},
        vits={"vitamin_a": 3.0, "vitamin_b1": 0.03, "vitamin_b2": 0.07, "vitamin_b3": 0.67, "vitamin_b5": 0.33, "vitamin_b6": 0.37, "vitamin_b7": None, "vitamin_b9": 20.0, "vitamin_b12": 0.0, "vitamin_c": 8.7, "vitamin_d": 0.0, "vitamin_e": 0.1, "vitamin_k": 0.5},
        mins={"calcium": 5.0, "iron": 0.26, "magnesium": 27.0, "zinc": 0.15, "potassium": 358.0, "sodium": 1.0, "phosphorus": 22.0, "selenium": 1.0, "iodine": None, "copper": 0.08, "manganese": 0.27},
    ),
    _build_food_record(
        name="Almonds, Raw",
        cat="Nuts & Healthy Fats",
        cuisine="International",
        diet="vegan",
        prep="raw",
        state="raw",
        default_g=28.0,
        servings=[{"label": "1 oz / ~23 almonds (28g)", "grams": 28.0, "is_default": True}],
        aliases=["almonds", "badam"],
        source="USDA_FDC",
        ext_id="170567",
        allergens=["tree_nuts"],
        desc="Whole raw almonds high in monounsaturated fats, vitamin E, magnesium, and calcium.",
        macros={"calories": 579.0, "protein": 21.2, "total_carbohydrates": 21.6, "dietary_fiber": 12.5, "total_fats": 49.9, "saturated_fats": 3.8, "monounsaturated_fats": 31.6, "polyunsaturated_fats": 12.3, "trans_fats": 0.0, "total_sugar": 4.4, "added_sugar": 0.0, "cholesterol": 0.0},
        vits={"vitamin_a": 0.0, "vitamin_b1": 0.21, "vitamin_b2": 1.14, "vitamin_b3": 3.62, "vitamin_b5": 0.47, "vitamin_b6": 0.14, "vitamin_b7": 49.0, "vitamin_b9": 44.0, "vitamin_b12": 0.0, "vitamin_c": 0.0, "vitamin_d": 0.0, "vitamin_e": 25.6, "vitamin_k": 0.0},
        mins={"calcium": 269.0, "iron": 3.71, "magnesium": 270.0, "zinc": 3.12, "potassium": 733.0, "sodium": 1.0, "phosphorus": 481.0, "selenium": 4.1, "iodine": None, "copper": 1.03, "manganese": 2.18},
    ),
    _build_food_record(
        name="Grilled Atlantic Salmon",
        cat="Seafood",
        cuisine="International",
        diet="non_vegetarian",
        prep="grilled",
        state="cooked",
        default_g=140.0,
        servings=[{"label": "1 fillet (140g)", "grams": 140.0, "is_default": True}],
        aliases=["salmon", "grilled salmon", "fish fillet"],
        source="USDA_FDC",
        ext_id="175168",
        allergens=["fish"],
        desc="Omega-3 rich grilled Atlantic salmon providing vitamin D, B12, and selenium.",
        macros={"calories": 206.0, "protein": 22.1, "total_carbohydrates": 0.0, "dietary_fiber": 0.0, "total_fats": 12.4, "saturated_fats": 2.5, "monounsaturated_fats": 4.4, "polyunsaturated_fats": 4.4, "trans_fats": 0.0, "total_sugar": 0.0, "added_sugar": 0.0, "cholesterol": 63.0, "omega_3": 2.26, "omega_6": 0.98},
        vits={"vitamin_a": 58.0, "vitamin_b1": 0.27, "vitamin_b2": 0.16, "vitamin_b3": 8.0, "vitamin_b5": 1.5, "vitamin_b6": 0.65, "vitamin_b7": 5.0, "vitamin_b9": 29.0, "vitamin_b12": 2.8, "vitamin_c": 3.7, "vitamin_d": 11.1, "vitamin_e": 1.14, "vitamin_k": 0.5},
        mins={"calcium": 15.0, "iron": 0.34, "magnesium": 30.0, "zinc": 0.43, "potassium": 384.0, "sodium": 61.0, "phosphorus": 252.0, "selenium": 41.4, "iodine": 30.0, "copper": 0.07, "manganese": 0.02},
    ),
    _build_food_record(
        name="Extra Virgin Olive Oil",
        cat="Nuts & Healthy Fats",
        cuisine="Mediterranean",
        diet="vegan",
        prep="raw",
        state="ingredient",
        default_g=14.0,
        servings=[{"label": "1 tbsp (14g)", "grams": 14.0, "is_default": True}],
        aliases=["olive oil", "evoo"],
        source="USDA_FDC",
        ext_id="171413",
        desc="Cold-pressed olive oil rich in monounsaturated oleic acid and vitamin E.",
        macros={"calories": 884.0, "protein": 0.0, "total_carbohydrates": 0.0, "dietary_fiber": 0.0, "total_fats": 100.0, "saturated_fats": 13.8, "monounsaturated_fats": 73.0, "polyunsaturated_fats": 10.5, "trans_fats": 0.0, "total_sugar": 0.0, "added_sugar": 0.0, "cholesterol": 0.0},
        vits={"vitamin_a": 0.0, "vitamin_b1": 0.0, "vitamin_b2": 0.0, "vitamin_b3": 0.0, "vitamin_b5": 0.0, "vitamin_b6": 0.0, "vitamin_b7": 0.0, "vitamin_b9": 0.0, "vitamin_b12": 0.0, "vitamin_c": 0.0, "vitamin_d": 0.0, "vitamin_e": 14.35, "vitamin_k": 60.2},
        mins={"calcium": 1.0, "iron": 0.56, "magnesium": 0.0, "zinc": 0.0, "potassium": 1.0, "sodium": 2.0, "phosphorus": 0.0, "selenium": 0.0, "iodine": None, "copper": 0.0, "manganese": 0.0},
    ),
]


async def seed_nutrition_into_db(db: AsyncDatabase) -> dict[str, int]:
    """Idempotently seed nutrients, allergens, categories, foods, recipes, AI config, and fitness."""
    settings = get_settings()
    now = utc_now()

    await db[Collections.NUTRIENTS].bulk_write(
        [
            UpdateOne(
                {"code": spec["code"]},
                {"$set": {**spec, "is_core": True, "updated_at": now}},
                upsert=True,
            )
            for spec in ALL_NUTRIENT_SPECS
        ],
        ordered=False,
    )

    await db[Collections.ALLERGENS].bulk_write(
        [
            UpdateOne(
                {"code": alg["code"]},
                {"$set": {**alg, "severity_note": "Common allergen"}},
                upsert=True,
            )
            for alg in ALLERGENS
        ],
        ordered=False,
    )

    cat_ids: dict[str, ObjectId] = {}
    for cat in CATEGORIES:
        existing = await db[Collections.FOOD_CATEGORIES].find_one({"slug": cat["slug"]})
        if existing:
            cat_ids[cat["name"]] = existing["_id"]
        else:
            cid = ObjectId()
            await db[Collections.FOOD_CATEGORIES].insert_one(
                {
                    "_id": cid,
                    "name": cat["name"],
                    "slug": cat["slug"],
                    "description": f"{cat['name']} food items",
                    "parent_category_id": None,
                    "icon": cat["icon"],
                    "display_order": cat["display_order"],
                    "is_active": True,
                    "created_at": now,
                }
            )
            cat_ids[cat["name"]] = cid

    food_by_name: dict[str, dict[str, Any]] = {}
    for fdata in SEED_FOODS:
        existing = await db[Collections.FOODS].find_one({"external_source_id": fdata["external_source_id"]})
        if existing:
            food_by_name[fdata["name"]] = existing
            continue
        fid = ObjectId()
        doc = {
            "_id": fid,
            **fdata,
            "slug": f"{slugify(fdata['name'])}-{str(fid)[-6:]}",
            "category_id": cat_ids.get(fdata["category_name"]),
            "image_url": None,
            "verification_status": "verified",
            "is_published": True,
            "data_version": "1.0",
            "created_by": None,
            "verified_by": None,
            "created_at": now,
            "updated_at": now,
        }
        await db[Collections.FOODS].insert_one(doc)
        await sync_food_nutrients_collection(
            db,
            fid,
            doc["macronutrients_per_100g"],
            doc["vitamins_per_100g"],
            doc["minerals_per_100g"],
            doc["source"],
            "1.0",
            True,
        )
        food_by_name[fdata["name"]] = doc

    recipe_defs = [
        {
            "title": "Oats, Banana & Almond Power Bowl",
            "cuisine": "International",
            "diet_classification": "vegetarian",
            "category": "breakfast",
            "prep_time_min": 5,
            "cook_time_min": 8,
            "servings": 1,
            "tags": ["high-fiber", "breakfast", "tree_nuts", "dairy"],
            "description": "Warm rolled oats topped with Greek yogurt, sliced banana, and toasted almonds.",
            "instructions": [
                "Simmer 60g rolled oats in water for 6-8 minutes until creamy.",
                "Top with 100g Greek yogurt, 118g sliced banana, and 20g almonds.",
            ],
            "ingredients": [
                ("Rolled Oats", 60.0, "rolled"),
                ("Plain Greek Yogurt (Dahi)", 100.0, "chilled"),
                ("Banana, Fresh", 118.0, "sliced"),
                ("Almonds, Raw", 20.0, "chopped"),
            ],
        },
        {
            "title": "High-Protein Dal Tadka, Roti & Spinach Thali",
            "cuisine": "Indian",
            "diet_classification": "vegetarian",
            "category": "lunch",
            "prep_time_min": 10,
            "cook_time_min": 20,
            "servings": 1,
            "tags": ["indian", "balanced", "high-fiber", "gluten", "dairy"],
            "description": "Wholesome North Indian thali combining yellow dal tadka, two whole wheat rotis, and sauteed palak.",
            "instructions": [
                "Warm 200g yellow dal tadka.",
                "Prepare two fresh whole wheat rotis (70g total).",
                "Lightly wilt 100g fresh spinach with 5g olive oil.",
            ],
            "ingredients": [
                ("Yellow Dal Tadka", 200.0, "hot"),
                ("Whole Wheat Roti", 70.0, "fresh tawa"),
                ("Spinach (Palak), Raw", 100.0, "wilted"),
                ("Extra Virgin Olive Oil", 5.0, "saute"),
            ],
        },
        {
            "title": "Palak Paneer & Steamed Basmati Bowl",
            "cuisine": "North Indian",
            "diet_classification": "vegetarian",
            "category": "dinner",
            "prep_time_min": 15,
            "cook_time_min": 20,
            "servings": 2,
            "tags": ["indian", "high-protein", "calcium-rich", "dairy"],
            "description": "Iron and calcium rich spinach gravy paired with protein-packed paneer cubes and steamed basmati rice.",
            "instructions": [
                "Blanch and puree 250g fresh spinach.",
                "Saute gently with 14g olive oil and simmer 200g cubed paneer.",
                "Serve alongside 240g steamed basmati rice.",
            ],
            "ingredients": [
                ("Spinach (Palak), Raw", 250.0, "pureed"),
                ("Paneer (Indian Cottage Cheese)", 200.0, "cubed"),
                ("Steamed Basmati Rice", 240.0, "steamed"),
                ("Extra Virgin Olive Oil", 14.0, "tempering"),
            ],
        },
        {
            "title": "Mediterranean Grilled Chicken & Chickpea Plate",
            "cuisine": "Mediterranean",
            "diet_classification": "non_vegetarian",
            "category": "dinner",
            "prep_time_min": 10,
            "cook_time_min": 15,
            "servings": 1,
            "tags": ["high-protein", "gluten-free", "non-veg"],
            "description": "Lean grilled chicken breast served over warm chickpeas, baby spinach, and olive oil.",
            "instructions": [
                "Grill seasoned 150g chicken breast until internal temperature reaches 74C.",
                "Toss 120g boiled chickpeas with 80g fresh spinach and 10g extra virgin olive oil.",
            ],
            "ingredients": [
                ("Grilled Chicken Breast", 150.0, "sliced"),
                ("Chickpeas (Kabuli Chana), Boiled", 120.0, "warm"),
                ("Spinach (Palak), Raw", 80.0, "fresh"),
                ("Extra Virgin Olive Oil", 10.0, "dressing"),
            ],
        },
        {
            "title": "South Indian Idli & Yogurt Protein Snack",
            "cuisine": "South Indian",
            "diet_classification": "vegetarian",
            "category": "snacks",
            "prep_time_min": 5,
            "cook_time_min": 10,
            "servings": 1,
            "tags": ["south-indian", "light", "dairy"],
            "description": "Light steamed idlis paired with probiotic dahi and toasted almonds.",
            "instructions": [
                "Steam 120g idlis until soft.",
                "Serve with 100g Greek yogurt and 14g almonds.",
            ],
            "ingredients": [
                ("Steamed Idli", 120.0, "steamed"),
                ("Plain Greek Yogurt (Dahi)", 100.0, "side"),
                ("Almonds, Raw", 14.0, "chopped"),
            ],
        },
        {
            "title": "Omega-3 Salmon, Spinach & Basmati Dinner",
            "cuisine": "International",
            "diet_classification": "non_vegetarian",
            "category": "lunch",
            "prep_time_min": 10,
            "cook_time_min": 15,
            "servings": 1,
            "tags": ["omega-3", "vitamin-d", "fish"],
            "description": "Grilled Atlantic salmon paired with steamed rice, wilted spinach, and olive oil.",
            "instructions": [
                "Grill 140g salmon fillet with 7g olive oil.",
                "Serve with 150g steamed basmati rice and 100g wilted spinach.",
            ],
            "ingredients": [
                ("Grilled Atlantic Salmon", 140.0, "grilled"),
                ("Steamed Basmati Rice", 150.0, "steamed"),
                ("Spinach (Palak), Raw", 100.0, "steamed"),
                ("Extra Virgin Olive Oil", 7.0, "drizzle"),
            ],
        },
    ]

    for rdef in recipe_defs:
        if await db[Collections.RECIPES].find_one({"title": rdef["title"]}):
            continue
        pairs = []
        ing_rows = []
        for idx, (fname, grams, note) in enumerate(rdef["ingredients"]):
            fdoc = food_by_name[fname]
            pairs.append((fdoc, grams))
            ing_rows.append(
                {
                    "food_id": fdoc["_id"],
                    "food_name": fdoc["name"],
                    "weight_grams": grams,
                    "preparation_note": note,
                    "order_index": idx,
                }
            )
        tot_nut, per_srv_nut = calculate_recipe_nutrition(pairs, rdef["servings"])
        rid = ObjectId()
        await db[Collections.RECIPES].insert_one(
            {
                "_id": rid,
                "title": rdef["title"],
                "slug": f"{slugify(rdef['title'])}-{str(rid)[-6:]}",
                "description": rdef["description"],
                "cuisine": rdef["cuisine"],
                "diet_classification": rdef["diet_classification"],
                "category": rdef["category"],
                "prep_time_min": rdef["prep_time_min"],
                "cook_time_min": rdef["cook_time_min"],
                "servings": rdef["servings"],
                "instructions": rdef["instructions"],
                "image_url": None,
                "tags": rdef["tags"],
                "total_nutrition": tot_nut,
                "per_serving_nutrition": per_srv_nut,
                "is_published": True,
                "is_verified": True,
                "popularity_score": 85,
                "created_by": None,
                "created_at": now,
                "updated_at": now,
            }
        )
        for row in ing_rows:
            row["recipe_id"] = rid
        await db[Collections.RECIPE_INGREDIENTS].insert_many(ing_rows)

    await db[Collections.AI_CONFIGURATIONS].update_one(
        {"config_key": "default"},
        {
            "$setOnInsert": {
                "config_key": "default",
                "primary_provider": settings.AI_PRIMARY_PROVIDER,
                "model_name": settings.GEMINI_MODEL,
                "fallback_provider": settings.AI_FALLBACK_PROVIDER,
                "fallback_model_name": settings.OPENAI_MODEL,
                "confidence_threshold": 0.65,
                "low_confidence_review_threshold": 0.75,
                "max_tokens": 1200,
                "temperature": 0.2,
                "timeout_seconds": 25.0,
                "rate_limit_per_minute": 30,
                "daily_user_scan_limit": 50,
                "default_scan_mode": "smart_plate",
                "max_image_size_mb": 10,
                "cost_per_1k_tokens_usd": 0.0008,
                "daily_cost_budget_usd": 25.0,
                "enable_external_nutrition_apis": False,
                "updated_by": None,
                "updated_at": now,
            }
        },
        upsert=True,
    )

    ex_cnt, plan_cnt = await seed_fitness_into_db(db)
    return {
        "nutrients": len(ALL_NUTRIENT_SPECS),
        "categories": len(CATEGORIES),
        "allergens": len(ALLERGENS),
        "foods": len(SEED_FOODS),
        "recipes": len(recipe_defs),
        "exercises": ex_cnt,
        "workout_plans": plan_cnt,
    }


async def seed_all() -> None:
    settings = get_settings()
    db = await MongoDBManager.connect(settings.MONGODB_URI, settings.MONGODB_DB_NAME)
    try:
        await ensure_collections_and_indexes(db, apply_coll_mod=False)
        counts = await seed_nutrition_into_db(db)
        print(
            f"Seeded NutriVision DB '{settings.MONGODB_DB_NAME}': "
            f"{counts['nutrients']} nutrients, {counts['categories']} categories, "
            f"{counts['allergens']} allergens, {counts['foods']} foods, {counts['recipes']} recipes, "
            f"{counts['exercises']} exercises, {counts['workout_plans']} weekly workout plan."
        )
    finally:
        await MongoDBManager.close()
