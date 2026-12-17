"""Comprehensive tests for mobile Bearer auth, refresh rotation/revocation, verification, and password reset."""

import os
import sys
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from pymongo.errors import ConnectionFailure

from app.auth.rate_limit import auth_rate_limiter
from app.auth.security import hash_token
from app.core.config import get_settings
from app.database.collections import Collections
from app.database.mongodb import MongoDBManager
from app.database.schema_init import ensure_collections_and_indexes
from app.main import app

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))


@pytest_asyncio.fixture
async def mobile_auth_env(monkeypatch):
    test_db_name = f"nutrivision_mobile_auth_{os.getpid()}"
    monkeypatch.setenv("MONGODB_DB_NAME", test_db_name)
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("ADMIN_BOOTSTRAP_SECRET", "mobile-auth-secret-999")
    get_settings.cache_clear()

    uri = os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017")
    db = await MongoDBManager.connect(uri, test_db_name)
    auth_rate_limiter.clear_all()
    await db.client.drop_database(test_db_name)
    await ensure_collections_and_indexes(db)
    yield db

    active = MongoDBManager.get_db() if MongoDBManager.db is not None else await MongoDBManager.connect(uri, test_db_name)
    await active.client.drop_database(test_db_name)
    await MongoDBManager.close()
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_mobile_bearer_auth_refresh_and_password_reset(mobile_auth_env):
    from create_admin import create_first_admin

    await create_first_admin("mobadmin@nutrivision.app", "Mob Admin", "AdminPass12345!", "mobile-auth-secret-999")
    db = await MongoDBManager.connect(os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017"), mobile_auth_env.name)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        # Validation checks: weak password, unaccepted terms, invalid email
        weak_reg = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={"email": "weak@example.com", "password": "onlyletters", "full_name": "Weak User"},
        )
        assert weak_reg.status_code == 422

        no_terms = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "email": "terms@example.com",
                "password": "Password123!",
                "full_name": "Terms User",
                "accepted_terms": False,
            },
        )
        assert no_terms.status_code == 422

        # 1. Web registration keeps HTTP-only cookies and omits raw tokens in JSON
        web_reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "webuser@example.com", "password": "Password123!", "full_name": "Web User"},
        )
        assert web_reg.status_code == 201
        assert web_reg.json()["access_token"] is None

        # 2. Mobile registration returns Bearer access & refresh tokens and stores hashed session
        mob_reg = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "email": "MobileUser@example.com",
                "password": "Password123!",
                "full_name": "Mobile User",
                "phone": "+91 9876543210",
                "accepted_terms": True,
            },
        )
        assert mob_reg.status_code == 201
        data = mob_reg.json()
        assert data["access_token"]
        assert data["refresh_token"]
        assert data["token_type"] == "bearer"
        assert data["user"]["email"] == "mobileuser@example.com"
        assert data["user"]["role"] == "user"
        assert data["user"]["phone"] == "+919876543210"

        # Duplicate email rejected cleanly
        dup_reg = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={"email": "mobileuser@example.com", "password": "Password123!", "full_name": "Dup User"},
        )
        assert dup_reg.status_code == 409

        # Verify MongoDB contains hashed password & hashed refresh token (no plaintext secrets)
        user_doc = await db[Collections.USERS].find_one({"email": "mobileuser@example.com"})
        assert user_doc is not None
        assert user_doc["password_hash"] != "Password123!"
        assert user_doc["password_hash"].startswith("$argon2id$")

        rt_doc = await db[Collections.REFRESH_TOKENS].find_one({"token_hash": hash_token(data["refresh_token"])})
        assert rt_doc is not None
        assert rt_doc["revoked_at"] is None

    # 3. Pure cookie-free mobile Bearer client tests /me, verification, rotation, and revocation
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as bearer_client:
        me_res = await bearer_client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {data['access_token']}"},
        )
        assert me_res.status_code == 200
        assert me_res.json()["user"]["email"] == "mobileuser@example.com"
        assert me_res.json()["user"]["is_verified"] is False

        # Send & verify email verification code cleanly
        send_ver = await bearer_client.post(
            "/api/v1/auth/send-verification",
            headers={"Authorization": f"Bearer {data['access_token']}"},
        )
        assert send_ver.status_code == 200
        assert send_ver.json()["email_delivery_configured"] is False
        ver_code = send_ver.json()["dev_verification_code"]
        assert ver_code and len(ver_code) == 6

        ver_res = await bearer_client.post(
            "/api/v1/auth/verify-email",
            headers={"Authorization": f"Bearer {data['access_token']}"},
            json={"code": ver_code},
        )
        assert ver_res.status_code == 200
        assert ver_res.json()["user"]["is_verified"] is True

        # Mobile user blocked from admin routes
        adm_probe = await bearer_client.get(
            "/api/v1/admin/dashboard",
            headers={"Authorization": f"Bearer {data['access_token']}"},
        )
        assert adm_probe.status_code in (401, 403)

        # Admin rejected from mobile user login
        adm_login = await bearer_client.post(
            "/api/v1/auth/login",
            headers={"X-Client-Type": "mobile"},
            json={"email": "mobadmin@nutrivision.app", "password": "AdminPass12345!"},
        )
        assert adm_login.status_code == 403

        # Refresh rotates token and revokes old refresh token
        ref_res = await bearer_client.post(
            "/api/v1/auth/refresh",
            headers={"X-Client-Type": "mobile"},
            json={"refresh_token": data["refresh_token"]},
        )
        assert ref_res.status_code == 200
        rotated_access = ref_res.json()["access_token"]
        rotated_refresh = ref_res.json()["refresh_token"]
        assert rotated_access and rotated_refresh and rotated_refresh != data["refresh_token"]

        # Logout revokes the rotated refresh token so subsequent refresh is rejected
        logout_res = await bearer_client.post(
            "/api/v1/auth/logout",
            headers={"X-Client-Type": "mobile"},
            json={"refresh_token": rotated_refresh},
        )
        assert logout_res.status_code == 200

        post_logout_ref = await bearer_client.post(
            "/api/v1/auth/refresh",
            headers={"X-Client-Type": "mobile"},
            json={"refresh_token": rotated_refresh},
        )
        assert post_logout_ref.status_code == 401

        # Fresh login succeeds cleanly
        login_res = await bearer_client.post(
            "/api/v1/auth/login",
            headers={"X-Client-Type": "mobile"},
            json={"email": "mobileuser@example.com", "password": "Password123!"},
        )
        assert login_res.status_code == 200
        fresh_refresh = login_res.json()["refresh_token"]

        # 4. Forgot password -> reset password -> old password fails & prior refresh tokens revoked
        forgot_res = await bearer_client.post(
            "/api/v1/auth/forgot-password",
            json={"email": "mobileuser@example.com"},
        )
        assert forgot_res.status_code == 200
        reset_code = forgot_res.json()["dev_reset_code"]
        assert reset_code and len(reset_code) == 6

        bad_reset = await bearer_client.post(
            "/api/v1/auth/reset-password",
            json={"email": "mobileuser@example.com", "code": "000000", "new_password": "NewStrongPassword9!"},
        )
        assert bad_reset.status_code == 400

        ok_reset = await bearer_client.post(
            "/api/v1/auth/reset-password",
            json={"email": "mobileuser@example.com", "code": reset_code, "new_password": "NewStrongPassword9!"},
        )
        assert ok_reset.status_code == 200

        # Old refresh token revoked by password reset
        revoked_after_reset = await bearer_client.post(
            "/api/v1/auth/refresh",
            headers={"X-Client-Type": "mobile"},
            json={"refresh_token": fresh_refresh},
        )
        assert revoked_after_reset.status_code == 401

        # Old password rejected, new password succeeds
        old_login = await bearer_client.post(
            "/api/v1/auth/login",
            headers={"X-Client-Type": "mobile"},
            json={"email": "mobileuser@example.com", "password": "Password123!"},
        )
        assert old_login.status_code == 401

        new_login = await bearer_client.post(
            "/api/v1/auth/login",
            headers={"X-Client-Type": "mobile"},
            json={"email": "mobileuser@example.com", "password": "NewStrongPassword9!"},
        )
        assert new_login.status_code == 200

        # Suspended account rejected
        await db[Collections.USERS].update_one(
            {"email": "mobileuser@example.com"},
            {"$set": {"status": "suspended"}},
        )
        susp_login = await bearer_client.post(
            "/api/v1/auth/login",
            headers={"X-Client-Type": "mobile"},
            json={"email": "mobileuser@example.com", "password": "NewStrongPassword9!"},
        )
        assert susp_login.status_code == 403


