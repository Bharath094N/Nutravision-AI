"""Comprehensive backend tests for NutriVision AI 2.0: Multimodal Scanner + Fitness + Pose Engine + Unified Intelligence."""

import io
import os
import sys
from pathlib import Path

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from PIL import Image, ImageDraw

from app.core.config import get_settings
from app.database.collections import Collections
from app.database.mongodb import MongoDBManager
from app.database.schema_init import ensure_collections_and_indexes
from app.fitness.pose_rules import evaluate_exercise_form
from app.main import app

SCRIPTS_DIR = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS_DIR))


def _make_plate_jpeg(color1=(215, 115, 40), color2=(45, 145, 70)) -> bytes:
    img = Image.new("RGB", (240, 240), color=(240, 240, 240))
    draw = ImageDraw.Draw(img)
    draw.rectangle([28, 30, 112, 118], fill=color1)
    draw.rectangle([128, 122, 210, 208], fill=color2)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


@pytest_asyncio.fixture
async def v2_env(monkeypatch, tmp_path):
    test_db_name = f"nutrivision_v2_{os.getpid()}"
    monkeypatch.setenv("MONGODB_DB_NAME", test_db_name)
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("ADMIN_BOOTSTRAP_SECRET", "v2-bootstrap-secret-999")
    monkeypatch.setenv("ENABLE_DEMO_AI_FALLBACK", "true")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("OPENAI_API_KEY", "")
    get_settings.cache_clear()

    uri = os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017")
    db = await MongoDBManager.connect(uri, test_db_name)
    await db.client.drop_database(test_db_name)
    await ensure_collections_and_indexes(db)
    await MongoDBManager.close()

    from seed_nutrition_data import seed_all

    await seed_all()
    db = await MongoDBManager.connect(uri, test_db_name)
    yield db

    active_db = MongoDBManager.get_db() if MongoDBManager.db is not None else await MongoDBManager.connect(uri, test_db_name)
    await active_db.client.drop_database(test_db_name)
    await MongoDBManager.close()
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_multimodal_scanner_v2_modes_crops_corrections_and_history(v2_env):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as uc:
        reg = await uc.post(
            "/api/v1/auth/register",
            json={"email": "scanv2@example.com", "password": "Password123!", "full_name": "Scan V2 User"},
        )
        assert reg.status_code == 201
        csrf = reg.json()["csrf_token"]

        # 1. Multi-angle scan with two images uploaded at once
        plate_jpg = _make_plate_jpeg()
        res = await uc.post(
            "/api/v1/scans/upload-and-analyze",
            headers={"X-CSRF-Token": csrf},
            files=[
                ("files", ("plate_top.jpg", plate_jpg, "image/jpeg")),
                ("files", ("plate_side.jpg", plate_jpg, "image/jpeg")),
            ],
            data={"meal_type": "lunch", "scan_mode": "multi_angle", "hint_text": "south indian thali"},
        )
        assert res.status_code == 201
        scan = res.json()["scan"]
        scan_id = scan["id"]
        assert scan["scan_mode"] == "multi_angle"
        assert len(scan["image_ids"]) == 2
        assert len(scan["detected_items"]) >= 1
        first_item = scan["detected_items"][0]
        assert "weight_range_g" in first_item
        assert "bbox_normalized" in first_item

        # 2. Fetch cropped visual region for item 0
        ymin, xmin, ymax, xmax = first_item["bbox_normalized"]
        crop_res = await uc.get(
            f"/api/v1/scans/images/{scan['image_id']}/crop?ymin={ymin}&xmin={xmin}&ymax={ymax}&xmax={xmax}"
        )
        assert crop_res.status_code == 200
        assert crop_res.headers["content-type"] == "image/jpeg"

        # 3. Correct food item & portion via POST /scans/{scan_id}/correct
        corr_res = await uc.post(
            f"/api/v1/scans/{scan_id}/correct",
            headers={"X-CSRF-Token": csrf},
            json={
                "meal_name_guess": "Corrected Dal Plate",
                "items": [
                    {
                        "food_id": first_item["food_id"],
                        "detected_name": first_item["detected_name"],
                        "estimated_grams": 220,
                        "preparation_method": "steamed",
                        "cooking_style": "homestyle",
                    }
                ],
            },
        )
        assert corr_res.status_code == 200
        assert corr_res.json()["scan"]["detected_items"][0]["estimated_grams"] == 220

        # 4. Async scan mode + Packaged / Food Label scan mode
        label_res = await uc.post(
            "/api/v1/scans/upload-and-analyze",
            headers={"X-CSRF-Token": csrf},
            files={"file": ("label.jpg", plate_jpg, "image/jpeg")},
            data={"meal_type": "snacks", "scan_mode": "food_label", "async_job": "true"},
        )
        assert label_res.status_code == 201
        label_scan_id = label_res.json()["scan"]["id"]
        poll = await uc.get(f"/api/v1/scans/{label_scan_id}")
        assert poll.status_code == 200

        # 5. Scan history listing
        hist = await uc.get("/api/v1/scans/history")
        assert hist.status_code == 200
        assert len(hist.json()["items"]) >= 2


