"""Matches AI-detected food items against MongoDB foods & optional external nutrition DBs."""

import re
from typing import Any

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.ai.vision import VisionRecognitionOutput
from app.database.collections import Collections
from app.integrations.nutrition_apis import search_edamam_food, search_usda_fdc
from app.nutrition.engine import calculate_food_item_nutrition


def _score_candidate(food: dict[str, Any], terms: list[str], preferred_prep: str) -> float:
    name_l = food.get("name", "").lower()
    aliases_l = [a.lower() for a in (food.get("aliases") or [])]
    score = 0.0
    for idx, term in enumerate(terms):
        t = term.lower().strip()
        if not t:
            continue
        weight = 1.0 if idx == 0 else 0.7
        if name_l == t or t in aliases_l:
            score += 100.0 * weight
        elif t in name_l or any(t in a for a in aliases_l):
            score += 45.0 * weight
        else:
            words = [w for w in re.split(r"\W+", t) if len(w) > 2]
            overlap = sum(1 for w in words if w in name_l or any(w in a for a in aliases_l))
            score += overlap * 15.0 * weight
    if food.get("verification_status") == "verified":
        score += 10.0
    if food.get("preparation_method", "").lower() == preferred_prep.lower():
        score += 5.0
    return score


async def find_best_food_matches(
    db: AsyncDatabase,
    search_terms: list[str],
    preferred_prep: str = "mixed_dish",
    enable_external: bool = False,
    user_id: ObjectId | None = None,
    limit: int = 5,
) -> list[dict[str, Any]]:
    cleaned_terms = [t.strip() for t in search_terms if t and t.strip()]
    if not cleaned_terms:
        return []

    or_clauses: list[dict[str, Any]] = []
    for term in cleaned_terms[:5]:
        escaped = re.escape(term)
        or_clauses.append({"name": {"$regex": escaped, "$options": "i"}})
        or_clauses.append({"aliases": {"$regex": escaped, "$options": "i"}})
        for token in [w for w in re.split(r"\W+", term) if len(w) > 2][:3]:
            esc_tok = re.escape(token)
            or_clauses.append({"name": {"$regex": esc_tok, "$options": "i"}})
            or_clauses.append({"aliases": {"$regex": esc_tok, "$options": "i"}})

    candidates = await db[Collections.FOODS].find({"is_published": True, "$or": or_clauses}).limit(30).to_list(length=30)
    ranked = sorted(candidates, key=lambda f: _score_candidate(f, cleaned_terms, preferred_prep), reverse=True)
    if ranked:
        return ranked[:limit]

    if enable_external:
        ext_usda = await search_usda_fdc(cleaned_terms[0], db=db, user_id=user_id, limit=3)
        if ext_usda:
            return ext_usda
        ext_edamam = await search_edamam_food(cleaned_terms[0], db=db, user_id=user_id)
        if ext_edamam:
            return ext_edamam

    return []


async def enrich_vision_output_with_nutrition(
    db: AsyncDatabase,
    vision_output: VisionRecognitionOutput,
    config: dict[str, Any],
    user_id: ObjectId,
) -> dict[str, Any]:
    """Match detected items with food database, preserve visual crops/reasoning, and run Nutrition Engine."""
    conf_thresh = float(config.get("confidence_threshold", 0.65))
    review_thresh = float(config.get("low_confidence_review_threshold", 0.75))
    enable_external = bool(config.get("enable_external_nutrition_apis", False))

    enriched_items: list[dict[str, Any]] = []
    warnings: list[str] = list(vision_output.overall_warnings)
    needs_admin_review = False
    confidences: list[float] = []

    for item in vision_output.detected_items:
        confidences.append(item.confidence)
        search_terms = [item.name] + list(item.database_search_terms) + list(item.alternative_names)
        matches = await find_best_food_matches(
            db,
            search_terms=search_terms,
            preferred_prep=item.preparation_method,
            enable_external=enable_external,
            user_id=user_id,
        )

        best_food = matches[0] if matches else None
        item_warnings = list(item.uncertainties)
        if item.confidence < conf_thresh:
            item_warnings.append(
                f"Low AI recognition confidence ({round(item.confidence * 100)}%). Verify food identity and portion."
            )
            needs_admin_review = True

        if best_food is not None:
            nutrition_preview = calculate_food_item_nutrition(best_food, item.estimated_serving_weight_g)
            matched_food_id = str(best_food["_id"]) if "_id" in best_food else None
            match_status = "matched"
            food_source = best_food.get("source", "ADMIN_CURATED")
            external_id = best_food.get("external_source_id")
            data_version = best_food.get("data_version", "1.0")
            matched_name = best_food["name"]
        else:
            nutrition_preview = None
            matched_food_id = None
            match_status = "unmatched"
            food_source = None
            external_id = None
            data_version = None
            matched_name = None
            needs_admin_review = True
            msg = f"No exact database match found for '{item.name}'. Search and assign a verified food before saving."
            item_warnings.append(msg)
            warnings.append(msg)

        alternatives = [
            {
                "food_id": str(m["_id"]) if "_id" in m else None,
                "name": m["name"],
                "category_name": m.get("category_name"),
                "source": m.get("source"),
                "calories_per_100g": (m.get("macronutrients_per_100g") or {}).get("calories"),
            }
            for m in matches[:4]
        ]

        weight_range = item.weight_range_g or [
            round(item.estimated_serving_weight_g * 0.8, 1),
            round(item.estimated_serving_weight_g * 1.2, 1),
        ]

        enriched_items.append(
            {
                "detected_name": item.name,
                "confidence": round(item.confidence, 3),
                "estimated_grams": round(item.estimated_serving_weight_g, 1),
                "weight_range_g": weight_range,
                "serving_unit_estimate": item.serving_unit_estimate or f"~{round(item.estimated_serving_weight_g)} g",
                "preparation_method": item.preparation_method,
                "cooking_style": item.cooking_style or item.preparation_method,
                "visible_ingredients": item.visible_ingredients or item.ingredient_candidates,
                "hidden_ingredient_risks": item.hidden_ingredient_risks,
                "sauces_toppings_garnishes": item.sauces_toppings_garnishes,
                "ingredient_candidates": item.visible_ingredients or item.ingredient_candidates,
                "reasoning": item.reasoning,
                "search_terms": item.database_search_terms,
                "uncertainties": item_warnings,
                "clarification_question": item.clarification_question,
                "bbox_normalized": item.bbox_normalized,
                "match_status": match_status,
                "food_id": matched_food_id,
                "matched_food_name": matched_name,
                "source": food_source,
                "external_source_id": external_id,
                "data_version": data_version,
                "nutrition_preview": nutrition_preview,
                "alternative_matches": alternatives,
            }
        )

    overall_confidence = round(sum(confidences) / len(confidences), 3) if confidences else 0.0
    if overall_confidence < review_thresh:
        needs_admin_review = True

    status_str = "low_confidence" if overall_confidence < conf_thresh else "completed"
    return {
        "meal_name_guess": vision_output.meal_name,
        "cuisine_guess": vision_output.cuisine_guess,
        "plate_type": vision_output.plate_type,
        "detected_items": enriched_items,
        "clarification_questions": vision_output.clarification_questions,
        "ocr_label_data": vision_output.ocr_label_data,
        "comparison_summary": vision_output.comparison_summary,
        "overall_confidence": overall_confidence,
        "warnings": list(dict.fromkeys(warnings)),
        "status": status_str,
        "admin_review_status": "pending" if needs_admin_review else "none",
    }
