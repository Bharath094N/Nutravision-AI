"""End-to-end backend integration suite against a real MongoDB instance."""

import io
import os
import sys
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from PIL import Image

from app.core.config import get_settings
from app.database.collections import ALL_COLLECTIONS, Collections
from app.database.mongodb import MongoDBManager
from app.database.schema_init import ensure_collections_and_indexes
from app.main import app

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))


def _make_test_jpeg() -> bytes:
    img = Image.new("RGB", (64, 64), color=(16, 185, 129))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


@pytest_asyncio.fixture
async def test_env(monkeypatch, tmp_path):
    """Configure isolated test MongoDB database and private storage dir."""
    test_db_name = f"nutrivision_test_{os.getpid()}"
    monkeypatch.setenv("MONGODB_DB_NAME", test_db_name)
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "food_images"))
    monkeypatch.setenv("ADMIN_BOOTSTRAP_SECRET", "super-secret-bootstrap-999")
    monkeypatch.setenv("ENABLE_DEMO_AI_FALLBACK", "true")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("OPENAI_API_KEY", "")
    get_settings.cache_clear()

    uri = os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017")
    db = await MongoDBManager.connect(uri, test_db_name)
    await db.client.drop_database(test_db_name)
    await ensure_collections_and_indexes(db)
    await MongoDBManager.close()

    # Seed nutrients, categories, allergens, foods, recipes using seed script helpers
    from seed_nutrition_data import seed_all

    await seed_all()
    db = await MongoDBManager.connect(uri, test_db_name)

    yield db

    active_db = MongoDBManager.get_db() if MongoDBManager.db is not None else await MongoDBManager.connect(uri, test_db_name)
    await active_db.client.drop_database(test_db_name)
    await MongoDBManager.close()
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_full_user_and_admin_workflows_with_rbac_and_isolation(test_env):
    db = test_env

    # 1. Verify all 27 collections initialized
    existing_colls = set(await db.list_collection_names())
    assert set(ALL_COLLECTIONS).issubset(existing_colls)

    # 2. Protected first-admin bootstrap rejects wrong secret & succeeds with right secret
    from create_admin import create_first_admin

    with pytest.raises(PermissionError):
        await create_first_admin("bad@nutrivision.app", "Bad", "AdminPass123!", "wrong-secret")

    await create_first_admin("admin@nutrivision.app", "Lead Admin", "AdminPass12345!", "super-secret-bootstrap-999")
    await MongoDBManager.connect(os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017"), db.name)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as user_a, AsyncClient(
        transport=transport, base_url="http://localhost:8000"
    ) as user_b, AsyncClient(transport=transport, base_url="http://localhost:8000") as admin_client:
        # 3. User A registers (public registration forces role='user')
        reg_res = await user_a.post(
            "/api/v1/auth/register",
            json={"email": "usera@example.com", "password": "Password123!", "full_name": "User Alpha"},
        )
        assert reg_res.status_code == 201
        user_a_data = reg_res.json()
        assert user_a_data["user"]["role"] == "user"
        csrf_a = user_a_data["csrf_token"]
        assert "nv_user_access" in user_a.cookies

        # 4. CSRF check: cookie-authenticated POST without X-CSRF-Token fails with 403
        csrf_fail = await user_a.post("/api/v1/water", json={"amount_ml": 250})
        assert csrf_fail.status_code == 403

        # 5. Ordinary user cannot access admin endpoints (403 Forbidden) or admin login
        rb_res = await user_a.get("/api/v1/admin/dashboard")
        assert rb_res.status_code == 403
        bad_admin_login = await user_a.post(
            "/api/v1/admin/auth/login",
            json={"email": "usera@example.com", "password": "Password123!"},
        )
        assert bad_admin_login.status_code == 403

        # 6. User A completes onboarding
        onb_res = await user_a.put(
            "/api/v1/users/onboarding",
            headers={"X-CSRF-Token": csrf_a},
            json={
                "age": 29,
                "gender": "male",
                "height_cm": 175,
                "weight_kg": 72,
                "target_weight_kg": 68,
                "activity_level": "moderate",
                "goal_type": "balanced_micronutrients",
                "dietary_pattern": "vegetarian",
                "cuisine_preferences": ["Indian"],
                "allergen_ids": [],
            },
        )
        assert onb_res.status_code == 200
        assert onb_res.json()["targets"]["daily_calories"] > 1500

        # 7. User A uploads and scans a meal image (dal & roti)
        jpeg_bytes = _make_test_jpeg()
        scan_res = await user_a.post(
            "/api/v1/scans/upload-and-analyze",
            headers={"X-CSRF-Token": csrf_a},
            files={"file": ("dal_roti_lunch.jpg", jpeg_bytes, "image/jpeg")},
            data={"meal_type": "lunch", "hint_text": "yellow dal tadka and whole wheat roti"},
        )
        assert scan_res.status_code == 201
        scan_payload = scan_res.json()
        scan_id = scan_payload["scan_id"]
        image_id = scan_payload["image_id"]
        detected = scan_payload["scan"]["detected_items"]
        assert len(detected) >= 2
        assert detected[0]["food_id"] is not None

        # Verify private image serves to owner and rejects User B
        img_ok = await user_a.get(f"/api/v1/scans/images/{image_id}")
        assert img_ok.status_code == 200

        # 8. User A edits portions -> Python nutrition engine recalculates
        first_food_id = detected[0]["food_id"]
        patch_res = await user_a.patch(
            f"/api/v1/scans/{scan_id}",
            headers={"X-CSRF-Token": csrf_a},
            json={
                "meal_name_guess": "Dal & Roti Verified Lunch",
                "items": [
                    {
                        "food_id": first_food_id,
                        "detected_name": detected[0]["detected_name"],
                        "estimated_grams": 250.0,
                        "preparation_method": "curried",
                    }
                ],
            },
        )
        assert patch_res.status_code == 200
        preview_cal = patch_res.json()["total_nutrition_preview"]["macronutrients"]["calories"]
        assert preview_cal > 0

        # 9. Confirm meal -> saves immutable snapshot to meals & updates daily_summaries
        confirm_res = await user_a.post(
            f"/api/v1/scans/{scan_id}/confirm",
            headers={"X-CSRF-Token": csrf_a},
            json={"meal_type": "lunch", "meal_name": "Dal & Roti Verified Lunch"},
        )
        assert confirm_res.status_code == 201
        confirmed_meal = confirm_res.json()["meal"]
        confirmed_meal_id = confirmed_meal["id"]
        confirmed_cal = confirmed_meal["total_nutrition"]["macronutrients"]["calories"]
        assert confirmed_cal == preview_cal

        # 10. Daily dashboard + Weekly analytics + Meal Planner + AI Assistant
        daily_res = await user_a.get("/api/v1/nutrition/daily")
        assert daily_res.status_code == 200
        assert daily_res.json()["calories_consumed"] == confirmed_cal

        weekly_res = await user_a.get("/api/v1/analytics/weekly")
        assert weekly_res.status_code == 200
        assert weekly_res.json()["days_logged"] >= 1
        assert weekly_res.json()["food_diversity_score"] > 0

        plan_res = await user_a.post(
            "/api/v1/meal-plans/generate",
            headers={"X-CSRF-Token": csrf_a},
            json={"cuisine": "Indian"},
        )
        assert plan_res.status_code == 201
        assert len(plan_res.json()["meal_plan"]["days"]) == 7
        assert len(plan_res.json()["meal_plan"]["grocery_list"]) >= 1

        assist_res = await user_a.post(
            "/api/v1/assistant/chat",
            headers={"X-CSRF-Token": csrf_a},
            json={"question": "How much protein did I consume today?"},
        )
        assert assist_res.status_code == 200
        assert "Protein" in assist_res.json()["answer"]

        # 11. User B data isolation check
        reg_b = await user_b.post(
            "/api/v1/auth/register",
            json={"email": "userb@example.com", "password": "Password123!", "full_name": "User Beta"},
        )
        assert reg_b.status_code == 201
        assert (await user_b.get(f"/api/v1/meals/{confirmed_meal_id}")).status_code == 403
        assert (await user_b.get(f"/api/v1/scans/{scan_id}")).status_code == 403
        assert (await user_b.get(f"/api/v1/scans/images/{image_id}")).status_code == 403

        # 12. Admin logs in cleanly and verifies Admin workflows
        adm_login = await admin_client.post(
            "/api/v1/admin/auth/login",
            json={"email": "admin@nutrivision.app", "password": "AdminPass12345!"},
        )
        assert adm_login.status_code == 200
        csrf_adm = adm_login.json()["csrf_token"]

        dash = await admin_client.get("/api/v1/admin/dashboard")
        assert dash.status_code == 200
        assert dash.json()["kpis"]["total_users"] >= 2

        # Admin adds new verified food with macros, vitamins & minerals
        new_food = await admin_client.post(
            "/api/v1/admin/foods",
            headers={"X-CSRF-Token": csrf_adm},
            json={
                "name": "Moringa Drumstick Leaves",
                "category_name": "Vegetables & Greens",
                "cuisine": "South Indian",
                "diet_classification": "vegan",
                "preparation_method": "boiled",
                "default_serving_grams": 100,
                "macronutrients_per_100g": {"calories": 64, "protein": 9.4, "total_carbohydrates": 8.3, "dietary_fiber": 2.0, "total_fats": 1.4},
                "vitamins_per_100g": {"vitamin_a": 378, "vitamin_c": 51.7},
                "minerals_per_100g": {"calcium": 185, "iron": 4.0},
                "source": "IFCT_INDIAN",
                "verification_status": "verified",
                "is_published": True,
            },
        )
        assert new_food.status_code == 201
        moringa_id = new_food.json()["food"]["id"]

        # New food is immediately searchable and calculable by User A
        search_res = await user_a.get("/api/v1/foods?q=Moringa")
        assert search_res.status_code == 200
        assert any(f["id"] == moringa_id for f in search_res.json()["items"])

        # Snapshot immutability check: admin updates first_food_id calories -> User A's confirmed meal stays unchanged!
        orig_food_resp = await admin_client.get(f"/api/v1/admin/foods/{first_food_id}")
        orig_food = orig_food_resp.json()["food"]
        updated_macros = dict(orig_food["macronutrients_per_100g"])
        updated_macros["calories"] = 999.0
        await admin_client.put(
            f"/api/v1/admin/foods/{first_food_id}",
            headers={"X-CSRF-Token": csrf_adm},
            json={
                "name": orig_food["name"],
                "category_name": orig_food["category_name"],
                "cuisine": orig_food["cuisine"],
                "diet_classification": orig_food["diet_classification"],
                "preparation_method": orig_food["preparation_method"],
                "default_serving_grams": orig_food["default_serving_grams"],
                "macronutrients_per_100g": updated_macros,
                "vitamins_per_100g": orig_food["vitamins_per_100g"],
                "minerals_per_100g": orig_food["minerals_per_100g"],
                "verification_status": "verified",
                "is_published": True,
            },
        )
        meal_check = await user_a.get(f"/api/v1/meals/{confirmed_meal_id}")
        assert meal_check.json()["meal"]["total_nutrition"]["macronutrients"]["calories"] == confirmed_cal

        # Admin creates, edits, deletes recipe
        rec_create = await admin_client.post(
            "/api/v1/admin/recipes",
            headers={"X-CSRF-Token": csrf_adm},
            json={
                "title": "Moringa Spinach Soup",
                "cuisine": "South Indian",
                "diet_classification": "vegan",
                "category": "dinner",
                "servings": 2,
                "instructions": ["Boil leaves and blend."],
                "ingredients": [{"food_id": moringa_id, "weight_grams": 200}],
            },
        )
        assert rec_create.status_code == 201
        rec_id = rec_create.json()["recipe"]["id"]
        assert rec_create.json()["recipe"]["per_serving_nutrition"]["macronutrients"]["calories"] == 64.0
        assert (
            await admin_client.delete(
                f"/api/v1/admin/recipes/{rec_id}", headers={"X-CSRF-Token": csrf_adm}
            )
        ).status_code == 200

        # Admin updates AI settings and ensures NO secret keys are exposed
        ai_cfg = await admin_client.get("/api/v1/admin/ai-config")
        assert ai_cfg.status_code == 200
        assert "GEMINI_API_KEY" not in ai_cfg.text

        # Admin audit logs recorded actions
        audits = await admin_client.get("/api/v1/admin/audit-logs")
        assert audits.status_code == 200
        actions = {a["action"] for a in audits.json()["items"]}
        assert {"admin_login_success", "create_food", "update_food", "create_recipe", "delete_recipe"}.issubset(actions)

        # User deletes uploaded private image
        del_img = await user_a.delete(
            f"/api/v1/scans/images/{image_id}", headers={"X-CSRF-Token": csrf_a}
        )
        assert del_img.status_code == 200
        assert (await user_a.get(f"/api/v1/scans/images/{image_id}")).status_code == 404


