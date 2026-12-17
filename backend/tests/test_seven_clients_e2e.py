"""Multi-client concurrency, strict isolation, AI history, volume/PR, export/delete & admin audit E2E suite (7 Clients)."""

import asyncio
import os
import sys
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.auth.rate_limit import auth_rate_limiter
from app.core.config import Settings, get_settings
from app.database.mongodb import MongoDBManager
from app.database.schema_init import ensure_collections_and_indexes
from app.main import _validate_production_secrets, app

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))


@pytest_asyncio.fixture
async def seven_client_env(monkeypatch):
    test_db_name = f"nutrivision_7clients_{os.getpid()}"
    monkeypatch.setenv("MONGODB_DB_NAME", test_db_name)
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("ADMIN_BOOTSTRAP_SECRET", "seven-clients-admin-secret-777")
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


@pytest.mark.asyncio
async def test_seven_independent_clients_lifecycle_concurrency_and_isolation(seven_client_env):
    from create_admin import create_first_admin
    from seed_nutrition_data import seed_all

    uri, db = seven_client_env
    db_name = db.name
    await MongoDBManager.close()
    await seed_all()
    db = await MongoDBManager.connect(uri, db_name)
    await create_first_admin("cloudadmin@nutrivision.app", "Cloud Admin", "AdminPass999!", "seven-clients-admin-secret-777")
    db = await MongoDBManager.connect(uri, db_name)

    # Guardrail test: production startup refuses insecure default secrets
    bad_prod = Settings(
        APP_ENV="production",
        JWT_SECRET_KEY="dev-only-insecure-change-in-production-secret-key-64chars-min",
    )
    with pytest.raises(RuntimeError):
        _validate_production_secrets(bad_prod)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as client:
        # Readiness & health checks
        ready = await client.get("/api/v1/health/ready")
        assert ready.status_code == 200
        assert ready.json()["status"] == "ready"
        assert "x-process-time-ms" in ready.headers

        # 1. Concurrently register 7 independent client accounts
        async def register_client(idx: int) -> dict:
            res = await client.post(
                "/api/v1/auth/register",
                headers={"X-Client-Type": "mobile"},
                json={
                    "full_name": f"Client {idx}",
                    "email": f"client{idx}@nutrivision.app",
                    "password": f"ClientPass{idx}9!",
                    "accepted_terms": True,
                },
            )
            assert res.status_code == 201, f"Client {idx} register failed: {res.text}"
            return res.json()

        sessions = await asyncio.gather(*[register_client(i) for i in range(1, 8)])
        tokens = [s["access_token"] for s in sessions]
        refreshes = [s["refresh_token"] for s in sessions]
        user_ids = [s["user"]["id"] for s in sessions]

        # Clear IP registration/login rate-limiter window before burst concurrency simulation
        auth_rate_limiter.clear_all()

        # 2. All 7 clients log in independently and configure unique profiles, meals, workouts, water & AI chats
        meal_ids: list[str] = []
        workout_ids: list[str] = []

        async def client_workflow(idx: int) -> tuple[str, str]:
            i0 = idx - 1
            login_res = await client.post(
                "/api/v1/auth/login",
                headers={"X-Client-Type": "mobile"},
                json={"email": f"client{idx}@nutrivision.app", "password": f"ClientPass{idx}9!"},
            )
            assert login_res.status_code == 200
            tok = login_res.json()["access_token"]
            hdr = {"Authorization": f"Bearer {tok}"}

            diets = ["vegetarian", "non_vegetarian", "vegan", "eggetarian", "pescatarian", "vegetarian", "non_vegetarian"]
            onb = await client.put(
                "/api/v1/users/onboarding",
                headers=hdr,
                json={
                    "age": 22 + idx,
                    "gender": "male" if idx % 2 else "female",
                    "height_cm": 162 + idx * 2,
                    "weight_kg": 58 + idx * 3,
                    "target_weight_kg": 62 + idx * 2,
                    "activity_level": "moderate",
                    "goal_type": "gain_muscle" if idx % 2 else "maintain",
                    "dietary_pattern": diets[i0],
                    "cuisine_preferences": ["Indian", "International"],
                    "allergen_ids": [],
                },
            )
            assert onb.status_code == 200

            meal = await client.post(
                "/api/v1/meals",
                headers=hdr,
                json={
                    "meal_type": "lunch",
                    "meal_name": f"Client{idx} High Protein Thali",
                    "items": [
                        {
                            "food_name": f"Client{idx} Custom Dal & Paneer",
                            "calories": 400 + idx * 35,
                            "protein": 20 + idx * 2,
                            "carbohydrates": 48,
                            "fats": 14,
                            "fiber": 8,
                            "quantity_grams": 300,
                        }
                    ],
                },
            )
            assert meal.status_code == 201
            mid = meal.json()["meal"]["id"]

            wo = await client.post(
                "/api/v1/workouts",
                headers=hdr,
                json={
                    "workout_name": f"Client{idx} Push",
                    "exercise_name": "Bench Press",
                    "sets": 4,
                    "repetitions": 8,
                    "weight": 40.0 + idx * 5.0,
                    "duration": 35.0,
                },
            )
            assert wo.status_code == 201
            wid = wo.json()["workout"]["id"]

            water = await client.post("/api/v1/water", headers=hdr, json={"amount_ml": 500 + idx * 50})
            assert water.status_code == 201

            chat = await client.post(
                "/api/v1/assistant/chat",
                headers=hdr,
                json={"question": "How much protein did I consume today?"},
            )
            assert chat.status_code == 200
            assert chat.json().get("conversation_id")

            # Verify dashboard reflects exact isolated client intake
            dash = await client.get("/api/v1/nutrition/daily", headers=hdr)
            assert dash.status_code == 200
            assert dash.json()["calories_consumed"] == float(400 + idx * 35)
            assert dash.json()["water_ml"] == 500 + idx * 50

            # Verify workout volume & PRs
            wo_list = await client.get("/api/v1/workouts", headers=hdr)
            assert wo_list.status_code == 200
            stats = wo_list.json()["stats"]
            expected_weight = 40.0 + idx * 5.0
            assert stats["total_volume_kg"] == round(4 * 8 * expected_weight, 1)
            assert stats["personal_records"][0]["max_weight_kg"] == expected_weight
            return mid, wid

        created = await asyncio.gather(*[client_workflow(i) for i in range(1, 8)])
        meal_ids = [c[0] for c in created]
        workout_ids = [c[1] for c in created]

        # 3. Verify strict cross-client isolation across all 7 accounts
        h1 = {"Authorization": f"Bearer {tokens[0]}"}
        assert (await client.get(f"/api/v1/meals/{meal_ids[1]}", headers=h1)).status_code == 403
        assert (await client.put(f"/api/v1/workouts/{workout_ids[2]}", headers=h1, json={"sets": 1})).status_code == 403
        assert (await client.delete(f"/api/v1/meals/{meal_ids[6]}", headers=h1)).status_code == 403
        hist1 = await client.get("/api/v1/assistant/history", headers=h1)
        assert hist1.status_code == 200 and len(hist1.json()["items"]) == 1

        # 4. Self-service data export (omits secrets/hashes)
        exp1 = await client.get("/api/v1/users/export", headers=h1)
        assert exp1.status_code == 200
        exp_data = exp1.json()
        assert "password_hash" not in str(exp_data)
        assert len(exp_data["meals"]) == 1 and len(exp_data["workouts"]) == 1 and len(exp_data["ai_conversations"]) == 1

        # 5. Simulate backend DB pool reconnect (app restart persistence check)
        await MongoDBManager.close()
        await MongoDBManager.connect(uri, db.name)

        h7 = {"Authorization": f"Bearer {tokens[6]}"}
        dash7 = await client.get("/api/v1/nutrition/daily", headers=h7)
        assert dash7.status_code == 200
        assert dash7.json()["calories_consumed"] == float(400 + 7 * 35)

        # 6. Admin verification: lists all 7 clients, error monitor, authorized CSV/JSON report export & audit logs
        async with AsyncClient(transport=transport, base_url="http://localhost:8000") as adm:
            adm_login = await adm.post(
                "/api/v1/admin/auth/login",
                json={"email": "cloudadmin@nutrivision.app", "password": "AdminPass999!"},
            )
            assert adm_login.status_code == 200
            csrf_adm = adm_login.json()["csrf_token"]

            users_list = await adm.get("/api/v1/admin/users?page_size=20")
            assert users_list.status_code == 200
            assert users_list.json()["total"] >= 8  # 7 clients + 1 admin

            errs = await adm.get("/api/v1/admin/errors")
            assert errs.status_code == 200 and "api_errors" in errs.json()

            rep_json = await adm.get(f"/api/v1/admin/reports/clients/{user_ids[0]}?format=json")
            assert rep_json.status_code == 200
            assert rep_json.json()["metrics"]["logged_workouts_total"] == 1

            rep_csv = await adm.get(f"/api/v1/admin/reports/clients/{user_ids[0]}?format=csv")
            assert rep_csv.status_code == 200 and "date_str,calories" in rep_csv.text

            audits = await adm.get("/api/v1/admin/audit-logs?action=export_client_report")
            assert audits.status_code == 200 and len(audits.json()["items"]) >= 2

        # 7. Self-service account deletion revokes sessions cleanly
        del7 = await client.request(
            "DELETE",
            "/api/v1/users/account",
            headers=h7,
            json={"password": "ClientPass79!"},
        )
        assert del7.status_code == 200
        ref7 = await client.post(
            "/api/v1/auth/refresh",
            headers={"X-Client-Type": "mobile"},
            json={"refresh_token": refreshes[6]},
        )
        assert ref7.status_code == 401
