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


@pytest.mark.asyncio
async def test_weak_password_blocklist_and_non_enumerating_recovery(security_env):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        weak_reg = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "full_name": "Weak Pass User",
                "email": "weakpass@example.com",
                "password": "password123",
                "accepted_terms": True,
            },
        )
        assert weak_reg.status_code == 422

        # Unknown account MUST receive identical generic 200 message without leaking existence
        unknown_fp = await client.post(
            "/api/v1/auth/forgot-password",
            json={"email": "definitely-not-registered-999@example.com"},
        )
        assert unknown_fp.status_code == 200
        body = unknown_fp.json()
        assert body["dev_reset_code"] is None
        assert "if an active user account matches" in body["message"].lower()


@pytest.mark.asyncio
async def test_require_email_verification_and_expired_code_rejection(security_env, monkeypatch):
    from datetime import timedelta
    from app.models.common import utc_now

    _, db = security_env
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "true")
    get_settings.cache_clear()

    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
            reg = await client.post(
                "/api/v1/auth/register",
                headers={"X-Client-Type": "mobile"},
                json={
                    "full_name": "Verify Flow",
                    "email": "verifyflow@example.com",
                    "password": "StrongPass99!",
                    "accepted_terms": True,
                },
            )
            assert reg.status_code == 201, reg.text
            access_token = reg.json()["access_token"]
            user_id = ObjectId(reg.json()["user"]["id"])

            # Unverified user blocked when REQUIRE_EMAIL_VERIFICATION=true
            blocked_login = await client.post(
                "/api/v1/auth/login",
                headers={"X-Client-Type": "mobile"},
                json={"email": "verifyflow@example.com", "password": "StrongPass99!"},
            )
            assert blocked_login.status_code == 403

            send_ver = await client.post(
                "/api/v1/auth/send-verification",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            assert send_ver.status_code == 200
            ver_code = send_ver.json()["dev_verification_code"]
            assert ver_code and len(ver_code) == 6

            # Expired code must fail with HTTP 400
            await db[Collections.USERS].update_one(
                {"_id": user_id},
                {"$set": {"email_verify_expires_at": utc_now() - timedelta(minutes=2)}},
            )
            expired_res = await client.post(
                "/api/v1/auth/verify-email",
                headers={"Authorization": f"Bearer {access_token}"},
                json={"code": ver_code},
            )
            assert expired_res.status_code == 400

            # Request fresh code and verify cleanly
            auth_rate_limiter.clear_all()
            send_ver_2 = await client.post(
                "/api/v1/auth/send-verification",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            ver_code_2 = send_ver_2.json()["dev_verification_code"]
            ok_ver = await client.post(
                "/api/v1/auth/verify-email",
                headers={"Authorization": f"Bearer {access_token}"},
                json={"code": ver_code_2},
            )
            assert ok_ver.status_code == 200
            assert ok_ver.json()["user"]["is_verified"] is True

            ok_login = await client.post(
                "/api/v1/auth/login",
                headers={"X-Client-Type": "mobile"},
                json={"email": "verifyflow@example.com", "password": "StrongPass99!"},
            )
            assert ok_login.status_code == 200
    finally:
        monkeypatch.delenv("REQUIRE_EMAIL_VERIFICATION", raising=False)
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_logout_all_and_reset_password_cryptographic_revocation(security_env):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        reg = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "full_name": "Multi Device",
                "email": "multidev@example.com",
                "password": "InitPass88!",
                "accepted_terms": True,
            },
        )
        assert reg.status_code == 201
        tok_dev1 = reg.json()["access_token"]

        login2 = await client.post(
            "/api/v1/auth/login",
            headers={"X-Client-Type": "mobile"},
            json={"email": "multidev@example.com", "password": "InitPass88!"},
        )
        assert login2.status_code == 200
        tok_dev2 = login2.json()["access_token"]
        ref_dev2 = login2.json()["refresh_token"]

        assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_dev1}"})).status_code == 200
        assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_dev2}"})).status_code == 200

        # Global logout immediately invalidates active access tokens across all devices (token_version bump)
        logout_all = await client.post(
            "/api/v1/auth/logout-all",
            headers={"Authorization": f"Bearer {tok_dev1}"},
        )
        assert logout_all.status_code == 200

        assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_dev1}"})).status_code == 401
        assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_dev2}"})).status_code == 401
        assert (
            await client.post(
                "/api/v1/auth/refresh",
                headers={"X-Client-Type": "mobile"},
                json={"refresh_token": ref_dev2},
            )
        ).status_code == 401

        # Password reset also bumps token_version cleanly
        login3 = await client.post(
            "/api/v1/auth/login",
            headers={"X-Client-Type": "mobile"},
            json={"email": "multidev@example.com", "password": "InitPass88!"},
        )
        tok_dev3 = login3.json()["access_token"]

        fp = await client.post("/api/v1/auth/forgot-password", json={"email": "multidev@example.com"})
        reset_code = fp.json()["dev_reset_code"]
        assert reset_code

        rp = await client.post(
            "/api/v1/auth/reset-password",
            json={"email": "multidev@example.com", "code": reset_code, "new_password": "NewStrongPass99!"},
        )
        assert rp.status_code == 200
        assert (await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_dev3}"})).status_code == 401


@pytest.mark.asyncio
async def test_cross_user_isolation_between_users(security_env):
    from datetime import date

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        reg_a = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "full_name": "Client Alpha",
                "email": "alpha@example.com",
                "password": "AlphaPass99!",
                "accepted_terms": True,
            },
        )
        tok_a = reg_a.json()["access_token"]

        reg_b = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "full_name": "Client Beta",
                "email": "beta@example.com",
                "password": "BetaPass99!",
                "accepted_terms": True,
            },
        )
        tok_b = reg_b.json()["access_token"]

        today_str = date.today().isoformat()
        meal_a = await client.post(
            "/api/v1/meals",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={
                "meal_name": "Alpha Private Lunch",
                "meal_type": "lunch",
                "date_str": today_str,
                "items": [
                    {
                        "food_name": "Idli",
                        "quantity_grams": 150,
                        "calories": 234,
                        "protein": 6.3,
                    }
                ],
            },
        )
        assert meal_a.status_code in (200, 201), meal_a.text
        meal_id = meal_a.json().get("id") or meal_a.json().get("meal", {}).get("id")
        assert meal_id

        list_b = await client.get("/api/v1/meals", headers={"Authorization": f"Bearer {tok_b}"})
        assert list_b.status_code == 200
        assert all((m.get("id") != meal_id) for m in list_b.json().get("meals", []))

        get_b = await client.get(f"/api/v1/meals/{meal_id}", headers={"Authorization": f"Bearer {tok_b}"})
        assert get_b.status_code in (403, 404)
