"""Document serialization and MongoDB helper utilities."""

from datetime import datetime, timezone
from typing import Any

from bson import ObjectId
from fastapi import HTTPException, status


def utc_now() -> datetime:
    """Return timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def today_utc_str() -> str:
    """Return current UTC date formatted as YYYY-MM-DD."""
    return utc_now().strftime("%Y-%m-%d")


def parse_object_id(value: str | ObjectId, field_name: str = "id") -> ObjectId:
    """Parse string to ObjectId or raise 400 Bad Request."""
    if isinstance(value, ObjectId):
        return value
    if not isinstance(value, str) or not ObjectId.is_valid(value):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid ObjectId for '{field_name}': {value}",
        )
    return ObjectId(value)


def serialize_value(val: Any) -> Any:
    """Recursively convert MongoDB ObjectIds and datetimes for JSON responses."""
    if isinstance(val, ObjectId):
        return str(val)
    if isinstance(val, datetime):
        if val.tzinfo is None:
            val = val.replace(tzinfo=timezone.utc)
        return val.isoformat()
    if isinstance(val, list):
        return [serialize_value(item) for item in val]
    if isinstance(val, dict):
        return {k: serialize_value(v) for k, v in val.items()}
    return val


def serialize_doc(doc: dict[str, Any] | None) -> dict[str, Any] | None:
    """Convert a MongoDB document into a JSON-safe dictionary with string 'id'."""
    if doc is None:
        return None
    out: dict[str, Any] = {}
    for key, val in doc.items():
        if key == "_id":
            out["id"] = str(val)
        else:
            out[key] = serialize_value(val)
    return out


def slugify(text: str) -> str:
    """Generate a URL-friendly ASCII slug from a string."""
    import re

    cleaned = re.sub(r"[^a-zA-Z0-9\s-]", "", text.lower()).strip()
    return re.sub(r"[\s_-]+", "-", cleaned) or "item"