@pytest.mark.asyncio
async def test_auth_returns_503_when_mongodb_unavailable(monkeypatch):
    monkeypatch.setattr(MongoDBManager, "db", None)

    async def _fail_connect(*args, **kwargs):
        raise ConnectionFailure("Simulated MongoDB outage")

    monkeypatch.setattr(MongoDBManager, "connect", _fail_connect)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        res = await client.post(
            "/api/v1/auth/login",
            headers={"X-Client-Type": "mobile"},
            json={"email": "user@example.com", "password": "Password123!"},
        )
        assert res.status_code == 503
        assert "Database service temporarily unavailable" in res.json()["detail"]


@pytest.mark.asyncio
async def test_mobile_meals_workouts_water_health_and_isolation(mobile_auth_env):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        # Health endpoints (root + /api/v1/health)
        h1 = await client.get("/health")
        h2 = await client.get("/api/v1/health")
        assert h1.status_code == 200 and h1.json()["database"] == "connected"
        assert h2.status_code == 200 and h2.json()["status"] == "ok"

        # Register User 1 and User 2 cleanly
        u1 = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "email": "athlete1@nutrivision.app",
                "password": "StrongPassword1!",
                "full_name": "Athlete One",
                "accepted_terms": True,
            },
        )
        u2 = await client.post(
            "/api/v1/auth/register",
            headers={"X-Client-Type": "mobile"},
            json={
                "email": "athlete2@nutrivision.app",
                "password": "StrongPassword2!",
                "full_name": "Athlete Two",
                "accepted_terms": True,
            },
        )
        assert u1.status_code == 201 and u2.status_code == 201
        h_u1 = {"Authorization": f"Bearer {u1.json()['access_token']}"}
        h_u2 = {"Authorization": f"Bearer {u2.json()['access_token']}"}

        # Meals CRUD (POST -> GET -> PUT -> daily nutrition summary -> cross-user isolation -> DELETE)
        meal_create = await client.post(
            "/api/v1/meals",
            headers=h_u1,
            json={
                "meal_type": "lunch",
                "meal_name": "Paneer Rice Bowl",
                "items": [
                    {
                        "food_name": "Homemade Paneer Bowl",
                        "calories": 540,
                        "protein": 28,
                        "carbohydrates": 56,
                        "fats": 21,
                        "fiber": 6,
                        "quantity_grams": 320,
                    }
                ],
            },
        )
        assert meal_create.status_code == 201
        meal_id = meal_create.json()["meal"]["id"]

        meal_get = await client.get(f"/api/v1/meals/{meal_id}", headers=h_u1)
        assert meal_get.status_code == 200
        assert meal_get.json()["meal"]["total_nutrition"]["macronutrients"]["calories"] == 540.0

        meal_put = await client.put(
            f"/api/v1/meals/{meal_id}",
            headers=h_u1,
            json={
                "meal_name": "Paneer Rice Bowl Updated",
                "meal_type": "dinner",
                "items": [
                    {
                        "food_name": "Homemade Paneer Bowl",
                        "calories": 600,
                        "protein": 32,
                        "carbohydrates": 58,
                        "fats": 22,
                        "fiber": 7,
                        "quantity_grams": 350,
                    }
                ],
            },
        )
        assert meal_put.status_code == 200
        assert meal_put.json()["meal"]["meal_name"] == "Paneer Rice Bowl Updated"
        assert meal_put.json()["meal"]["total_nutrition"]["macronutrients"]["calories"] == 600.0

        # Water log + GET /api/v1/water/daily
        w_post = await client.post("/api/v1/water", headers=h_u1, json={"amount_ml": 450})
        assert w_post.status_code == 201
        w_daily = await client.get("/api/v1/water/daily", headers=h_u1)
        assert w_daily.status_code == 200
        assert w_daily.json()["total_ml"] == 450

        # Daily & weekly nutrition include logged meal & water
        daily_nut = await client.get("/api/v1/nutrition/daily", headers=h_u1)
        assert daily_nut.status_code == 200
        assert daily_nut.json()["calories_consumed"] == 600.0
        assert daily_nut.json()["water_ml"] == 450

        # Workouts CRUD (/api/v1/workouts)
        wo_create = await client.post(
            "/api/v1/workouts",
            headers=h_u1,
            json={
                "workout_name": "Upper Body Push",
                "exercise_name": "Barbell Bench Press",
                "sets": 4,
                "repetitions": 8,
                "weight": 60.0,
                "duration": 40.0,
            },
        )
        assert wo_create.status_code == 201
        workout_id = wo_create.json()["workout"]["id"]

        wo_list = await client.get("/api/v1/workouts", headers=h_u1)
        assert wo_list.status_code == 200
        assert any(w["id"] == workout_id for w in wo_list.json()["items"])

        wo_put = await client.put(
            f"/api/v1/workouts/{workout_id}",
            headers=h_u1,
            json={"sets": 5, "weight": 65.0},
        )
        assert wo_put.status_code == 200
        assert wo_put.json()["workout"]["sets"] == 5
        assert wo_put.json()["workout"]["weight"] == 65.0

        # Cross-user data isolation: User 2 MUST be denied on User 1's meals & workouts
        assert (await client.get(f"/api/v1/meals/{meal_id}", headers=h_u2)).status_code == 403
        assert (await client.put(f"/api/v1/meals/{meal_id}", headers=h_u2, json={"meal_name": "Hack"})).status_code == 403
        assert (await client.delete(f"/api/v1/meals/{meal_id}", headers=h_u2)).status_code == 403
        assert (await client.put(f"/api/v1/workouts/{workout_id}", headers=h_u2, json={"sets": 1})).status_code == 403
        assert (await client.delete(f"/api/v1/workouts/{workout_id}", headers=h_u2)).status_code == 403
        assert (await client.get("/api/v1/workouts", headers=h_u2)).json()["items"] == []

        # User 1 clean deletion
        assert (await client.delete(f"/api/v1/workouts/{workout_id}", headers=h_u1)).status_code == 200
        assert (await client.delete(f"/api/v1/meals/{meal_id}", headers=h_u1)).status_code == 200
