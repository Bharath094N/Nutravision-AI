"""Admin AI Provider Configuration & API Usage Telemetry (/api/v1/admin/ai-config).

Never stores or returns secret API keys; secrets remain strictly in backend environment variables.
"""

from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.ai.vision import get_active_ai_config
from app.auth.dependencies import get_current_admin, require_admin_only
from app.core.config import get_settings
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import serialize_doc, utc_now
from app.services.audit_service import log_admin_activity

router = APIRouter(prefix="/admin/ai-config", tags=["Admin AI Config"])


class AIConfigUpdateRequest(BaseModel):
    primary_provider: str = Field(pattern="^(gemini|openai)$")
    model_name: str = Field(min_length=2, max_length=100)
    fallback_provider: str = Field(pattern="^(gemini|openai|none)$")
    fallback_model_name: str = Field(default="gpt-4o-mini", max_length=100)
    default_scan_mode: str = Field(default="smart_plate")
    confidence_threshold: float = Field(ge=0.1, le=0.99)
    low_confidence_review_threshold: float = Field(ge=0.1, le=0.99)
    max_tokens: int = Field(ge=200, le=8192)
    temperature: float = Field(ge=0.0, le=1.5)
    timeout_seconds: float = Field(ge=3.0, le=120.0)
    max_image_size_mb: float = Field(default=10.0, ge=1.0, le=25.0)
    rate_limit_per_minute: int = Field(ge=1, le=1000)
    daily_user_scan_limit: int = Field(ge=1, le=1000)
    cost_per_1k_tokens_usd: float = Field(default=0.0005, ge=0.0, le=1.0)
    daily_cost_budget_usd: float = Field(default=25.0, ge=0.5, le=10000.0)
    enable_external_nutrition_apis: bool = False


@router.get("")
async def get_ai_config_admin(
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    settings = get_settings()
    config = await get_active_ai_config(db)
    clean_config = serialize_doc(config) if "_id" in config else config

    # Aggregate provider health & latency from api_usage_logs
    health_pipeline = [
        {
            "$group": {
                "_id": "$service",
                "total_calls": {"$sum": 1},
                "success_calls": {"$sum": {"$cond": ["$success", 1, 0]}},
                "failed_calls": {"$sum": {"$cond": ["$success", 0, 1]}},
                "avg_latency_ms": {"$avg": "$latency_ms"},
                "total_tokens": {"$sum": {"$ifNull": ["$tokens_used", 0]}},
            }
        }
    ]
    health_cursor = await db[Collections.API_USAGE_LOGS].aggregate(health_pipeline)
    health_stats = await health_cursor.to_list(length=20)

    return {
        "config": clean_config,
        "secrets_status": {
            "gemini_key_configured": bool(settings.GEMINI_API_KEY),
            "openai_key_configured": bool(settings.OPENAI_API_KEY),
            "usda_key_configured": bool(settings.USDA_FDC_API_KEY),
            "edamam_configured": bool(settings.EDAMAM_APP_ID and settings.EDAMAM_APP_KEY),
            "demo_fallback_enabled": settings.ENABLE_DEMO_AI_FALLBACK,
        },
        "provider_health": [
            {
                "service": h["_id"],
                "total_calls": h["total_calls"],
                "success_calls": h["success_calls"],
                "failed_calls": h["failed_calls"],
                "avg_latency_ms": round(float(h.get("avg_latency_ms") or 0), 1),
                "total_tokens": h["total_tokens"],
            }
            for h in health_stats
        ],
    }


@router.put("")
async def update_ai_config_admin(
    payload: AIConfigUpdateRequest,
    request: Request,
    current_admin: dict = Depends(require_admin_only),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    now = utc_now()
    update_doc = {
        "config_key": "default",
        **payload.model_dump(),
        "updated_by": current_admin["_id"],
        "updated_at": now,
    }
    await db[Collections.AI_CONFIGURATIONS].update_one(
        {"config_key": "default"},
        {"$set": update_doc},
        upsert=True,
    )
    await log_admin_activity(
        db,
        admin_id=current_admin["_id"],
        admin_email=current_admin["email"],
        action="update_ai_configuration",
        resource_type="ai_configurations",
        resource_id="default",
        details={
            "primary_provider": payload.primary_provider,
            "model_name": payload.model_name,
            "confidence_threshold": payload.confidence_threshold,
        },
        request=request,
    )
    saved = await db[Collections.AI_CONFIGURATIONS].find_one({"config_key": "default"})
    return {"message": "AI configuration saved.", "config": serialize_doc(saved)}


@router.get("/usage")
async def list_api_usage_logs(
    service: str | None = None,
    current_admin: dict = Depends(get_current_admin),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    query: dict[str, Any] = {}
    if service and service != "all":
        query["service"] = service
    logs = (
        await db[Collections.API_USAGE_LOGS]
        .find(query)
        .sort("created_at", -1)
        .limit(100)
        .to_list(length=100)
    )
    return {"items": [serialize_doc(l) for l in logs]}
