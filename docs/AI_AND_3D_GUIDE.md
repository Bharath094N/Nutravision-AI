# NutriVision AI 2.0 — Multimodal AI, 3D Humanoid Trainer & Pose Coach Guide

## 1. Six-Stage Multimodal AI Food Scanning System

NutriVision AI 2.0 replaces single-prompt image lookups with a configurable 6-stage pipeline implemented across `backend/app/integrations/storage.py`, `backend/app/ai/segmentation.py`, `backend/app/ai/vision.py`, and `backend/app/ai/matcher.py`:

1. **Stage 1 — Image Quality & Compression (`validate_and_inspect_image`)**:
   - Auto-orients EXIF metadata, resizes/compresses large mobile photos (`> 1280px` or `> 2 MB`), and computes NumPy Laplacian blur variance (`is_blurry`), brightness (`is_too_dark`, `is_overexposed`), and SHA256 cache digests.
2. **Stage 2 — Multimodal Vision Understanding (`vision.py`)**:
   - Sends 1–4 images to Google Gemini (primary) or OpenAI Vision (fallback) across **8 scan modes**:
     - `quick`, `smart_plate`, `deep_nutrition`, `restaurant`, `packaged`, `multi_angle`, `comparison`, `food_label`.
   - Extracts per-item `name`, `confidence`, `estimated_serving_weight_g`, `weight_range_g`, `preparation_method`, `cooking_style`, `visible_ingredients`, `hidden_ingredient_risks`, `sauces_toppings_garnishes`, `reasoning`, `clarification_question`, and `ocr_label_data` / `comparison_summary` when applicable.
   - AI output **never supplies verified nutrition figures**; any hallucinated macro fields are stripped by strict Pydantic schemas.
3. **Stage 3 — Plate/Bowl Detection & Visual Crops (`segmentation.py`, `crop_image_region`)**:
   - Detects plate bounds and foreground dish clusters and pairs them with normalized bounding boxes `[ymin, xmin, ymax, xmax]`, served securely per owner via `GET /api/v1/scans/images/{image_id}/crop`.
4. **Stage 4 — Intelligent Database Matching (`matcher.py`)**:
   - Resolves detected dishes and aliases against MongoDB `foods` plus optional external USDA FoodData Central, Open Food Facts, and Edamam APIs, surfacing `alternative_matches` when confidence is uncertain.
5. **Stage 5 — Uncertainty-Aware Portion Ranges**:
   - Displays 2D-estimated weight intervals (`weight_range_g`) alongside editable gram amounts and cooking methods (`POST /api/v1/scans/{scan_id}/correct`).
6. **Stage 6 — Deterministic Python Nutrition Engine (`nutrition/engine.py`)**:
   - Scales **38 canonical nutrients** (Calories, Protein, Carbs, Fiber, Fats, Saturated, MUFA, PUFA, **Omega-3**, **Omega-6**, Trans Fat, Sugars, Cholesterol, 13 Vitamins, 11 Minerals) purely from verified per-100g records (`value = per_100g * grams / 100`), keeping unknown values `null` (`Unavailable`).

### Admin AI Model & Cost Settings
In Admin Portal **AI Configuration (`/admin/ai-settings`)**:
- Configure `primary_provider` (`gemini` or `openai`), `model_name`, `fallback_provider`, `fallback_model_name`, `default_scan_mode`, `max_image_size_mb`, `confidence_threshold`, `low_confidence_review_threshold`, `timeout_seconds`, `rate_limit_per_minute`, `daily_user_scan_limit`, `cost_per_1k_tokens_usd`, and `daily_cost_budget_usd`.
- API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `USDA_FDC_API_KEY`, `EDAMAM_APP_ID`, `EDAMAM_APP_KEY`) remain strictly in backend environment variables (`backend/.env`) and are **never returned** to browsers.

---

## 2. Managing 3D Humanoid Animations & Exercise Media

The 3D Trainer (`HumanoidTrainer3D.tsx`) runs inside React Three Fiber (`@react-three/fiber` + `@react-three/drei` + `three`) and supports two asset sources:

1. **Built-in Articulated Humanoid Rig (`source_type: "procedural_rig"`)**:
   - Drives a 17-joint hierarchical Three.js skeletal humanoid with gym mat/bench/dumbbell accessories and muscle-highlight glow shaders across 14 calibrated biomechanics clips:
     - `push_ups`, `squats`, `lunges`, `planks`, `jumping_jacks`, `burpees`, `bicep_curls`, `shoulder_press`, `bench_press`, `crunches`, `mountain_climbers`, `deadlifts`, `stretching`, `yoga_recovery`.
2. **Custom Licensed `.glb` / `.gltf` 3D Assets (`source_type: "glb_asset"`)**:
   - In **Admin Portal -> 3D Animations (`/admin/animations`)**, click **Upload .GLB / .GLTF Mesh** (validated by header check + max 50 MB size limit and stored via `StorageService`).
   - Select the uploaded asset under `Linked GLB Asset`, set `source_type` to `Uploaded GLB Mesh`, set `Default Camera Angle` (`front`, `side`, `three_quarter`), list highlighted target muscles, and verify playback live in the admin viewport.
   - Any incomplete or missing asset can be explicitly marked `placeholder` — the UI renders a clear **Placeholder State** warning rather than misrepresenting an unrelated animation.

### Creating & Publishing Weekly Workouts
1. Add or customize exercises under **Admin Portal -> Exercise Library (`/admin/exercises`)** (instructions, posture cues, breathing, common mistakes, safety tips, reference images/videos/GLBs, and 3D clip).
2. Open **Admin Portal -> Weekly Workout Planner (`/admin/workout-planner`)**.
3. Drag exercises from the **Exercise Palette** onto any **Monday–Sunday** card (or click `+`), configure sets/reps/rest seconds, warm-up/cool-down notes, or toggle rest days.
4. Click **Save Plan**, then click **Publish to Users** (`/api/v1/admin/workout-plans/{id}/publish`).
5. Optionally target specific cohorts or individuals via **Workout Assignments (`/admin/workout-assignments`)**. All active changes appear immediately on User Portal `/fitness` and `/workouts`.

---

## 3. AI Form Coach Privacy & Limitations
- Optional **MediaPipe Pose Landmarker** (`@mediapipe/tasks-vision`) evaluates camera frames **locally in browser WebAssembly/GPU** only after explicit checkbox consent.
- Raw webcam video is **never uploaded or saved** by default; only anonymized keypoint coordinates may be sent to `POST /api/v1/fitness/form-analysis` for deterministic joint-angle rule evaluation (`backend/app/fitness/pose_rules.py`).
- Low-visibility keypoints (`confidence < 0.55`) automatically return `"low_confidence"` guidance rather than guessing alignment, and every evaluation displays the non-clinical disclaimer.
