"""Protected first-administrator account initialization script.

Requires ADMIN_BOOTSTRAP_SECRET (matching environment variable when set) to guard
against unauthorized privilege creation. Never exposed as a public web endpoint.
"""

import argparse
import asyncio
import getpass
import hmac
import os
import sys
from pathlib import Path

from bson import ObjectId

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(BACKEND_DIR))

from app.auth.security import hash_password  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.database.collections import Collections  # noqa: E402
from app.database.mongodb import MongoDBManager  # noqa: E402
from app.database.schema_init import ensure_collections_and_indexes  # noqa: E402
from app.models.common import utc_now  # noqa: E402


async def create_first_admin(
    email: str,
    full_name: str,
    password: str,
    bootstrap_secret: str,
) -> None:
    settings = get_settings()
    expected_secret = settings.ADMIN_BOOTSTRAP_SECRET or os.environ.get("ADMIN_BOOTSTRAP_SECRET", "")
    if not expected_secret:
        raise RuntimeError(
            "ADMIN_BOOTSTRAP_SECRET must be set in environment or .env before initializing an administrator."
        )
    if not hmac.compare_digest(bootstrap_secret, expected_secret):
        raise PermissionError("Invalid ADMIN_BOOTSTRAP_SECRET provided.")
    if len(password) < 10:
        raise ValueError("Administrator password must be at least 10 characters long.")

    db = await MongoDBManager.connect(settings.MONGODB_URI, settings.MONGODB_DB_NAME)
    try:
        await ensure_collections_and_indexes(db)
        clean_email = email.strip().lower()
        existing = await db[Collections.USERS].find_one({"email": clean_email})
        if existing:
            if existing.get("role") == "admin":
                print(f"Administrator '{clean_email}' already exists. No changes made.")
                return
            raise ValueError(f"Email '{clean_email}' already belongs to a non-admin account.")

        now = utc_now()
        admin_id = ObjectId()
        await db[Collections.USERS].insert_one(
            {
                "_id": admin_id,
                "email": clean_email,
                "password_hash": hash_password(password),
                "full_name": full_name.strip(),
                "role": "admin",
                "status": "active",
                "is_verified": True,
                "onboarding_completed": True,
                "failed_login_attempts": 0,
                "locked_until": None,
                "last_login_at": None,
                "created_at": now,
                "updated_at": now,
                "deleted_at": None,
            }
        )
        await db[Collections.ADMIN_ACTIVITY_LOGS].insert_one(
            {
                "admin_id": admin_id,
                "admin_email": clean_email,
                "action": "bootstrap_first_admin",
                "resource_type": "users",
                "resource_id": str(admin_id),
                "details": {"method": "protected_cli_script"},
                "ip_address": "127.0.0.1",
                "user_agent": "create_admin.py",
                "created_at": now,
            }
        )
        print(f"Administrator '{clean_email}' created successfully (id={admin_id}).")
    finally:
        await MongoDBManager.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Create initial NutriVision AI administrator account.")
    parser.add_argument("--email", required=True, help="Administrator email address")
    parser.add_argument("--name", required=True, help="Administrator full name")
    parser.add_argument("--password", help="Administrator password (min 10 chars; prompted if omitted)")
    parser.add_argument("--secret", help="ADMIN_BOOTSTRAP_SECRET value (prompted if omitted)")
    args = parser.parse_args()

    password = args.password or getpass.getpass("Admin password (min 10 chars): ")
    secret = args.secret or os.environ.get("ADMIN_BOOTSTRAP_SECRET") or getpass.getpass("Bootstrap secret: ")
    asyncio.run(create_first_admin(args.email, args.name, password, secret))


if __name__ == "__main__":
    main()