@pytest.mark.asyncio
async def test_admin_fitness_and_user_workout_unified_flow(v2_env):
    from create_admin import create_first_admin

    await create_first_admin("fitadmin@nutrivision.app", "Coach Admin", "AdminPass12345!", "v2-bootstrap-secret-999")
    await MongoDBManager.connect(os.environ.get("MONGODB_URI", "mongodb://127.0.0.1:27017"), v2_env.name)

    transport = ASGITransport(app=app)
    async with (
        AsyncClient(transport=transport, base_url="http://localhost:8000") as user_c,
        AsyncClient(transport=transport, base_url="http://localhost:8000") as other_u,
        AsyncClient(transport=transport, base_url="http://localhost:8000") as admin_c,
    ):
        # Register User A and User B
        reg_a = await user_c.post(
            "/api/v1/auth/register",
            json={"email": "athlete@example.com", "password": "Password123!", "full_name": "Athlete A"},
        )
        assert reg_a.status_code == 201
        csrf_u = reg_a.json()["csrf_token"]
        user_a_id = reg_a.json()["user"]["id"]

        reg_b = await other_u.post(
            "/api/v1/auth/register",
            json={"email": "athleteb@example.com", "password": "Password123!", "full_name": "Athlete B"},
        )
        assert reg_b.status_code == 201
        csrf_b = reg_b.json()["csrf_token"]

        # Ordinary user blocked from admin fitness APIs (RBAC)
        assert (
            await user_c.post(
                "/api/v1/admin/exercises",
                headers={"X-CSRF-Token": csrf_u},
                json={"name": "Hack Exercise", "muscle_groups": ["Chest"]},
            )
        ).status_code in (401, 403)

        # Admin logs in
        adm_login = await admin_c.post(
            "/api/v1/admin/auth/login",
            json={"email": "fitadmin@nutrivision.app", "password": "AdminPass12345!"},
        )
        assert adm_login.status_code == 200
        csrf_a = adm_login.json()["csrf_token"]

        # Verify seeded 14 exercises and animations exist
        seeded_ex = await admin_c.get("/api/v1/admin/exercises")
        assert seeded_ex.status_code == 200
        assert len(seeded_ex.json()["items"]) == 14

        # Admin uploads a 3D GLB file & rejects malformed GLB
        bad_glb = await admin_c.post(
            "/api/v1/admin/exercise-media",
            headers={"X-CSRF-Token": csrf_a},
            files={"file": ("broken.glb", b"NOTGLB123", "model/gltf-binary")},
        )
        assert bad_glb.status_code == 400

        good_glb = await admin_c.post(
            "/api/v1/admin/exercise-media",
            headers={"X-CSRF-Token": csrf_a},
            files={"file": ("trainer_rig.glb", b"glTF\x02\x00\x00\x00\x0c\x00\x00\x00", "model/gltf-binary")},
            data={"title": "Custom Trainer Mesh"},
        )
        assert good_glb.status_code == 201
        media_id = good_glb.json()["media"]["id"]

        # Admin creates custom animation + exercise + weekly workout plan + publishes + assigns to User A
        anim_res = await admin_c.post(
            "/api/v1/admin/exercise-animations",
            headers={"X-CSRF-Token": csrf_a},
            json={
                "name": "Kettlebell Swing 3D Clip",
                "clip_key": "deadlifts",
                "source_type": "procedural_rig",
                "status": "active",
                "model_media_id": media_id,
                "default_camera_view": "side",
                "muscle_highlights": ["Glutes", "Hamstrings"],
            },
        )
        assert anim_res.status_code == 201
        anim_id = anim_res.json()["animation"]["id"]

        ex_res = await admin_c.post(
            "/api/v1/admin/exercises",
            headers={"X-CSRF-Token": csrf_a},
            json={
                "name": "Kettlebell Swing",
                "category": "Back & Arms",
                "muscle_groups": ["Glutes", "Hamstrings", "Core"],
                "difficulty": "intermediate",
                "equipment": "kettlebell",
                "instructions": ["Hinge hips back cleanly.", "Snap hips upright cleanly."],
                "animation_clip_key": "deadlifts",
                "animation_id": anim_id,
                "media_ids": [media_id],
                "is_published": True,
            },
        )
        assert ex_res.status_code == 201
        custom_ex_id = ex_res.json()["exercise"]["id"]

        days_payload = [
            {
                "day_of_week": d,
                "title": f"{d.capitalize()} Focus",
                "focus_area": "Strength & Conditioning",
                "is_rest_day": False,
                "exercises": [{"exercise_id": custom_ex_id, "sets": 4, "reps": "12", "rest_seconds": 45, "order_index": 0}],
            }
            for d in ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
        ]
        plan_res = await admin_c.post(
            "/api/v1/admin/workout-plans",
            headers={"X-CSRF-Token": csrf_a},
            json={"title": "Coach Custom Kettlebell Plan", "difficulty": "intermediate", "days": days_payload},
        )
        assert plan_res.status_code == 201
        plan_id = plan_res.json()["plan"]["id"]

        assert (
            await admin_c.post(f"/api/v1/admin/workout-plans/{plan_id}/publish?is_published=true", headers={"X-CSRF-Token": csrf_a})
        ).status_code == 200

        assign_res = await admin_c.post(
            "/api/v1/admin/workout-assignments",
            headers={"X-CSRF-Token": csrf_a},
            json={"plan_id": plan_id, "user_ids": [user_a_id]},
        )
        assert assign_res.status_code == 200

        # User A opens Fitness Dashboard, starts today's workout, completes exercise & session
        dash = await user_c.get("/api/v1/fitness/dashboard")
        assert dash.status_code == 200
        assert dash.json()["assignment_source"] == "admin_assigned"
        assert dash.json()["plan"]["id"] == plan_id

        # Personalized plan preview respects admin assignment and warns before replacing
        preview = await user_c.post(
            "/api/v1/fitness/personalized-plan",
            headers={"X-CSRF-Token": csrf_u},
            json={"goal_type": "strength", "experience_level": "intermediate", "days_per_week": 4, "activate": False},
        )
        assert preview.status_code == 200
        assert preview.json()["activated"] is False
        assert preview.json()["replaces_admin_plan"] is True

        # Start session -> complete exercise -> complete session -> feedback
        sess_start = await user_c.post("/api/v1/fitness/sessions/start", headers={"X-CSRF-Token": csrf_u}, json={})
        assert sess_start.status_code == 201
        session_id = sess_start.json()["session"]["id"]

        # User B cannot access or mutate User A's session
        assert (
            await other_u.post(
                f"/api/v1/fitness/sessions/{session_id}/complete",
                headers={"X-CSRF-Token": csrf_b},
                json={"duration_min": 25},
            )
        ).status_code == 404

        assert (
            await user_c.post(
                f"/api/v1/fitness/sessions/{session_id}/exercise",
                headers={"X-CSRF-Token": csrf_u},
                json={"action": "complete_exercise", "exercise_id": custom_ex_id, "completed_sets": 4},
            )
        ).status_code == 200

        comp = await user_c.post(
            f"/api/v1/fitness/sessions/{session_id}/complete",
            headers={"X-CSRF-Token": csrf_u},
            json={"duration_min": 32, "status": "completed"},
        )
        assert comp.status_code == 200
        assert comp.json()["completion"]["estimated_calories_burned"] > 0

        fb = await user_c.post(
            f"/api/v1/fitness/sessions/{session_id}/feedback",
            headers={"X-CSRF-Token": csrf_u},
            json={"difficulty_rating": 4, "energy_level": 5, "comments": "Felt great!"},
        )
        assert fb.status_code == 201

        # Verify Fitness Dashboard streak & completion metrics updated, and Unified Nutrition Recommendations reflect workout
        dash_after = await user_c.get("/api/v1/fitness/dashboard")
        assert dash_after.json()["summary"]["completed_workouts_week"] >= 1
        assert dash_after.json()["summary"]["streak_days"] >= 1

        rec_res = await user_c.get("/api/v1/nutrition/recommendations")
        assert rec_res.status_code == 200
        assert rec_res.json()["workouts_completed_today"] >= 1
        assert any(c["category"] == "post_workout_recovery" for c in rec_res.json()["recommendations"])

        weekly_nut = await user_c.get("/api/v1/nutrition/weekly")
        assert weekly_nut.status_code == 200
        assert weekly_nut.json()["workout_summary"]["workouts_completed"] >= 1
        assert weekly_nut.json()["workout_summary"]["total_duration_min"] >= 30.0

        # Admin Fitness Analytics picks up the completed workout
        adm_analytics = await admin_c.get("/api/v1/admin/workout-analytics")
        assert adm_analytics.status_code == 200
        assert adm_analytics.json()["kpis"]["completed_workouts"] >= 1

        # Authenticated user can read uploaded GLB media asset
        media_fetch = await user_c.get(f"/api/v1/fitness/media/{media_id}")
        assert media_fetch.status_code == 200
        assert media_fetch.content.startswith(b"glTF")


