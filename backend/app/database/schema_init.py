"""Idempotent MongoDB schema, JSON Schema validation, and index initializer."""

import asyncio
import logging
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import CollectionInvalid, OperationFailure

from app.database.collections import (
    ALL_COLLECTIONS,
    COLLECTION_INDEXES,
    COLLECTION_VALIDATORS,
)

logger = logging.getLogger(__name__)


async def _init_single_collection(
    db: AsyncDatabase,
    coll_name: str,
    existing: set[str],
    apply_coll_mod: bool,
) -> tuple[int, int]:
    created = 0
    idx_count = 0
    validator = COLLECTION_VALIDATORS.get(coll_name)

    if coll_name not in existing:
        try:
            kwargs = {}
            if validator:
                kwargs["validator"] = validator
                kwargs["validationLevel"] = "moderate"
                kwargs["validationAction"] = "error"
            await db.create_collection(coll_name, **kwargs)
            created = 1
        except CollectionInvalid:
            pass
    elif validator and apply_coll_mod:
        try:
            await db.command(
                {
                    "collMod": coll_name,
                    "validator": validator,
                    "validationLevel": "moderate",
                    "validationAction": "error",
                }
            )
        except OperationFailure as exc:
            logger.warning("Could not collMod validator for %s: %s", coll_name, exc)

    index_models = COLLECTION_INDEXES.get(coll_name, [])
    if index_models:
        names = await db[coll_name].create_indexes(index_models)
        idx_count = len(names)

    return created, idx_count


async def ensure_collections_and_indexes(
    db: AsyncDatabase,
    apply_coll_mod: bool = True,
) -> dict[str, int]:
    """Create all collections, apply $jsonSchema validators, and ensure indexes idempotently."""
    existing = set(await db.list_collection_names())

    results = await asyncio.gather(
        *[
            _init_single_collection(db, coll_name, existing, apply_coll_mod)
            for coll_name in ALL_COLLECTIONS
        ]
    )
    created_count = sum(r[0] for r in results)
    indexes_created = sum(r[1] for r in results)
    return {
        "collections_created": created_count,
        "total_collections": len(ALL_COLLECTIONS),
        "indexes_ensured": indexes_created,
    }
