"""Unit tests for AI Vision structured JSON extraction, hallucination stripping, and external failure handling."""

import io
import json
import httpx
import numpy as np
import pytest
from bson import ObjectId
from PIL import Image, ImageDraw

from app.ai.segmentation import segment_food_regions
from app.ai.vision import (
    VisionRecognitionOutput,
    _call_gemini_vision,
    _call_openai_vision,
)
from app.core.config import get_settings
from app.integrations.nutrition_apis import lookup_open_food_facts_barcode, search_usda_fdc
from app.integrations.storage import crop_image_region, validate_and_inspect_image


@pytest.mark.asyncio
async def test_gemini_vision_strips_hallucinated_nutrients(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    get_settings.cache_clear()

    def handler(request: httpx.Request) -> httpx.Response:
        body = {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "text": json.dumps(
                                    {
                                        "meal_name": "Dal Chawal",
                                        "calories": 9999,  # Hallucinated top-level field
                                        "detected_items": [
                                            {
                                                "name": "Yellow Dal Tadka",
                                                "confidence": 0.91,
                                                "estimated_serving_weight_g": 180.0,
                                                "preparation_method": "curried",
                                                "ingredient_candidates": ["toor dal", "ghee"],
                                                "database_search_terms": ["yellow dal tadka"],
                                                "uncertainties": ["Ghee amount uncertain"],
                                                "calories": 500,  # Hallucinated item calorie field
                                                "protein": 42,
                                            }
                                        ],
                                        "overall_warnings": [],
                                    }
                                )
                            }
                        ]
                    }
                }
            ],
            "usageMetadata": {"promptTokenCount": 120, "candidatesTokenCount": 45},
        }
        return httpx.Response(200, json=body)

    transport = httpx.MockTransport(handler)
    output, p_tok, c_tok, _ = await _call_gemini_vision(
        images=[(b"fakejpeg", "image/jpeg")],
        model_name="gemini-2.5-flash",
        temperature=0.2,
        max_tokens=1000,
        timeout_seconds=10.0,
        scan_mode="smart_plate",
        hint_text=None,
        transport=transport,
    )
    assert isinstance(output, VisionRecognitionOutput)
    assert output.meal_name == "Dal Chawal"
    assert len(output.detected_items) == 1
    dumped = output.model_dump()
    assert "calories" not in dumped
    assert "calories" not in dumped["detected_items"][0]
    assert "protein" not in dumped["detected_items"][0]
    assert p_tok == 120 and c_tok == 45
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_openai_vision_and_external_api_failures_handled_gracefully(monkeypatch):
    monkeypatch.setenv("USDA_FDC_API_KEY", "test-usda")
    monkeypatch.setenv("OPENAI_API_KEY", "test-openai")
    get_settings.cache_clear()

    def failing_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": "Service Unavailable"})

    transport = httpx.MockTransport(failing_handler)

    usda_res = await search_usda_fdc("paneer", db=None, transport=transport)
    assert usda_res == []

    off_res = await lookup_open_food_facts_barcode("8901234567890", db=None, transport=transport)
    assert off_res is None

    with pytest.raises(httpx.HTTPStatusError):
        await _call_openai_vision(
            images=[(b"fake", "image/jpeg")],
            model_name="gpt-4o-mini",
            temperature=0.2,
            max_tokens=800,
            timeout_seconds=5.0,
            scan_mode="smart_plate",
            hint_text=None,
            transport=transport,
        )
    get_settings.cache_clear()


def test_image_quality_segmentation_and_crop():
    # Create synthetic crisp plate image with two colored dish regions on light tabletop
    img = Image.new("RGB", (240, 240), color=(235, 235, 235))
    draw = ImageDraw.Draw(img)
    draw.rectangle([30, 35, 110, 115], fill=(210, 120, 40))
    draw.rectangle([130, 125, 205, 200], fill=(45, 145, 70))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92)
    raw = buf.getvalue()

    processed, meta = validate_and_inspect_image(raw, "image/jpeg")
    assert meta["width"] == 240
    assert meta["quality"]["is_too_dark"] is False
    assert "quality_score" in meta["quality"]

    seg = segment_food_regions(processed)
    assert len(seg["regions"]) >= 1
    assert seg["foreground_coverage_pct"] > 5.0

    crop = crop_image_region(processed, seg["regions"][0]["bbox_normalized"])
    with Image.open(io.BytesIO(crop)) as cropped_img:
        assert cropped_img.format == "JPEG"
        assert cropped_img.width >= 2 and cropped_img.height >= 2

    # Dark image flags low lighting
    dark_arr = np.full((120, 120, 3), 12, dtype=np.uint8)
    dark_buf = io.BytesIO()
    Image.fromarray(dark_arr).save(dark_buf, format="JPEG")
    _, dark_meta = validate_and_inspect_image(dark_buf.getvalue(), "image/jpeg")
    assert dark_meta["quality"]["is_too_dark"] is True
