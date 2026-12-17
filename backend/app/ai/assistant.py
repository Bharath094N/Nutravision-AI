"""Grounded Conversational AI Nutrition Assistant.

Strictly uses authenticated user's real MongoDB meals, nutrition goals, daily summaries,
weekly trends, and verified food records. Never fabricates user history or nutrient values.
"""

import json
import re
import time
from typing import Any

import httpx
from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase

from app.core.config import get_settings
from app.core.sanitize import sanitize_sensitive_text
from app.database.collections import Collections
from app.models.common import today_utc_str
from app.services.audit_service import log_api_usage


async def _gather_grounded_context(db: AsyncDatabase, user_id: ObjectId, question: str) -> dict[str, Any]:
    today = today_utc_str()
    goal = await db[Collections.NUTRITION_GOALS].find_one({"user_id": user_id, "is_active": True})
    profile = await db[Collections.USER_PROFILES].find_one({"user_id": user_id})
    today_summary = await db[Collections.DAILY_SUMMARIES].find_one({"user_id": user_id, "date_str": today})
    today_meals = await db[Collections.MEALS].find(
        {"user_id": user_id, "date_str": today, "status": "confirmed"}
    ).to_list(length=20)
    recent_summaries = await db[Collections.DAILY_SUMMARIES].find(
        {"user_id": user_id}
    ).sort("date_str", -1).limit(7).to_list(length=7)

    # Extract food search words from question to ground factual comparisons & rich-food lookups
    q_lower = question.lower()
    tokens = [w for w in re.findall(r"[a-zA-Z]{3,}", q_lower) if w not in {
        "how", "much", "did", "consume", "today", "what", "should", "eat", "for",
        "which", "foods", "are", "rich", "can", "improve", "intake", "compare",
        "and", "analyze", "weekly", "diet", "with", "the", "have", "meal", "dinner",
        "lunch", "breakfast", "snacks", "my", "this", "week",
    }]

    matched_foods: list[dict[str, Any]] = []
    if tokens:
        or_q = [{"name": {"$regex": re.escape(t), "$options": "i"}} for t in tokens[:5]]
        or_q += [{"aliases": {"$regex": re.escape(t), "$options": "i"}} for t in tokens[:5]]
        matched_foods = await db[Collections.FOODS].find(
            {"is_published": True, "$or": or_q}
        ).limit(8).to_list(length=8)

    # Also query nutrient-rich foods if asking about iron, fiber, protein, calcium, vitamin_c, etc.
    nutrient_focus_map = {
        "iron": ("minerals_per_100g.iron", "iron"),
        "calcium": ("minerals_per_100g.calcium", "calcium"),
        "magnesium": ("minerals_per_100g.magnesium", "magnesium"),
        "zinc": ("minerals_per_100g.zinc", "zinc"),
        "potassium": ("minerals_per_100g.potassium", "potassium"),
        "fiber": ("macronutrients_per_100g.dietary_fiber", "dietary_fiber"),
        "protein": ("macronutrients_per_100g.protein", "protein"),
        "vitamin c": ("vitamins_per_100g.vitamin_c", "vitamin_c"),
        "vitamin b12": ("vitamins_per_100g.vitamin_b12", "vitamin_b12"),
        "vitamin d": ("vitamins_per_100g.vitamin_d", "vitamin_d"),
    }
    rich_foods: list[dict[str, Any]] = []
    detected_nutrient_focus = None
    for kw, (field_path, label) in nutrient_focus_map.items():
        if kw in q_lower:
            detected_nutrient_focus = (field_path, label)
            diet_filter: dict[str, Any] = {"is_published": True, field_path: {"$ne": None, "$gt": 0}}
            if profile and profile.get("dietary_pattern") in ("vegetarian", "vegan"):
                diet_filter["diet_classification"] = (
                    "vegan" if profile["dietary_pattern"] == "vegan" else {"$in": ["vegetarian", "vegan"]}
                )
            rich_foods = await db[Collections.FOODS].find(diet_filter).sort(field_path, -1).limit(5).to_list(length=5)
            break

    # Recommended recipes respecting dietary pattern
    recipe_filter: dict[str, Any] = {"is_published": True}
    if profile and profile.get("dietary_pattern") in ("vegetarian", "vegan"):
        recipe_filter["diet_classification"] = (
            "vegan" if profile["dietary_pattern"] == "vegan" else {"$in": ["vegetarian", "vegan"]}
        )
    recipes = await db[Collections.RECIPES].find(recipe_filter).sort("popularity_score", -1).limit(4).to_list(length=4)

    return {
        "today": today,
        "goal": goal,
        "profile": profile,
        "today_summary": today_summary,
        "today_meals": today_meals,
        "recent_summaries": recent_summaries,
        "matched_foods": matched_foods,
        "rich_foods": rich_foods,
        "detected_nutrient_focus": detected_nutrient_focus,
        "recipes": recipes,
    }


