# NutriVision AI 2.0 — Architecture & Design

## System Topology

NutriVision AI 2.0 unifies multimodal nutrition intelligence, clinical-precision nutrient calculation, weekly admin-curated fitness coaching, 3D humanoid biomechanics demonstrations, and privacy-first computer-vision pose feedback across two separate Next.js portals plus the Expo React Native User Mobile App backed by one FastAPI + PyMongo Async service and MongoDB (`nutrivision_db`).

```text
  [ User Browser / Mobile App ] ──(cookies+CSRF / SecureStore Bearer)──┐
   (Three.js / Expo GL + MediaPipe Pose locally on device)             ▼
  [ Admin Browser (Web Only) ] ──(nv_admin_* HTTP-only cookies+CSRF)──► [ FastAPI Backend :8000 ]
                                                                         │
   ┌──────────────────┬──────────────────┬──────────────────┬────────────┴──────┬──────────────────┐
   ▼                  ▼                  ▼                  ▼                   ▼                  ▼
[MongoDB Atlas]  [6-Stage VLM]   [USDA/OFF/Edamam]  [StorageService]   [Nutrition Engine]  [Fitness + Pose]
46 Collections   8 Scan Modes    Composition Sync   Images/Video/GLB   38 Nutrients (Py)   Workouts + Rules
```

## Core Architectural Decisions

1. **Zero Supabase / Firebase**: Authentication uses Argon2id (`argon2-cffi`) and HS256 JWTs inside HTTP-only cookies (`nv_user_access`/`nv_user_refresh` vs `nv_admin_access`/`nv_admin_refresh`), paired with double-submit CSRF tokens and login rate limits.
2. **Backend-Only 38-Nutrient Calculation**: AI vision models extract structured food names, bounding boxes, ingredients, hidden-oil risks, and uncertain 2D portion ranges (`weight_range_g`), never verified nutrient totals. All 38 nutrients (14 macros/lipids including Omega-3 & Omega-6, 13 vitamins, 11 minerals) scale deterministically in `backend/app/nutrition/engine.py`. Missing composition fields stay `null` (`Unavailable`, never `0`).
3. **Immutable Snapshots (Meals & Workout Sessions)**: Both `meals` and `daily_workout_sessions` persist verified item snapshots at logging time so later catalog edits never distort historical analytics.
4. **Admin vs User Workout Precedence**: Administrators build and publish 7-day Monday–Sunday workout routines and optionally assign plans to users or cohorts. Personalized goal-based plans never overwrite an active admin-assigned plan unless a user explicitly confirms replacement.
5. **Privacy-Preserving Pose & Image Boundaries**: Food scans and workout media are stored privately and served only via authorized endpoints (`/api/v1/scans/images/*`, `/api/v1/fitness/media/*`). Client-side MediaPipe Pose runs inside browser memory without storing raw workout video. Admin user endpoints enforce privacy defaults and log sensitive inspections to `admin_activity_logs`.
