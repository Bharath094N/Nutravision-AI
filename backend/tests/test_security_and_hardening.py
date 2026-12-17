"""Regression tests for security hardening, CSRF enforcement, schema compliance, and safety invariants."""

import os
import sys
from pathlib import Path

import pytest
import pytest_asyncio
from bson import ObjectId
from httpx import ASGITransport, AsyncClient

from app.auth.rate_limit import auth_rate_limiter
from app.core.config import Settings, get_settings
from app.core.sanitize import sanitize_sensitive_text
from app.database.collections import Collections
from app.database.mongodb import MongoDBManager
from app.database.schema_init import ensure_collections_and_indexes
from app.main import app
from app.services.meal_planner_service import generate_seven_day_meal_plan

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))


@pytest_asyncio.fixture
async def security_env(monkeypatch):
    test_db_name = f"nutrivision_sec_hardening_{os.getpid()}"
    monkeypatch.setenv("MONGODB_DB_NAME", test_db_name)
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("ADMIN_BOOTSTRAP_SECRET", "sec-hardening-secret-321")
    get_settings.cache_clear()

    uri = os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017")
    db = await MongoDBManager.connect(uri, test_db_name)
    auth_rate_limiter.clear_all()
    await db.client.drop_database(test_db_name)
    await ensure_collections_and_indexes(db)
    yield uri, db

    active = MongoDBManager.get_db() if MongoDBManager.db is not None else await MongoDBManager.connect(uri, test_db_name)
    await active.client.drop_database(test_db_name)
    await MongoDBManager.close()
    get_settings.cache_clear()


def test_sanitize_sensitive_text_redacts_secrets_and_urls():
    raw = (
        "Failed calling https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSyDummyKey12345 "
        "with header Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig openai sk-abc1234567890xyz "
        "db mongodb+srv://adminUser:SuperSecret99@cluster0.mongodb.net/nutrivision_db"
    )
    cleaned = sanitize_sensitive_text(raw, max_len=None)
    assert "AIzaSyDummyKey12345" not in cleaned
    assert "eyJhbGciOiJIUzI1NiJ9.payload.sig" not in cleaned
    assert "sk-abc1234567890xyz" not in cleaned
    assert "SuperSecret99" not in cleaned
    assert "REDACTED" in cleaned


def test_production_settings_strip_localhost_cors():
    prod = Settings(
        APP_ENV="production",
        ALLOWED_ORIGINS="http://localhost:3000,http://127.0.0.1:3001,https://app.nutrivision.ai,https://admin.nutrivision.ai",
        JWT_SECRET_KEY="x" * 64,
    )
    origins = prod.cors_origins_list
    assert "http://localhost:3000" not in origins
    assert "http://127.0.0.1:3001" not in origins
    assert origins == ["https://app.nutrivision.ai", "https://admin.nutrivision.ai"]


@pytest.mark.asyncio
async def test_admin_csrf_refresh_rotation_and_revocation(security_env):
    from create_admin import create_first_admin

    uri, db = security_env
    s = get_settings()
    await create_first_admin("secadmin@nutrivision.app", "Sec Admin", "AdminPass999!", "sec-hardening-secret-321")
    db = await MongoDBManager.connect(uri, db.name)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        login = await client.post(
            "/api/v1/admin/auth/login",
            json={"email": "secadmin@nutrivision.app", "password": "AdminPass999!"},
        )
        assert login.status_code == 200, login.text
        csrf_token = login.json()["csrf_token"]
        access_cookie = login.cookies.get(s.ADMIN_ACCESS_COOKIE)
        refresh_cookie = login.cookies.get(s.ADMIN_REFRESH_COOKIE)
        assert access_cookie and refresh_cookie and csrf_token

        # Cookie auth without X-CSRF-Token must fail with 403
        no_csrf = await client.post(
            "/api/v1/admin/foods",
            cookies={s.ADMIN_ACCESS_COOKIE: access_cookie, s.ADMIN_CSRF_COOKIE: csrf_token},
            json={"name": "Blocked CSRF Food", "category_name": "Grains"},
        )
        assert no_csrf.status_code == 403

        # Sending spoofed Bearer header alongside valid session cookie must fail (Bearer takes priority)
        spoof_bearer = await client.post(
            "/api/v1/admin/foods",
            headers={"Authorization": "Bearer invalid-token"},
            cookies={s.ADMIN_ACCESS_COOKIE: access_cookie, s.ADMIN_CSRF_COOKIE: csrf_token},
            json={"name": "Spoofed Header Food", "category_name": "Grains"},
        )
        assert spoof_bearer.status_code == 401

        # Admin refresh without CSRF header must fail with 403
        refresh_no_csrf = await client.post(
            "/api/v1/admin/auth/refresh",
            cookies={s.ADMIN_REFRESH_COOKIE: refresh_cookie, s.ADMIN_CSRF_COOKIE: csrf_token},
        )
        assert refresh_no_csrf.status_code == 403

        # Valid admin refresh rotates token in DB; old refresh token becomes invalid
        refreshed = await client.post(
            "/api/v1/admin/auth/refresh",
            headers={"X-CSRF-Token": csrf_token},
            cookies={s.ADMIN_REFRESH_COOKIE: refresh_cookie, s.ADMIN_CSRF_COOKIE: csrf_token},
        )
        assert refreshed.status_code == 200, refreshed.text
        new_refresh = refreshed.cookies.get(s.ADMIN_REFRESH_COOKIE)
        assert new_refresh and new_refresh != refresh_cookie

        replay = await client.post(
            "/api/v1/admin/auth/refresh",
            headers={"X-CSRF-Token": csrf_token},
            cookies={s.ADMIN_REFRESH_COOKIE: refresh_cookie, s.ADMIN_CSRF_COOKIE: csrf_token},
        )
        assert replay.status_code == 401

        # Admin logout revokes DB refresh token sessions
        logout = await client.post(
            "/api/v1/admin/auth/logout",
            headers={"X-CSRF-Token": csrf_token},
            cookies={s.ADMIN_ACCESS_COOKIE: access_cookie, s.ADMIN_CSRF_COOKIE: csrf_token},
        )
        assert logout.status_code == 200

        after_logout = await client.post(
            "/api/v1/admin/auth/refresh",
            headers={"X-CSRF-Token": csrf_token},
            cookies={s.ADMIN_REFRESH_COOKIE: new_refresh, s.ADMIN_CSRF_COOKIE: csrf_token},
        )
        assert after_logout.status_code == 401