def _build_deterministic_grounded_reply(question: str, ctx: dict[str, Any]) -> tuple[str, list[str]]:
    """Build factual, calculation-backed response directly from MongoDB data."""
    q = question.lower()
    goal = ctx.get("goal") or {}
    summary = ctx.get("today_summary") or {}
    today_macros = (summary.get("total_nutrition") or {}).get("macronutrients") or {}
    today_mins = (summary.get("total_nutrition") or {}).get("minerals") or {}
    today_vits = (summary.get("total_nutrition") or {}).get("vitamins") or {}
    meals = ctx.get("today_meals") or []
    sources_used: list[str] = []

    cal_consumed = today_macros.get("calories")
    cal_target = goal.get("daily_calories", 2000)
    prot_consumed = today_macros.get("protein")
    prot_target = goal.get("protein_g", 75)
    carb_consumed = today_macros.get("total_carbohydrates")
    fiber_consumed = today_macros.get("dietary_fiber")
    fiber_target = goal.get("fiber_g", 30)
    fat_consumed = today_macros.get("total_fats")

    lines: list[str] = []

    # 1. Comparison query (e.g., "compare paneer and chicken")
    if "compare" in q and len(ctx["matched_foods"]) >= 2:
        f1, f2 = ctx["matched_foods"][0], ctx["matched_foods"][1]
        m1 = f1.get("macronutrients_per_100g") or {}
        m2 = f2.get("macronutrients_per_100g") or {}
        min1 = f1.get("minerals_per_100g") or {}
        min2 = f2.get("minerals_per_100g") or {}
        sources_used.extend([f1["name"], f2["name"]])
        lines.append(f"Here is a per-100g comparison from NutriVision's food composition database:")
        lines.append(
            f"- **{f1['name']}** ({f1.get('source')}): "
            f"{m1.get('calories', 'N/A')} kcal, {m1.get('protein', 'N/A')} g protein, "
            f"{m1.get('total_carbohydrates', 'N/A')} g carbs, {m1.get('total_fats', 'N/A')} g fat, "
            f"{min1.get('calcium', 'N/A')} mg calcium, {min1.get('iron', 'N/A')} mg iron."
        )
        lines.append(
            f"- **{f2['name']}** ({f2.get('source')}): "
            f"{m2.get('calories', 'N/A')} kcal, {m2.get('protein', 'N/A')} g protein, "
            f"{m2.get('total_carbohydrates', 'N/A')} g carbs, {m2.get('total_fats', 'N/A')} g fat, "
            f"{min2.get('calcium', 'N/A')} mg calcium, {min2.get('iron', 'N/A')} mg iron."
        )
        return "\n".join(lines), sources_used

    # 2. Rich-food lookup (e.g. "Which foods are rich in iron?" or "How can I improve fiber intake?")
    if ctx["rich_foods"] and ctx["detected_nutrient_focus"]:
        field_path, label = ctx["detected_nutrient_focus"]
        group_key, code = field_path.split(".")
        pretty = label.replace("_", " ").title()
        lines.append(f"Verified foods in NutriVision's database highest in **{pretty}** (per 100g):")
        for f in ctx["rich_foods"]:
            val = (f.get(group_key) or {}).get(code)
            sources_used.append(f["name"])
            lines.append(f"- **{f['name']}** ({f.get('cuisine')}, {f.get('diet_classification')}): {val} ({f.get('source')})")
        if label == "dietary_fiber":
            current_str = f"{fiber_consumed} g" if fiber_consumed is not None else "no confirmed meals yet today"
            lines.append(f"\nYour current confirmed fiber intake today is **{current_str}** vs your target of **{fiber_target} g**.")
        return "\n".join(lines), sources_used

    # 3. Weekly analysis
    if "weekly" in q or "week" in q:
        recent = ctx.get("recent_summaries") or []
        if not recent:
            return (
                "You do not have any confirmed meal summaries logged in the last 7 days yet. "
                "Log or scan your meals to unlock weekly nutrient trend insights.",
                [],
            )
        days_count = len(recent)
        cals = [
            (s.get("total_nutrition") or {}).get("macronutrients", {}).get("calories")
            for s in recent
        ]
        prots = [
            (s.get("total_nutrition") or {}).get("macronutrients", {}).get("protein")
            for s in recent
        ]
        fibers = [
            (s.get("total_nutrition") or {}).get("macronutrients", {}).get("dietary_fiber")
            for s in recent
        ]
        valid_cals = [c for c in cals if c is not None]
        valid_prots = [p for p in prots if p is not None]
        valid_fibers = [f for f in fibers if f is not None]
        avg_cal = round(sum(valid_cals) / len(valid_cals), 1) if valid_cals else 0
        avg_prot = round(sum(valid_prots) / len(valid_prots), 1) if valid_prots else 0
        avg_fiber = round(sum(valid_fibers) / len(valid_fibers), 1) if valid_fibers else 0
        lines.append(f"Based on **{days_count}** logged day(s) in your recent weekly history:")
        lines.append(f"- Average Calories: **{avg_cal} kcal/day** (Target: {cal_target} kcal)")
        lines.append(f"- Average Protein: **{avg_prot} g/day** (Target: {prot_target} g)")
        lines.append(f"- Average Dietary Fiber: **{avg_fiber} g/day** (Target: {fiber_target} g)")
        if avg_prot < prot_target:
            lines.append(f"- Opportunity: Protein averages {round(prot_target - avg_prot, 1)} g below your daily goal.")
        if avg_fiber < fiber_target:
            lines.append(f"- Opportunity: Fiber averages {round(fiber_target - avg_fiber, 1)} g below your daily goal.")
        lines.append("\n*Note: Dietary intake analytics track food patterns and do not constitute a medical or clinical deficiency diagnosis.*")
        return "\n".join(lines), ["weekly_daily_summaries"]

    # 4. Today's intake & meal recommendation (e.g., "How much protein did I consume today?", "What should I eat for dinner?")
    if not meals:
        lines.append(
            f"Today ({ctx['today']}) you have **0 confirmed meals** logged so far "
            f"(Daily goals: {cal_target} kcal, {prot_target} g protein, {fiber_target} g fiber)."
        )
    else:
        meal_names = ", ".join(f"{m.get('meal_type', 'meal').title()}: {m.get('meal_name')}" for m in meals)
        lines.append(f"Today ({ctx['today']}) across **{len(meals)} confirmed meal(s)** ({meal_names}):")
        lines.append(f"- **Calories**: {cal_consumed if cal_consumed is not None else 'Unavailable'} / {cal_target} kcal")
        lines.append(f"- **Protein**: {prot_consumed if prot_consumed is not None else 'Unavailable'} / {prot_target} g")
        lines.append(f"- **Carbohydrates**: {carb_consumed if carb_consumed is not None else 'Unavailable'} / {goal.get('carbs_g', 240)} g")
        lines.append(f"- **Dietary Fiber**: {fiber_consumed if fiber_consumed is not None else 'Unavailable'} / {fiber_target} g")
        lines.append(f"- **Total Fat**: {fat_consumed if fat_consumed is not None else 'Unavailable'} / {goal.get('fat_g', 65)} g")
        if today_mins.get("iron") is not None or today_vits.get("vitamin_c") is not None:
            lines.append(
                f"- **Selected Micronutrients**: Iron {today_mins.get('iron', 'N/A')} mg, "
                f"Calcium {today_mins.get('calcium', 'N/A')} mg, Vitamin C {today_vits.get('vitamin_c', 'N/A')} mg"
            )

    if ctx["recipes"]:
        rem_cal = round(max(0.0, float(cal_target) - float(cal_consumed or 0.0)), 0)
        rem_prot = round(max(0.0, float(prot_target) - float(prot_consumed or 0.0)), 1)
        lines.append(
            f"\nRemaining today: ~**{rem_cal} kcal** and **+{rem_prot} g protein**. "
            "Verified recipe options matching your profile:"
        )
        for rec in ctx["recipes"][:3]:
            per_srv = (rec.get("per_serving_nutrition") or {}).get("macronutrients") or {}
            sources_used.append(rec["title"])
            lines.append(
                f"- **{rec['title']}** ({rec.get('cuisine')}, {rec.get('prep_time_min', 15) + rec.get('cook_time_min', 15)} min): "
                f"{per_srv.get('calories', 'N/A')} kcal, {per_srv.get('protein', 'N/A')} g protein, "
                f"{per_srv.get('dietary_fiber', 'N/A')} g fiber per serving"
            )

    return "\n".join(lines), sources_used


