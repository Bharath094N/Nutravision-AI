"""Conversational AI Nutrition Assistant endpoints with user-scoped history (/api/v1/assistant)."""

from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.ai.assistant import answer_nutrition_question
from app.auth.dependencies import get_current_user
from app.database.collections import Collections
from app.database.mongodb import get_database
from app.models.common import serialize_doc, utc_now
from app.schemas.common import MessageResponse

router = APIRouter(prefix="/assistant", tags=["Nutrition Assistant"])


class AssistantChatRequest(BaseModel):
    question: str = Field(min_length=2, max_length=1000)


@router.post("/chat")
async def chat_with_assistant(
    payload: AssistantChatRequest,
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    clean_q = payload.question.strip()
    result = await answer_nutrition_question(db, current_user["_id"], clean_q)
    doc = {
        "_id": ObjectId(),
        "user_id": current_user["_id"],
        "question": clean_q,
        "answer": result.get("answer", ""),
        "grounded_sources": result.get("grounded_sources", []),
        "provider": result.get("provider", "deterministic_coach"),
        "disclaimer": result.get("disclaimer", ""),
        "created_at": utc_now(),
    }
    await db[Collections.AI_CONVERSATIONS].insert_one(doc)
    result["conversation_id"] = str(doc["_id"])
    return result


@router.get("/history")
async def list_assistant_history(
    limit: int = Query(default=40, ge=1, le=100),
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> dict[str, Any]:
    docs = (
        await db[Collections.AI_CONVERSATIONS]
        .find({"user_id": current_user["_id"]})
        .sort("created_at", -1)
        .limit(limit)
        .to_list(length=limit)
    )
    docs.reverse()
    return {"items": [serialize_doc(d) for d in docs]}


@router.delete("/history", response_model=MessageResponse)
async def clear_assistant_history(
    current_user: dict = Depends(get_current_user),
    db: AsyncDatabase = Depends(get_database),
) -> MessageResponse:
    await db[Collections.AI_CONVERSATIONS].delete_many({"user_id": current_user["_id"]})
    return MessageResponse(message="AI coach conversation history cleared.")
