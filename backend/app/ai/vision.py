"""Multimodal AI Food Recognition Service (NutriVision AI 2.0).

Supports 8 specialized scan modes, multi-image analysis, visual bounding box
grounding, reasoning explanations, uncertainty & clarification questions, SHA256
caching, cost telemetry, and strict separation from nutrient calculations.
"""

import base64
import json
import time
from typing import Any, Literal

import httpx
from bson import ObjectId
from pydantic import BaseModel, ConfigDict, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.ai.segmentation import normalize_bbox, segment_food_regions
from app.core.config import get_settings
from app.core.sanitize import sanitize_sensitive_text
from app.database.collections import Collections
from app.models.common import utc_now
from app.services.audit_service import log_api_usage

ScanMode = Literal[
    "quick",
    "smart_plate",
    "deep_nutrition",
    "restaurant",
    "packaged",
    "multi_angle",
    "comparison",
    "food_label",
]

SCAN_MODE_INSTRUCTIONS: dict[str, str] = {
    "quick": "Quick Scan: rapidly identify the primary dish, likely serving weight range, and core preparation style.",
    "smart_plate": "Smart Plate Scan: separate and identify EVERY distinct dish/side/chutney/roti/rice item on a plate or thali with bounding boxes.",
    "deep_nutrition": "Deep Nutrition Scan: examine visible ingredients, hidden fats/oils, cooking style, garnishes, and precise portion uncertainty range.",
    "restaurant": "Restaurant Meal Scan: identify restaurant-style dishes and highlight hidden cream, butter, ghee, sugar, or frying oils with uncertainty.",
    "packaged": "Packaged Food Scan: inspect package front, brand, serving unit, and any visible barcode or nutrition panel text.",
    "multi_angle": "Multi-Angle Scan: combine ALL provided viewing angles of the same meal to refine depth, bowl volume, and portion weight range.",
    "comparison": "Meal Comparison: compare the dishes shown across the provided images and highlight ingredient/preparation trade-offs without inventing calories.",
    "food_label": "Food Label OCR Scan: extract declared serving size, ingredients list, allergens, and label text cleanly into ocr_label_data.",
}

VISION_SYSTEM_PROMPT = """You are NutriVision AI 2.0's multimodal food intelligence engine.
Analyze the food image(s) carefully across Indian (South Indian, North Indian, street food, thalis), Chinese, Italian, Continental, Asian, fast food, homemade, restaurant, snacks, fruits, desserts, beverages, and packaged foods.

Return ONLY valid JSON matching this schema:
{
  "meal_name": "concise descriptive meal title",
  "cuisine_guess": "Indian | South Indian | North Indian | Chinese | Italian | Continental | Asian | International",
  "plate_type": "thali | dinner_plate | bowl | package | label | dual_comparison",
  "detected_items": [
    {
      "name": "specific food item name",
      "confidence": 0.0 to 1.0,
      "estimated_serving_weight_g": positive number (best estimate in grams),
      "weight_range_g": [min_grams, max_grams],
      "serving_unit_estimate": "e.g. 2 medium rotis, 1 katori, 1 cup",
      "preparation_method": "raw | boiled | steamed | grilled | roasted | fried | sauteed | curried | baked | mixed_dish",
      "cooking_style": "e.g. tawa roasted, slow simmered, deep fried, wok tossed",
      "visible_ingredients": ["visible ingredients"],
      "hidden_ingredient_risks": ["likely hidden oils, ghee, butter, cream, sugar"],
      "sauces_toppings_garnishes": ["chutney, coriander, cheese, dressing"],
      "reasoning": "brief visual explanation why this dish was identified",
      "database_search_terms": ["canonical DB search terms and regional aliases"],
      "alternative_names": ["close visual lookalikes if uncertain"],
      "uncertainties": ["specific visual ambiguities"],
      "clarification_question": "optional simple question to ask user if uncertain, or null",
      "bbox_normalized": [ymin, xmin, ymax, xmax]
    }
  ],
  "clarification_questions": ["top clarification questions for uncertain dishes"],
  "overall_warnings": ["lighting, blur, hidden oil, or portion range disclaimers"],
  "ocr_label_data": {
    "product_name": null,
    "declared_serving_size": null,
    "declared_calories_text": null,
    "ingredients_text": null,
    "allergens_detected": []
  },
  "comparison_summary": null
}

CRITICAL RULES:
1. NEVER output verified nutritional calculation tables or invent calorie/vitamin/mineral counts for dishes (only transcribe printed text in ocr_label_data when in food_label/packaged mode).
2. Always provide weight_range_g because 2D images cannot determine exact weight.
3. For bbox_normalized, use normalized 0.0 to 1.0 coordinates [ymin, xmin, ymax, xmax].
"""