async def answer_nutrition_question(
    db: AsyncDatabase,
    user_id: ObjectId,
    question: str,
    transport: httpx.AsyncBaseTransport | None = None,
) -> dict[str, Any]:
    """Generate a grounded conversational response using real backend nutrition data."""
    settings = get_settings()
    ctx = await _gather_grounded_context(db, user_id, question)
    fallback_text, sources = _build_deterministic_grounded_reply(question, ctx)

    # Optionally enhance phrasing via Gemini if API key is configured, strictly grounded in ctx
    if settings.GEMINI_API_KEY:
        compact_ctx = {
            "today": ctx["today"],
            "goal": {
                k: (ctx["goal"] or {}).get(k)
                for k in ("daily_calories", "protein_g", "carbs_g", "fiber_g", "fat_g", "water_ml")
            },
            "today_nutrition": (ctx["today_summary"] or {}).get("total_nutrition"),
            "meals_today": [
                {"meal_type": m.get("meal_type"), "meal_name": m.get("meal_name"), "calories": (m.get("total_nutrition") or {}).get("macronutrients", {}).get("calories"), "protein": (m.get("total_nutrition") or {}).get("macronutrients", {}).get("protein")}
                for m in ctx["today_meals"]
            ],
            "matched_foods_per_100g": [
                {"name": f["name"], "source": f.get("source"), "macros": f.get("macronutrients_per_100g"), "minerals": f.get("minerals_per_100g")}
                for f in (ctx["matched_foods"] + ctx["rich_foods"])[:6]
            ],
            "verified_recipes": [
                {"title": r["title"], "cuisine": r.get("cuisine"), "per_serving_macros": (r.get("per_serving_nutrition") or {}).get("macronutrients")}
                for r in ctx["recipes"][:4]
            ],
        }
        prompt = (
            "You are NutriVision AI's Nutrition Assistant. Answer the user's question concisely using ONLY the verified MongoDB JSON context below. "
            "Never invent food history or nutrient values not present in the context. Do not make clinical diagnoses.\n\n"
            f"VERIFIED_CONTEXT:\n{json.dumps(compact_ctx, default=str)}\n\nUSER_QUESTION: {question}"
        )
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings.GEMINI_MODEL}:generateContent"
        start = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=15.0, transport=transport) as client:
                resp = await client.post(
                    url,
                    headers={"x-goog-api-key": settings.GEMINI_API_KEY},
                    json={"contents": [{"parts": [{"text": prompt}]}]},
                )
                latency_ms = round((time.perf_counter() - start) * 1000, 2)
                resp.raise_for_status()
                data = resp.json()
                parts = data["candidates"][0]["content"]["parts"]
                ai_reply = "".join(p.get("text", "") for p in parts).strip()
                await log_api_usage(
                    db,
                    service="gemini",
                    endpoint="nutrition_assistant",
                    success=True,
                    status_code=200,
                    latency_ms=latency_ms,
                    user_id=user_id,
                )
                if ai_reply:
                    return {
                        "answer": ai_reply,
                        "grounded_sources": sources,
                        "provider": "gemini",
                        "disclaimer": "Based on your confirmed NutriVision meal logs and verified composition database; informational only, not medical advice.",
                    }
        except Exception as exc:
            await log_api_usage(
                db,
                service="gemini",
                endpoint="nutrition_assistant",
                success=False,
                user_id=user_id,
                error_detail=sanitize_sensitive_text(exc, 300),
            )

    return {
        "answer": fallback_text,
        "grounded_sources": sources,
        "provider": "grounded_engine",
        "disclaimer": "Calculated strictly from your confirmed NutriVision meal logs and verified food composition records; informational only, not medical advice.",
    }