@pytest.mark.asyncio
async def test_public_registration_toggle_and_food_nutrient_unit_upsert(security_env):
    from create_admin import create_first_admin

    uri, db = security_env
    await create_first_admin("cfgadmin@nutrivision.app", "Cfg Admin", "AdminPass999!", "sec-hardening-secret-321")
    db = await MongoDBManager.connect(uri, db.name)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        adm = await client.post(
            "/api/v1/admin/auth/login",
            json={"email": "cfgadmin@nutrivision.app", "password": "AdminPass999!"},
        )
        assert adm.status_code == 200
        csrf = adm.json()["csrf_token"]
        cookies = dict(adm.cookies)

        # 1. Disabling public registration in admin settings blocks /auth/register end-to-end
        disable_reg = await client.put(
            "/api/v1/admin/settings",
            headers={"X-CSRF-Token": csrf},
            cookies=cookies,
            json={"allow_public_registration": False},
        )
        assert disable_reg.status_code == 200, disable_reg.text
        blocked_reg = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "email": "closed@example.com",
                "password": "Password123!",
                "full_name": "Closed Reg",
                "accepted_terms": True,
            },
        )
        assert blocked_reg.status_code == 403

        enable_reg = await client.put(
            "/api/v1/admin/settings",
            headers={"X-CSRF-Token": csrf},
            cookies=cookies,
            json={"allow_public_registration": True},
        )
        assert enable_reg.status_code == 200, enable_reg.text
        allowed_reg = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "email": "open@example.com",
                "password": "Password123!",
                "full_name": "Open Reg",
                "accepted_terms": True,
            },
        )
        assert allowed_reg.status_code == 201

        # 2. Admin upsert food + food nutrients populates unit and passes schema validation

        food_res = await client.post(
            "/api/v1/admin/foods",
            headers={"X-CSRF-Token": csrf},
            cookies=cookies,
            json={
                "name": "Finger Millet Ragi",
                "category_name": "Grains",
                "diet_classification": "vegan",
                "macronutrients_per_100g": {"calories": 328.0, "protein": 7.3},
            },
        )
        assert food_res.status_code == 201, food_res.text
        food_id = food_res.json()["food"]["id"]

        upd = await client.put(
            f"/api/v1/admin/nutrients/food/{food_id}",
            headers={"X-CSRF-Token": csrf},
            cookies=cookies,
            json={"values": {"calories": 336.0, "protein": 7.5}, "is_verified": True},
        )
        assert upd.status_code == 200, upd.text
        fn_doc = await db[Collections.FOOD_NUTRIENTS].find_one(
            {"food_id": ObjectId(food_id), "nutrient_code": "calories"}
        )
        assert fn_doc is not None
        assert fn_doc.get("unit") == "kcal"
        assert fn_doc.get("amount_per_100g") == 336.0


