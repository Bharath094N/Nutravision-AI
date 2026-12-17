# MongoDB Database Design (`nutrivision_db`)

All **42 collections** are created with `$jsonSchema` validation rules and indexes via `scripts/init_db.py` (`backend/app/database/collections.py`).

## Food, Nutrition & AI Collections (28 Collections)

| # | Collection | Purpose | Key Indexes |
|---|---|---|---|
| 1 | `users` | User & staff accounts, Argon2id hashes, lockouts | `email` (unique), `(role, status)`, `created_at` |
| 2 | `user_profiles` | Biometrics, BMR/TDEE, dietary pattern, cuisines | `user_id` (unique) |
| 3 | `user_preferences` | Allergen exclusions, units, assistant tone | `user_id` (unique) |
| 4 | `nutrition_goals` | Daily calorie, macro, and hydration targets | `(user_id, is_active)` |
| 5 | `weight_logs` | Body weight and body-fat progression | `(user_id, logged_at)` |
| 6 | `foods` | Food composition catalog (per 100g) & aliases | Text `(name, aliases, category_name)`, `(source, external_source_id)` |
| 7 | `nutrients` | 38 canonical nutrient definitions (incl. Omega-3/6) & RDAs | `code` (unique), `(group, display_order)` |
| 8 | `food_nutrients` | Normalized food-nutrient composition rows | `(food_id, nutrient_code)` (unique) |
| 9 | `food_categories` | Food category taxonomy | `slug` (unique), `display_order` |
| 10 | `meals` | Confirmed meals with immutable nutrition snapshots | `(user_id, date_str)`, `(user_id, consumed_at)` |
| 11 | `food_scans` | 6-stage AI scan workflows, crops, modes, warnings, reviews | `(user_id, created_at)`, `(status, admin_review_status)` |
| 12 | `food_images` | Private image references, blur/lighting quality & SHA256 cache | `(user_id, uploaded_at)`, `scan_id`, `meal_id` |
| 13 | `ai_analyses` | Provider structured outputs, token counts, cost, latency | `scan_id`, `(status, provider)` |
| 14 | `ai_scan_logs` | Event-level scan quality, cache, correction & error logs | `(scan_id, created_at)`, `(user_id, created_at)`, `event_type` |
| 15 | `recipes` | Published/draft recipes with calculated nutrition | `slug` (unique), `(category, cuisine, is_published)` |
| 16 | `recipe_ingredients` | Exact ingredient weights per recipe | `(recipe_id, order_index)` |
| 17 | `meal_plans` | 7-day personalized plans & grocery checklists | `(user_id, start_date)` |
| 18 | `recommendations` | Nutrient gap, workout recovery & meal suggestions | `(user_id, created_at)` |
| 19 | `daily_summaries` | Daily confirmed intake & water aggregates | `(user_id, date_str)` (unique) |
| 20 | `weekly_reports` | 7-day Pandas/NumPy trend & diversity reports | `(user_id, week_start)` (unique) |
| 21 | `water_logs` | Timestamped hydration logs | `(user_id, date_str)` |
| 22 | `barcode_products` | Cached packaged product barcodes (OFF) | `barcode` (unique) |
| 23 | `allergens` | Allergen taxonomy codes | `code` (unique) |
| 24 | `ai_configurations` | Admin-managed AI providers, scan mode, budget & thresholds | `config_key` (unique) |
| 25 | `api_usage_logs` | External API telemetry & failure logs | `created_at`, `(service, success)` |
| 26 | `admin_activity_logs` | Immutable audit trail of admin actions | `created_at`, `(admin_id, created_at)` |
| 27 | `notifications` | User & staff announcements | `(recipient_user_id, created_at)` |
| 28 | `support_requests` | Support tickets & explicit data consent flags | `(user_id, created_at)`, `(status, created_at)` |

## Fitness & Weekly Workout Collections (14 Collections)

| # | Collection | Purpose | Key Indexes |
|---|---|---|---|
| 29 | `exercises` | Published/draft exercises, instructions, cues, muscles & 3D clip ref | `slug` (unique), `(category_name, is_published)`, `target_muscles` |
| 30 | `exercise_categories` | Exercise taxonomy (Push, Pull, Legs, Core, Cardio, Recovery) | `slug` (unique) |
| 31 | `exercise_media` | Private storage metadata for images, demo videos & GLB meshes | `exercise_id` |
| 32 | `exercise_animations` | Rig clip keys, GLB asset refs, default camera view, muscle glow | `clip_key`, `exercise_id` |
| 33 | `workout_plans` | Multi-week training programs (admin-published & user personalized) | `(is_published, updated_at)`, `target_user_id` |
| 34 | `weekly_workout_schedules` | Monday (`0`) through Sunday (`6`) daily focus & warm-up/cool-down | `(plan_id, day_index)` (unique) |
| 35 | `workout_exercises` | Ordered exercise assignments per day (`sets`, `reps`, `rest_seconds`) | `(schedule_id, order_index)`, `plan_id` |
| 36 | `daily_workout_sessions` | Active/completed user workout sessions with immutable exercise snapshot | `(user_id, date_str)`, `status` |
| 37 | `user_workout_assignments` | Tracks admin-assigned vs user-opted personalized workout plans | `(user_id, is_active)` |
| 38 | `workout_completions` | Verified completed workouts, duration & MET calorie-burn estimate | `(user_id, date_str)` |
| 39 | `exercise_progress` | Per-exercise completion/skip tracking inside a workout session | `(session_id, exercise_id)` |
| 40 | `workout_feedback` | User RPE difficulty & energy feedback for completed sessions | `(user_id, session_id)` |
| 41 | `fitness_goals` | User fitness objectives, experience level, equipment & schedule prefs | `user_id` (unique) |
| 42 | `workout_analytics` | Weekly aggregated completions, duration & estimated expenditure | `(user_id, week_start)` (unique) |
