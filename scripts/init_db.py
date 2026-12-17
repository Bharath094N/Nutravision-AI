"""Initialize all 27 MongoDB collections, $jsonSchema validators, and indexes for nutrivision_db."""

import asyncio
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import get_settings  # noqa: E402
from app.database.mongodb import MongoDBManager  # noqa: E402
from app.database.schema_init import ensure_collections_and_indexes  # noqa: E402


async def main() -> None:
    settings = get_settings()
    db = await MongoDBManager.connect(settings.MONGODB_URI, settings.MONGODB_DB_NAME)
    try:
        result = await ensure_collections_and_indexes(db)
        print(f"Initialized database '{settings.MONGODB_DB_NAME}': {result}")
    finally:
        await MongoDBManager.close()


if __name__ == "__main__":
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    asyncio.run(main())