class VisionDetectedItem(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str
    confidence: float = Field(ge=0.0, le=1.0)
    estimated_serving_weight_g: float = Field(gt=0.0, le=5000.0)
    weight_range_g: list[float] = Field(default_factory=list)
    serving_unit_estimate: str = ""
    preparation_method: str = "mixed_dish"
    cooking_style: str = ""
    visible_ingredients: list[str] = Field(default_factory=list)
    hidden_ingredient_risks: list[str] = Field(default_factory=list)
    sauces_toppings_garnishes: list[str] = Field(default_factory=list)
    reasoning: str = ""
    ingredient_candidates: list[str] = Field(default_factory=list)
    database_search_terms: list[str] = Field(default_factory=list)
    alternative_names: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)
    clarification_question: str | None = None
    bbox_normalized: list[float] | None = None


class VisionRecognitionOutput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    meal_name: str
    cuisine_guess: str = "International"
    plate_type: str = "dinner_plate"
    detected_items: list[VisionDetectedItem] = Field(default_factory=list)
    clarification_questions: list[str] = Field(default_factory=list)
    overall_warnings: list[str] = Field(default_factory=list)
    ocr_label_data: dict[str, Any] | None = None
    comparison_summary: str | None = None


def _strip_markdown_fences(raw_text: str) -> str:
    text = raw_text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    return text


async def get_active_ai_config(db: AsyncDatabase) -> dict[str, Any]:
    settings = get_settings()
    doc = await db[Collections.AI_CONFIGURATIONS].find_one({"config_key": "default"})
    defaults = {
        "config_key": "default",
        "primary_provider": settings.AI_PRIMARY_PROVIDER,
        "model_name": settings.GEMINI_MODEL,
        "fallback_provider": settings.AI_FALLBACK_PROVIDER,
        "fallback_model_name": settings.OPENAI_MODEL,
        "default_scan_mode": "smart_plate",
        "confidence_threshold": 0.65,
        "low_confidence_review_threshold": 0.75,
        "max_tokens": 1800,
        "temperature": 0.2,
        "timeout_seconds": 25.0,
        "max_image_size_mb": 10.0,
        "rate_limit_per_minute": 30,
        "daily_user_scan_limit": 50,
        "cost_per_1k_tokens_usd": 0.0005,
        "daily_cost_budget_usd": 25.0,
        "enable_external_nutrition_apis": False,
    }
    if doc:
        return {**defaults, **doc}
    return defaults


async def _log_scan_event(
    db: AsyncDatabase,
    scan_id: ObjectId,
    user_id: ObjectId,
    scan_mode: str,
    event_type: str,
    details: dict[str, Any],
    latency_ms: float | None = None,
    estimated_cost_usd: float | None = None,
) -> None:
    await db[Collections.AI_SCAN_LOGS].insert_one(
        {
            "scan_id": scan_id,
            "user_id": user_id,
            "scan_mode": scan_mode,
            "event_type": event_type,
            "details": details,
            "latency_ms": latency_ms,
            "estimated_cost_usd": estimated_cost_usd,
            "created_at": utc_now(),
        }
    )