@pytest.mark.asyncio
async def test_meal_planner_allergen_safety_and_workout_completion_idempotency(security_env):
    from seed_nutrition_data import seed_all

    uri, db = security_env
    db_name = db.name
    await MongoDBManager.close()
    await seed_all()
    db = await MongoDBManager.connect(uri, db_name)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        reg = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "email": "safeuser@example.com",
                "password": "Password123!",
                "full_name": "Safe User",
                "accepted_terms": True,
            },
        )
        assert reg.status_code == 201
        token = reg.json()["access_token"]
        uid = ObjectId(reg.json()["user"]["id"])

        # Exclude every allergen/tag present across all published recipes to prove planner NEVER falls back unsafely
        allergen_id = ObjectId()
        await db[Collections.ALLERGENS].insert_one(
            {
                "_id": allergen_id,
                "code": "strict_test_tag",
                "name": "Strict Test Allergen",
                "description": "Regression exclusion test",
                "severity_note": "Strict",
            }
        )
        await db[Collections.RECIPES].update_many({}, {"$addToSet": {"tags": "strict_test_tag"}})
        await db[Collections.USER_PREFERENCES].update_one(
            {"user_id": uid},
            {"$set": {"allergen_ids": [allergen_id]}},
            upsert=True,
        )

        plan_doc = await generate_seven_day_meal_plan(db, uid)
        assert plan_doc["days"] == []
        assert "safety_notice" in plan_doc

        # Duplicate workout session completion must be strictly idempotent
        start = await client.post(
            "/api/v1/fitness/sessions/start",
            headers={"Authorization": f"Bearer {token}"},
            json={"day_of_week": "monday"},
        )
        assert start.status_code == 201, start.text
        sid = start.json()["session"]["id"]

        comp1 = await client.post(
            f"/api/v1/fitness/sessions/{sid}/complete",
            headers={"Authorization": f"Bearer {token}"},
            json={"duration_min": 25.0, "status": "completed", "notes": "First finish"},
        )
        assert comp1.status_code == 200, comp1.text

        comp2 = await client.post(
            f"/api/v1/fitness/sessions/{sid}/complete",
            headers={"Authorization": f"Bearer {token}"},
            json={"duration_min": 25.0, "status": "completed", "notes": "Duplicate tap"},
        )
        assert comp2.status_code == 200, comp2.text
        assert "already" in comp2.json()["message"].lower()

        comp_count = await db[Collections.WORKOUT_COMPLETIONS].count_documents({"session_id": ObjectId(sid)})
        assert comp_count == 1
        analytics = await db[Collections.WORKOUT_ANALYTICS].find_one({"user_id": uid})
        assert analytics is not None
        assert analytics["completed_sessions"] == 1


@pytest.mark.asyncio
async def test_mongodb_persistent_storage_and_auto_seed(security_env, monkeypatch):
    from app.database.seed_nutrition import seed_nutrition_into_db
    from app.integrations.storage import StorageService

    _, db = security_env
    monkeypatch.setenv("IMAGE_STORAGE_PROVIDER", "mongodb")
    get_settings.cache_clear()

    svc = StorageService()
    stored = await svc.upload_private_image(
        "user-abc",
        b"\xff\xd8\xff\xe0MOCK_JPEG_BYTES",
        {"ext": "jpg", "mime_type": "image/jpeg"},
    )
    assert stored["storage_provider"] == "mongodb"
    raw = await svc.read_private_image(stored)
    assert raw == b"\xff\xd8\xff\xe0MOCK_JPEG_BYTES"
    await svc.delete_private_image(stored)

    counts = await seed_nutrition_into_db(db)
    assert counts["foods"] >= 10
    assert counts["exercises"] >= 14
    assert await db[Collections.NUTRIENTS].count_documents({}) >= 35
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_client_registration_login_and_restart_persistence(security_env):
    uri, db = security_env
    db_name = db.name

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        reg = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "full_name": "Bharath",
                "email": "mbharathchandrar@gmail.com",
                "phone": "8837714788",
                "password": "bharath@321",
                "accepted_terms": True,
            },
        )
        assert reg.status_code == 201, reg.text
        reg_json = reg.json()
        assert reg_json["access_token"] and reg_json["refresh_token"]
        assert reg_json["user"]["email"] == "mbharathchandrar@gmail.com"
        assert reg_json["user"]["role"] == "user"
        assert "password_hash" not in reg.text

        # Duplicate registration rejected cleanly
        dup = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "full_name": "Bharath",
                "email": "mbharathchandrar@gmail.com",
                "password": "bharath@321",
                "accepted_terms": True,
            },
        )
        assert dup.status_code == 409

        # Simulate backend container sleep/restart & DB reconnection
        await MongoDBManager.close()
        await MongoDBManager.connect(uri, db_name)

        login = await client.post(
            "/api/v1/auth/login",
            headers={"X-Client-Type": "mobile"},
            json={"email": "mbharathchandrar@gmail.com", "password": "bharath@321"},
        )
        assert login.status_code == 200, login.text
        login_json = login.json()
        assert "password_hash" not in login.text
        access_token = login_json["access_token"]
        refresh_token = login_json["refresh_token"]

        me = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_token}"})
        assert me.status_code == 200
        assert me.json()["user"]["full_name"] == "Bharath"

        ref = await client.post(
            "/api/v1/auth/refresh",
            headers={"X-Client-Type": "mobile"},
            json={"refresh_token": refresh_token},
        )
        assert ref.status_code == 200, ref.text
        assert ref.json()["access_token"] and ref.json()["refresh_token"] != refresh_token
