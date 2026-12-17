"""PyMongo Async MongoDB connection manager and transaction helper."""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from typing import Any, TypeVar

from fastapi import HTTPException, status
from pymongo import AsyncMongoClient
from pymongo.asynchronous.client_session import AsyncClientSession
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import OperationFailure, PyMongoError

from app.core.config import get_settings

logger = logging.getLogger(__name__)
T = TypeVar("T")


class MongoDBManager:
    """Singleton lifecycle manager for PyMongo Async client."""

    client: AsyncMongoClient | None = None
    db: AsyncDatabase | None = None
    _connect_lock: asyncio.Lock | None = None

    @classmethod
    def _get_lock(cls) -> asyncio.Lock:
        if cls._connect_lock is None:
            cls._connect_lock = asyncio.Lock()
        return cls._connect_lock

    @classmethod
    async def connect(cls, uri: str | None = None, db_name: str | None = None) -> AsyncDatabase:
        if cls.client is not None and cls.db is not None:
            return cls.db
        async with cls._get_lock():
            if cls.client is not None and cls.db is not None:
                return cls.db
            settings = get_settings()
            target_uri = uri or settings.MONGODB_URI
            target_db = db_name or settings.MONGODB_DB_NAME
            candidate_client = AsyncMongoClient(
                target_uri,
                maxPoolSize=50,
                minPoolSize=4,
                maxIdleTimeMS=30000,
                serverSelectionTimeoutMS=8000,
                connectTimeoutMS=8000,
                socketTimeoutMS=25000,
                retryWrites=True,
            )
            try:
                await candidate_client.admin.command("ping")
            except Exception:
                await candidate_client.close()
                raise
            cls.client = candidate_client
            cls.db = candidate_client[target_db]
            logger.info("Connected to MongoDB database '%s'", target_db)
        return cls.db

    @classmethod
    async def close(cls) -> None:
        if cls.client is not None:
            await cls.client.close()
            cls.client = None
            cls.db = None
            logger.info("Closed MongoDB connection")

    @classmethod
    def get_db(cls) -> AsyncDatabase:
        if cls.db is None:
            raise RuntimeError("MongoDB database is not initialized. Call connect() first.")
        return cls.db


async def get_database() -> AsyncDatabase:
    """FastAPI dependency returning the active AsyncDatabase."""
    if MongoDBManager.db is None:
        try:
            return await MongoDBManager.connect()
        except PyMongoError as exc:
            logger.error("MongoDB unavailable: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Database service temporarily unavailable.",
            ) from exc
    return MongoDBManager.db


async def run_with_optional_transaction(
    db: AsyncDatabase,
    fn: Callable[[AsyncClientSession | None], Awaitable[T]],
) -> T:
    """Execute multi-document writes inside a MongoDB transaction when supported (Atlas / Replica Set),
    falling back gracefully to sessionless sequential writes on standalone dev mongod instances."""
    client = db.client
    try:
        async with client.start_session() as session:
            async with await session.start_transaction():
                return await fn(session)
    except OperationFailure as exc:
        # Code 20 = IllegalOperation (transactions only supported on replica sets / mongos)
        # Code 263 = OperationNotSupportedInTransaction
        if exc.code in (20, 263) or "Transaction numbers are only allowed on a replica set" in str(exc):
            logger.debug("Standalone MongoDB detected; executing operation without multi-doc transaction.")
            return await fn(None)
        raise