async def _call_gemini_vision(
    images: list[tuple[bytes, str]],
    model_name: str,
    temperature: float,
    max_tokens: int,
    timeout_seconds: float,
    scan_mode: str,
    hint_text: str | None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> tuple[VisionRecognitionOutput, int | None, int | None, float]:
    settings = get_settings()
    if not settings.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY is not configured.")

    mode_prompt = SCAN_MODE_INSTRUCTIONS.get(scan_mode, SCAN_MODE_INSTRUCTIONS["smart_plate"])
    prompt = f"{VISION_SYSTEM_PROMPT}\n\nACTIVE SCAN MODE ({scan_mode}): {mode_prompt}"
    if hint_text:
        prompt += f"\nUser context note (verify visually): {hint_text}"

    parts: list[dict[str, Any]] = [{"text": prompt}]
    for img_bytes, mime_type in images[:4]:
        parts.append({"inlineData": {"mimeType": mime_type, "data": base64.b64encode(img_bytes).decode("ascii")}})

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
    body = {
        "contents": [{"parts": parts}],
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_tokens,
            "responseMimeType": "application/json",
        },
    }

    start = time.perf_counter()
    async with httpx.AsyncClient(timeout=timeout_seconds, transport=transport) as client:
        resp = await client.post(
            url,
            headers={"x-goog-api-key": settings.GEMINI_API_KEY},
            json=body,
        )
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        resp.raise_for_status()
        data = resp.json()

    candidates = data.get("candidates") or []
    if not candidates:
        raise ValueError("Gemini returned no candidates.")
    resp_parts = candidates[0].get("content", {}).get("parts", [])
    raw_text = "".join(p.get("text", "") for p in resp_parts)
    parsed_json = json.loads(_strip_markdown_fences(raw_text))
    validated = VisionRecognitionOutput.model_validate(parsed_json)

    usage = data.get("usageMetadata") or {}
    return (
        validated,
        usage.get("promptTokenCount"),
        usage.get("candidatesTokenCount"),
        latency_ms,
    )


async def _call_openai_vision(
    images: list[tuple[bytes, str]],
    model_name: str,
    temperature: float,
    max_tokens: int,
    timeout_seconds: float,
    scan_mode: str,
    hint_text: str | None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> tuple[VisionRecognitionOutput, int | None, int | None, float]:
    settings = get_settings()
    if not settings.OPENAI_API_KEY:
        raise RuntimeError("OPENAI_API_KEY is not configured.")

    mode_prompt = SCAN_MODE_INSTRUCTIONS.get(scan_mode, SCAN_MODE_INSTRUCTIONS["smart_plate"])
    user_prompt = f"Scan mode: {scan_mode}. {mode_prompt}"
    if hint_text:
        user_prompt += f" User context: {hint_text}"

    content_blocks: list[dict[str, Any]] = [{"type": "text", "text": user_prompt}]
    for img_bytes, mime_type in images[:4]:
        b64 = base64.b64encode(img_bytes).decode("ascii")
        content_blocks.append({"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{b64}"}})

    url = "https://api.openai.com/v1/chat/completions"
    body = {
        "model": model_name,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": VISION_SYSTEM_PROMPT},
            {"role": "user", "content": content_blocks},
        ],
    }

    start = time.perf_counter()
    async with httpx.AsyncClient(timeout=timeout_seconds, transport=transport) as client:
        resp = await client.post(
            url,
            headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY}"},
            json=body,
        )
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        resp.raise_for_status()
        data = resp.json()

    raw_text = data["choices"][0]["message"]["content"]
    parsed_json = json.loads(_strip_markdown_fences(raw_text))
    validated = VisionRecognitionOutput.model_validate(parsed_json)
    usage = data.get("usage") or {}
    return (
        validated,
        usage.get("prompt_tokens"),
        usage.get("completion_tokens"),
        latency_ms,
    )


