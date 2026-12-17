"""Weekly and Monthly Analytics endpoints (/api/v1/analytics)."""

from typing import Any

from fastapi import APIRouter, Depends, Query
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user
from app.database.mongodb import get_database
from app.services.analytics_service import generate_period_analytics

router = APIRouter(prefix="/analytics", tags=["Analytics"])


@router.get("/weekly")
async def get_weekly_analytics(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    return await generate_period_analytics(db, current_user["_id"], days=7)


@router.get("/monthly")
async def get_monthly_analytics(
    days: int = Query(default=30, ge=7, le=90),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    return await generate_period_analytics(db, current_user["_id"], days=days)