@pytest.mark.asyncio
async def test_admin_governance_nutrients_categories_scan_reviews_and_privacy(test_env, monkeypatch):
    from create_admin import create_first_admin

    await create_first_admin("admin2@nutrivision.app", "Gov Admin", "AdminPass12345!", "super-secret-bootstrap-999")
    await MongoDBManager.connect(os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017"), test_env.name)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as user_c, AsyncClient(
        transport=transport, base_url="http://localhost:8000"
    ) as adm:
        reg = await user_c.post(
            "/api/v1/auth/register",
            json={"email": "userc@example.com", "password": "Password123!", "full_name": "User Gamma"},
        )
        assert reg.status_code == 201
        csrf_u = reg.json()["csrf_token"]
        user_c_id = reg.json()["user"]["id"]

        # Turn off demo AI fallback to test real AI failure -> scan review queue workflow
        monkeypatch.setenv("ENABLE_DEMO_AI_FALLBACK", "false")
        get_settings.cache_clear()

        fail_scan = await user_c.post(
            "/api/v1/scans/upload-and-analyze",
            headers={"X-CSRF-Token": csrf_u},
            files={"file": ("mystery.jpg", _make_test_jpeg(), "image/jpeg")},
            data={"meal_type": "dinner"},
        )
        assert fail_scan.status_code == 201
        fail_scan_id = fail_scan.json()["scan"]["id"]
        assert fail_scan.json()["scan"]["status"] == "failed"
        assert fail_scan.json()["scan"]["admin_review_status"] == "pending"

        # Log a meal for User C to test privacy (admins must not see meal logs on /admin/users)
        foods_res = await user_c.get("/api/v1/foods?page_size=1")
        fid = foods_res.json()["items"][0]["id"]
        await user_c.post(
            "/api/v1/meals",
            headers={"X-CSRF-Token": csrf_u},
            json={
                "meal_type": "dinner",
                "meal_name": "Private Secret Dinner",
                "items": [{"food_id": fid, "quantity_grams": 100}],
            },
        )

        # Admin logs in
        login_adm = await adm.post(
            "/api/v1/admin/auth/login",
            json={"email": "admin2@nutrivision.app", "password": "AdminPass12345!"},
        )
        assert login_adm.status_code == 200
        csrf_a = login_adm.json()["csrf_token"]

        # Privacy check: /admin/users does NOT leak personal meal names or histories
        users_res = await adm.get("/api/v1/admin/users")
        assert users_res.status_code == 200
        assert "Private Secret Dinner" not in users_res.text

        # Category CRUD
        cat_res = await adm.post(
            "/api/v1/admin/categories",
            headers={"X-CSRF-Token": csrf_a},
            json={"name": "Millets & Ancient Grains", "description": "Ragi, Jowar, Bajra"},
        )
        assert cat_res.status_code == 201
        cat_id = cat_res.json()["category"]["id"]
        assert (
            await adm.delete(f"/api/v1/admin/categories/{cat_id}", headers={"X-CSRF-Token": csrf_a})
        ).status_code == 200

        # Nutrient CRUD & per-food missing audit
        nut_res = await adm.post(
            "/api/v1/admin/nutrients",
            headers={"X-CSRF-Token": csrf_a},
            json={"code": "choline_mg", "name": "Choline", "group": "vitamin", "unit": "mg", "rda_adult_male": 550},
        )
        assert nut_res.status_code == 201
        audit_missing = await adm.get("/api/v1/admin/nutrients/missing-review")
        assert audit_missing.status_code == 200
        assert len(audit_missing.json()["items"]) >= 1

        # Update food nutrient value via /admin/nutrients/food/{fid}
        nut_upd = await adm.put(
            f"/api/v1/admin/nutrients/food/{fid}",
            headers={"X-CSRF-Token": csrf_a},
            json={"values": {"iodine": 12.5}, "data_version": "1.1"},
        )
        assert nut_upd.status_code == 200
        assert nut_upd.json()["food"]["minerals_per_100g"]["iodine"] == 12.5

        # Scan review queue + resolve + attach alias
        queue_res = await adm.get("/api/v1/admin/scans/review-queue?filter_type=failed")
        assert queue_res.status_code == 200
        assert any(s["id"] == fail_scan_id for s in queue_res.json()["items"])

        resolve_res = await adm.post(
            f"/api/v1/admin/scans/{fail_scan_id}/resolve",
            headers={"X-CSRF-Token": csrf_a},
            json={
                "review_status": "resolved",
                "admin_review_notes": "Mapped alias for future matching",
                "add_alias_to_food_id": fid,
                "new_alias": "mystery home meal",
            },
        )
        assert resolve_res.status_code == 200
        assert resolve_res.json()["scan"]["admin_review_status"] == "resolved"

        # Suspend & Reactivate user workflow
        assert (
            await adm.post(
                f"/api/v1/admin/users/{user_c_id}/suspend",
                headers={"X-CSRF-Token": csrf_a},
                json={"reason": "Verification test"},
            )
        ).status_code == 200
        assert (await user_c.get("/api/v1/nutrition/daily")).status_code == 403
        assert (
            await adm.post(f"/api/v1/admin/users/{user_c_id}/reactivate", headers={"X-CSRF-Token": csrf_a})
        ).status_code == 200
        assert (await user_c.get("/api/v1/nutrition/daily")).status_code == 200

        # Platform reports & database stats
        assert (await adm.get("/api/v1/admin/reports")).status_code == 200
        db_stats = await adm.get("/api/v1/admin/database")
        assert db_stats.status_code == 200
        assert db_stats.json()["total_collections"] == len(ALL_COLLECTIONS)