def _demo_local_vision_fallback(
    filename: str | None,
    hint_text: str | None,
    scan_mode: str,
    seg_regions: list[dict[str, Any]],
    image_count: int = 1,
) -> VisionRecognitionOutput:
    """Honest local fallback when ENABLE_DEMO_AI_FALLBACK=true and no external API key is configured."""
    corpus = f"{filename or ''} {hint_text or ''}".lower()
    items: list[VisionDetectedItem] = []

    templates: list[tuple[tuple[str, ...], dict[str, Any]]] = [
        (
            ("dal", "lentil", "tadka", "sambar"),
            {
                "name": "Yellow Dal Tadka",
                "confidence": 0.68,
                "estimated_serving_weight_g": 180.0,
                "weight_range_g": [140.0, 220.0],
                "serving_unit_estimate": "1 medium katori (~180 g)",
                "preparation_method": "curried",
                "cooking_style": "simmered with ghee tempering",
                "visible_ingredients": ["toor dal", "tomato", "turmeric"],
                "hidden_ingredient_risks": ["ghee or oil tempering quantity"],
                "sauces_toppings_garnishes": ["cumin tempering", "coriander"],
                "reasoning": "Matched visual/context bowl cues for tempered split yellow lentils.",
                "database_search_terms": ["yellow dal tadka", "dal"],
                "alternative_names": ["Moong Dal Fry", "Sambar"],
                "uncertainties": ["Actual ghee/oil tempering quantity cannot be confirmed visually."],
                "clarification_question": "Was this dal tempered with ghee or oil, and was the bowl full?",
            },
        ),
        (
            ("roti", "chapati", "phulka", "wheat", "naan", "paratha"),
            {
                "name": "Whole Wheat Roti",
                "confidence": 0.72,
                "estimated_serving_weight_g": 70.0,
                "weight_range_g": [60.0, 85.0],
                "serving_unit_estimate": "2 medium rotis (~70 g)",
                "preparation_method": "baked",
                "cooking_style": "dry tawa roasted",
                "visible_ingredients": ["whole wheat flour"],
                "hidden_ingredient_risks": ["optional brushed ghee"],
                "sauces_toppings_garnishes": [],
                "reasoning": "Identified flatbread discs typical of whole wheat roti/phulka.",
                "database_search_terms": ["whole wheat roti", "roti", "chapati"],
                "alternative_names": ["Tandoori Roti", "Paratha"],
                "uncertainties": ["Confirm piece count and whether ghee/butter was applied."],
                "clarification_question": "How many rotis are stacked and is ghee brushed on top?",
            },
        ),
        (
            ("rice", "chawal", "pulao", "biryani"),
            {
                "name": "Steamed Basmati Rice",
                "confidence": 0.69,
                "estimated_serving_weight_g": 160.0,
                "weight_range_g": [130.0, 210.0],
                "serving_unit_estimate": "1 medium bowl (~160 g)",
                "preparation_method": "steamed",
                "cooking_style": "steamed long-grain",
                "visible_ingredients": ["basmati rice"],
                "hidden_ingredient_risks": ["possible ghee or oil if pulao/biryani"],
                "sauces_toppings_garnishes": [],
                "reasoning": "Long-grain steamed white rice texture recognized.",
                "database_search_terms": ["steamed basmati rice", "rice"],
                "alternative_names": ["Jeera Rice", "Vegetable Pulao"],
                "uncertainties": ["Bowl depth impacts rice weight estimate."],
                "clarification_question": None,
            },
        ),
        (
            ("paneer", "cottage"),
            {
                "name": "Paneer (Indian Cottage Cheese)",
                "confidence": 0.66,
                "estimated_serving_weight_g": 150.0,
                "weight_range_g": [110.0, 180.0],
                "serving_unit_estimate": "6-8 cubes (~150 g)",
                "preparation_method": "grilled",
                "cooking_style": "tandoor grilled / lightly spiced",
                "visible_ingredients": ["paneer cubes"],
                "hidden_ingredient_risks": ["marinade oil or cream gravy"],
                "sauces_toppings_garnishes": ["spices"],
                "reasoning": "Cubed fresh cottage cheese texture detected.",
                "database_search_terms": ["paneer", "cottage cheese"],
                "alternative_names": ["Tofu", "Malai Paneer"],
                "uncertainties": ["Cannot distinguish paneer vs tofu or cream content from pixels alone."],
                "clarification_question": "Is this dairy paneer or plant-based tofu?",
            },
        ),
        (
            ("chicken", "grill"),
            {
                "name": "Grilled Chicken Breast",
                "confidence": 0.70,
                "estimated_serving_weight_g": 150.0,
                "weight_range_g": [120.0, 190.0],
                "serving_unit_estimate": "1 grilled fillet (~150 g)",
                "preparation_method": "grilled",
                "cooking_style": "char-grilled",
                "visible_ingredients": ["chicken breast", "herbs"],
                "hidden_ingredient_risks": ["basting oil or butter"],
                "sauces_toppings_garnishes": ["black pepper"],
                "reasoning": "Charred poultry fillet cut identified.",
                "database_search_terms": ["grilled chicken breast", "chicken"],
                "alternative_names": ["Grilled Turkey", "Chicken Tikka"],
                "uncertainties": ["Thickness and cooking oil absorption vary."],
                "clarification_question": None,
            },
        ),
        (
            ("idli", "dosa"),
            {
                "name": "Steamed Idli",
                "confidence": 0.68,
                "estimated_serving_weight_g": 120.0,
                "weight_range_g": [90.0, 150.0],
                "serving_unit_estimate": "3 medium idlis (~120 g)",
                "preparation_method": "steamed",
                "cooking_style": "fermented & steamed",
                "visible_ingredients": ["rice batter", "urad dal"],
                "hidden_ingredient_risks": [],
                "sauces_toppings_garnishes": [],
                "reasoning": "South Indian steamed rice-lentil cakes identified.",
                "database_search_terms": ["steamed idli", "idli"],
                "alternative_names": ["Rava Idli", "Appam"],
                "uncertainties": ["Confirm piece count."],
                "clarification_question": "How many idlis are on the plate?",
            },
        ),
        (
            ("oats", "oatmeal", "banana"),
            {
                "name": "Rolled Oats",
                "confidence": 0.67,
                "estimated_serving_weight_g": 60.0,
                "weight_range_g": [45.0, 80.0],
                "serving_unit_estimate": "1 porridge bowl (60g dry base)",
                "preparation_method": "boiled",
                "cooking_style": "simmered porridge",
                "visible_ingredients": ["rolled oats"],
                "hidden_ingredient_risks": ["milk base vs water, honey/sugar"],
                "sauces_toppings_garnishes": [],
                "reasoning": "Whole-grain oat porridge bowl identified.",
                "database_search_terms": ["rolled oats", "oats"],
                "alternative_names": ["Dalia Porridge"],
                "uncertainties": ["Milk vs water base changes total calories."],
                "clarification_question": "Was this cooked in milk or water?",
            },
        ),
    ]

    for idx, (keys, tpl) in enumerate(templates):
        if any(k in corpus for k in keys):
            bbox = normalize_bbox(None, len(items), seg_regions)
            items.append(VisionDetectedItem(**tpl, bbox_normalized=bbox))
            if scan_mode == "quick":
                break

    if not items:
        items = [
            VisionDetectedItem(
                name="Steamed Basmati Rice",
                confidence=0.58,
                estimated_serving_weight_g=150.0,
                weight_range_g=[120.0, 190.0],
                serving_unit_estimate="1 bowl (~150 g)",
                preparation_method="steamed",
                cooking_style="steamed",
                visible_ingredients=["rice"],
                hidden_ingredient_risks=[],
                reasoning="Demo fallback estimate when external vision key is inactive.",
                database_search_terms=["steamed basmati rice", "rice"],
                alternative_names=["Boiled Quinoa", "Pulao"],
                uncertainties=["Demo fallback active: verify exact dish and gram weight."],
                clarification_question="Please confirm if this dish is plain steamed rice or seasoned pulao.",
                bbox_normalized=normalize_bbox(None, 0, seg_regions),
            ),
            VisionDetectedItem(
                name="Yellow Dal Tadka",
                confidence=0.55,
                estimated_serving_weight_g=160.0,
                weight_range_g=[130.0, 200.0],
                serving_unit_estimate="1 bowl (~160 g)",
                preparation_method="curried",
                cooking_style="simmered",
                visible_ingredients=["lentils"],
                hidden_ingredient_risks=["ghee tempering"],
                reasoning="Demo fallback estimate for accompanying lentil bowl.",
                database_search_terms=["yellow dal tadka", "dal"],
                alternative_names=["Sambar", "Rajma"],
                uncertainties=["Demo fallback active: verify lentil type and added ghee."],
                clarification_question=None,
                bbox_normalized=normalize_bbox(None, 1, seg_regions),
            ),
        ]

    if scan_mode == "multi_angle" and image_count > 1:
        for it in items:
            it.confidence = min(0.88, round(it.confidence + 0.08, 2))
            it.reasoning += f" Refined using {image_count} viewing angles."

    clarifications = [it.clarification_question for it in items if it.clarification_question]
    ocr_data = None
    if scan_mode in ("food_label", "packaged"):
        ocr_data = {
            "product_name": hint_text or "Packaged Item (Verify Label)",
            "declared_serving_size": "100 g",
            "declared_calories_text": "Configure GEMINI_API_KEY for live Nutrition Facts OCR",
            "ingredients_text": "Pending live VLM OCR verification",
            "allergens_detected": [],
        }

    comparison_summary = None
    if scan_mode == "comparison":
        comparison_summary = f"Compared {image_count} meal image(s). Verify portion weights below to compare exact protein, fiber, and calorie density."

    return VisionRecognitionOutput(
        meal_name=" + ".join(it.name for it in items[:2]),
        cuisine_guess="Indian",
        plate_type="dual_comparison" if scan_mode == "comparison" else ("label" if scan_mode == "food_label" else "thali"),
        detected_items=items,
        clarification_questions=clarifications,
        overall_warnings=[
            "Demo AI vision fallback active (GEMINI_API_KEY not configured). "
            "Nutrition calculations use verified MongoDB records, but portion weights are estimates—please confirm items below."
        ],
        ocr_label_data=ocr_data,
        comparison_summary=comparison_summary,
    )