@pytest.mark.asyncio
async def test_ai_form_coach_pose_rules_and_confidence_gating(v2_env):
    # Low confidence when key landmarks missing/occluded
    low_res = evaluate_exercise_form(
        "squats",
        {"left_shoulder": {"x": 0.5, "y": 0.2, "visibility": 0.2}},
        min_confidence=0.55,
    )
    assert low_res["status"] == "low_confidence"
    assert low_res["alignment_score"] is None
    assert "clinical" in low_res["limitations_notice"].lower() or "diagnose" in low_res["limitations_notice"].lower()

    # Good parallel squat pose
    good_squat = evaluate_exercise_form(
        "squats",
        {
            "left_shoulder": {"x": 0.50, "y": 0.30, "visibility": 0.95},
            "left_hip": {"x": 0.45, "y": 0.55, "visibility": 0.95},
            "left_knee": {"x": 0.56, "y": 0.58, "visibility": 0.95},
            "left_ankle": {"x": 0.54, "y": 0.85, "visibility": 0.95},
        },
    )
    assert good_squat["phase"] in ("bottom_depth", "mid_squat")
    assert good_squat["alignment_score"] >= 80

    # Push-up with hip sag triggers core alignment cue
    sag_pushup = evaluate_exercise_form(
        "push_ups",
        {
            "left_shoulder": {"x": 0.25, "y": 0.45, "visibility": 0.9},
            "left_elbow": {"x": 0.25, "y": 0.60, "visibility": 0.9},
            "left_wrist": {"x": 0.25, "y": 0.72, "visibility": 0.9},
            "left_hip": {"x": 0.52, "y": 0.72, "visibility": 0.9},
            "left_ankle": {"x": 0.80, "y": 0.58, "visibility": 0.9},
        },
    )
    assert sag_pushup["status"] == "adjust"
    assert any("hip sag" in c.lower() or "stable body position" in c.lower() for c in sag_pushup["cues"])

    # API endpoint works end-to-end for authenticated users
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://localhost:8000") as uc:
        reg = await uc.post(
            "/api/v1/auth/register",
            json={"email": "poseuser@example.com", "password": "Password123!", "full_name": "Pose User"},
        )
        csrf = reg.json()["csrf_token"]
        api_res = await uc.post(
            "/api/v1/fitness/form-analysis",
            headers={"X-CSRF-Token": csrf},
            json={
                "exercise_key": "planks",
                "landmarks": {
                    "left_shoulder": {"x": 0.22, "y": 0.45, "visibility": 0.95},
                    "left_elbow": {"x": 0.23, "y": 0.62, "visibility": 0.95},
                    "left_wrist": {"x": 0.34, "y": 0.63, "visibility": 0.95},
                    "left_hip": {"x": 0.50, "y": 0.46, "visibility": 0.95},
                    "left_ankle": {"x": 0.80, "y": 0.48, "visibility": 0.95},
                },
            },
        )
        assert api_res.status_code == 200
        assert api_res.json()["phase"] == "isometric_hold"
        assert api_res.json()["status"] == "good"
