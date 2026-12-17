"""Unit tests for the centralized 38-nutrient Python Nutrition Engine."""

import pytest

from app.nutrition.constants import MACRO_CODES, MINERAL_CODES, VITAMIN_CODES
from app.nutrition.engine import (
    aggregate_nutrition_snapshots,
    calculate_food_item_nutrition,
    calculate_personalized_targets,
    calculate_recipe_nutrition,
)


def _sample_food(name: str, cal: float, prot: float, mufa: float | None, pufa: float | None, iodine: float | None):
    macros = {c: 0.0 for c in MACRO_CODES}
    macros["calories"] = cal
    macros["protein"] = prot
    macros["total_carbohydrates"] = 20.0
    macros["dietary_fiber"] = 4.0
    macros["total_fats"] = 5.0
    macros["monounsaturated_fats"] = mufa
    macros["polyunsaturated_fats"] = pufa
    macros["omega_3"] = 0.6
    macros["omega_6"] = 1.2

    vits = {c: 1.0 for c in VITAMIN_CODES}
    vits["vitamin_b7"] = None  # Deliberately missing

    mins = {c: 10.0 for c in MINERAL_CODES}
    mins["iodine"] = iodine

    return {
        "name": name,
        "macronutrients_per_100g": macros,
        "vitamins_per_100g": vits,
        "minerals_per_100g": mins,
    }


def test_missing_nutrients_stay_none_never_zero():
    food = _sample_food("Dal", cal=140.0, prot=7.0, mufa=1.5, pufa=0.8, iodine=None)
    snap = calculate_food_item_nutrition(food, 200.0)

    assert snap["macronutrients"]["calories"] == 280.0
    assert snap["macronutrients"]["protein"] == 14.0
    assert snap["macronutrients"]["healthy_fats"] == 4.6  # (1.5 + 0.8) * 2
    assert snap["macronutrients"]["omega_3"] == 1.2
    assert snap["macronutrients"]["omega_6"] == 2.4
    assert snap["vitamins"]["vitamin_b7"] is None
    assert snap["minerals"]["iodine"] is None
    assert "vitamin_b7" in snap["unavailable_nutrients"]
    assert "iodine" in snap["unavailable_nutrients"]


def test_aggregate_preserves_partial_and_unavailable_nutrients():
    f1 = _sample_food("Dal", cal=100.0, prot=6.0, mufa=1.0, pufa=1.0, iodine=None)
    f2 = _sample_food("Egg", cal=155.0, prot=12.6, mufa=4.1, pufa=1.4, iodine=49.0)

    s1 = calculate_food_item_nutrition(f1, 100.0)
    s2 = calculate_food_item_nutrition(f2, 50.0)
    agg = aggregate_nutrition_snapshots([s1, s2])

    assert agg["macronutrients"]["calories"] == 177.5
    assert agg["macronutrients"]["protein"] == 12.3
    # vitamin_b7 is missing in BOTH -> remains None & unavailable
    assert agg["vitamins"]["vitamin_b7"] is None
    assert "vitamin_b7" in agg["unavailable_nutrients"]
    # iodine is missing in f1 but present in f2 -> summed & flagged as partial
    assert agg["minerals"]["iodine"] == 24.5
    assert "iodine" in agg["partial_nutrients"]


def test_recipe_total_and_per_serving_calculation():
    f1 = _sample_food("Oats", cal=389.0, prot=16.9, mufa=2.2, pufa=2.5, iodine=None)
    f2 = _sample_food("Yogurt", cal=73.0, prot=10.0, mufa=0.5, pufa=0.1, iodine=32.0)

    total, per_srv = calculate_recipe_nutrition([(f1, 100.0), (f2, 200.0)], servings=2)
    assert total["macronutrients"]["calories"] == 535.0
    assert per_srv["macronutrients"]["calories"] == 267.5
    assert per_srv["macronutrients"]["protein"] == 18.45


def test_personalized_targets_computation():
    targets = calculate_personalized_targets(
        age=28, gender="male", height_cm=175.0, weight_kg=72.0, activity_level="moderate", goal_type="lose_weight"
    )
    assert targets["bmi"] == 23.5
    assert targets["bmr"] > 1500
    assert targets["daily_calories"] < targets["tdee"]
    assert targets["water_ml"] >= 1800