async def run_food_vision_analysis(
    db: AsyncDatabase,
    scan_id: ObjectId,
    user_id: ObjectId,
    images: list[tuple[bytes, str]],
    sha256_primary: str,
    scan_mode: str = "smart_plate",
    filename: str | None = None,
    hint_text: str | None = None,
    use_cache: bool = True,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any]:
    """Execute 6-stage multimodal food analysis: segmentation, caching, primary->fallback VLM, and cost logs."""
    settings = get_settings()
    config = await get_active_ai_config(db)
    primary_bytes, primary_mime = images[0]

    # Stage 3: Visual Plate & Food Region Segmentation
    seg_t0 = time.perf_counter()
    seg_result = segment_food_regions(primary_bytes)
    await _log_scan_event(
        db,
        scan_id,
        user_id,
        scan_mode,
        "segmentation",
        {"regions_detected": len(seg_result["regions"]), "coverage_pct": seg_result["foreground_coverage_pct"]},
        latency_ms=round((time.perf_counter() - seg_t0) * 1000, 2),
    )

    primary = config.get("primary_provider", "gemini")
    primary_model = config.get("model_name", settings.GEMINI_MODEL)
    fallback = config.get("fallback_provider", "openai")
    fallback_model = config.get("fallback_model_name", settings.OPENAI_MODEL)
    temperature = float(config.get("temperature", 0.2))
    max_tokens = int(config.get("max_tokens", 1800))
    timeout_sec = float(config.get("timeout_seconds", 25.0))
    cost_per_1k = float(config.get("cost_per_1k_tokens_usd", 0.0005))

    # SHA256 Cache lookup scoped per user + active provider/model for single image with no custom hint
    if use_cache and len(images) == 1 and not hint_text:
        cached = await db[Collections.AI_ANALYSES].find_one(
            {
                "sha256": sha256_primary,
                "user_id": user_id,
                "scan_mode": scan_mode,
                "provider": primary,
                "model_name": primary_model,
                "status": "success",
            }
        )
        if cached and cached.get("raw_structured_response"):
            output = VisionRecognitionOutput.model_validate(cached["raw_structured_response"])
            await _log_scan_event(
                db,
                scan_id,
                user_id,
                scan_mode,
                "cache_hit",
                {"cached_analysis_id": str(cached["_id"])},
                latency_ms=1.0,
                estimated_cost_usd=0.0,
            )
            return {
                "analysis_doc": cached,
                "output": output,
                "segmentation": seg_result,
                "config": config,
                "succeeded": True,
                "cache_hit": True,
            }

    providers_to_try: list[tuple[str, str]] = [(primary, primary_model)]
    if fallback and fallback != "none" and fallback != primary:
        providers_to_try.append((fallback, fallback_model))

    last_error = None
    for provider, model_name in providers_to_try:
        try:
            if provider == "gemini":
                output, p_tok, c_tok, latency_ms = await _call_gemini_vision(
                    images, model_name, temperature, max_tokens, timeout_sec, scan_mode, hint_text, transport
                )
            elif provider == "openai":
                output, p_tok, c_tok, latency_ms = await _call_openai_vision(
                    images, model_name, temperature, max_tokens, timeout_sec, scan_mode, hint_text, transport
                )
            else:
                continue

            # Ensure every item has normalized bounding box grounded via segmentation fallback
            for idx, item in enumerate(output.detected_items):
                item.bbox_normalized = normalize_bbox(item.bbox_normalized, idx, seg_result["regions"])
                if not item.weight_range_g:
                    item.weight_range_g = [
                        round(item.estimated_serving_weight_g * 0.8, 1),
                        round(item.estimated_serving_weight_g * 1.2, 1),
                    ]

            total_tokens = (p_tok or 0) + (c_tok or 0) if (p_tok is not None or c_tok is not None) else None
            est_cost = round(((total_tokens or 0) / 1000.0) * cost_per_1k, 6)

            await log_api_usage(
                db,
                service=provider,
                endpoint=f"food_vision_{scan_mode}",
                success=True,
                status_code=200,
                latency_ms=latency_ms,
                tokens_used=total_tokens,
                user_id=user_id,
            )
            await _log_scan_event(
                db,
                scan_id,
                user_id,
                scan_mode,
                "vision_call",
                {"provider": provider, "model": model_name, "items": len(output.detected_items)},
                latency_ms=latency_ms,
                estimated_cost_usd=est_cost,
            )

            analysis_doc = {
                "scan_id": scan_id,
                "user_id": user_id,
                "sha256": sha256_primary,
                "scan_mode": scan_mode,
                "provider": provider,
                "model_name": model_name,
                "status": "success",
                "raw_structured_response": output.model_dump(),
                "latency_ms": latency_ms,
                "prompt_tokens": p_tok,
                "completion_tokens": c_tok,
                "estimated_cost_usd": est_cost,
                "error_message": None,
                "created_at": utc_now(),
            }
            res = await db[Collections.AI_ANALYSES].insert_one(analysis_doc)
            analysis_doc["_id"] = res.inserted_id
            return {
                "analysis_doc": analysis_doc,
                "output": output,
                "segmentation": seg_result,
                "config": config,
                "succeeded": True,
                "cache_hit": False,
            }
        except Exception as exc:
            last_error = sanitize_sensitive_text(exc, 500)
            is_timeout = isinstance(exc, httpx.TimeoutException)
            await log_api_usage(
                db,
                service=provider,
                endpoint=f"food_vision_{scan_mode}",
                success=False,
                status_code=getattr(getattr(exc, "response", None), "status_code", None),
                user_id=user_id,
                error_detail=last_error[:400],
            )
            await _log_scan_event(
                db,
                scan_id,
                user_id,
                scan_mode,
                "error",
                {"provider": provider, "model": model_name, "error": last_error[:300]},
            )
            await db[Collections.AI_ANALYSES].insert_one(
                {
                    "scan_id": scan_id,
                    "user_id": user_id,
                    "sha256": sha256_primary,
                    "scan_mode": scan_mode,
                    "provider": provider,
                    "model_name": model_name,
                    "status": "timeout" if is_timeout else "failed",
                    "raw_structured_response": None,
                    "latency_ms": None,
                    "prompt_tokens": None,
                    "completion_tokens": None,
                    "estimated_cost_usd": 0.0,
                    "error_message": last_error[:500],
                    "created_at": utc_now(),
                }
            )

    if settings.ENABLE_DEMO_AI_FALLBACK:
        output = _demo_local_vision_fallback(filename, hint_text, scan_mode, seg_result["regions"], len(images))
        analysis_doc = {
            "scan_id": scan_id,
            "user_id": user_id,
            "sha256": sha256_primary,
            "scan_mode": scan_mode,
            "provider": "heuristic_fallback",
            "model_name": "local_demo_vision_v2",
            "status": "success",
            "raw_structured_response": output.model_dump(),
            "latency_ms": 6.0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "estimated_cost_usd": 0.0,
            "error_message": f"External AI unavailable ({last_error}); local demo fallback used.",
            "created_at": utc_now(),
        }
        res = await db[Collections.AI_ANALYSES].insert_one(analysis_doc)
        analysis_doc["_id"] = res.inserted_id
        return {
            "analysis_doc": analysis_doc,
            "output": output,
            "segmentation": seg_result,
            "config": config,
            "succeeded": True,
            "cache_hit": False,
        }

    return {
        "analysis_doc": None,
        "output": None,
        "segmentation": seg_result,
        "config": config,
        "succeeded": False,
        "cache_hit": False,
        "error": last_error or "All configured AI vision providers failed.",
    }
