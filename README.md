# NutriVision AI 2.0

**NutriVision AI 2.0** is a production-ready AI-powered nutrition and fitness platform built with **Next.js App Router (separate User Portal + Admin Portal)**, **React Native / Expo (User Mobile App)**, **React Three Fiber / Three.js / Expo GL**, **MediaPipe Pose Landmarker**, **FastAPI (Python 3.12+)**, **PyMongo Async**, and **MongoDB (`nutrivision_db`, 46 collections)** — with zero Supabase or Firebase dependencies.

## Key Capabilities

- **6-Stage Multimodal AI Food Scanner (`/scanner`, `/analysis/[id]`)**:
  - 8 scanning modes (`quick`, `smart_plate`, `deep_nutrition`, `restaurant`, `packaged`, `multi_angle`, `comparison`, `food_label`), up to 4 multi-angle photos, EXIF auto-orientation, NumPy Laplacian blur & lighting checks, visual dish region crops, uncertainty & clarification prompts, editable cooking styles, and deterministic 38-nutrient recalculation (including **Omega-3** & **Omega-6**).
- **Complete AI Fitness & Weekly Workout Coach (`/fitness`, `/workouts`)**:
  - Admin-published Monday–Sunday workout calendar synced live to users, interactive daily session runner (Start, Pause/Resume, Rest countdown timer, Complete/Skip exercise, End & Save session, RPE feedback), streaks, adherence analytics, and safe personalized plan generation.
- **Interactive 3D Humanoid Workout Trainer (`/trainer-3d`)**:
  - Built with **Three.js + React Three Fiber**, featuring an articulated 17-joint skeletal humanoid (plus custom `.glb`/`.gltf` mesh support), accurate biomechanics clips across 14 core exercises, target muscle glow highlights, Front / Side / 3-4 camera views, OrbitControls rotate/zoom, Replay, and `0.25x` Slow-Motion playback.
- **Optional Privacy-First AI Form Coach (`/form-coach`)**:
  - Consent-gated client-side MediaPipe Pose landmark overlay paired with deterministic joint-angle & confidence evaluation (`POST /api/v1/fitness/form-analysis`) with explicit non-clinical limitations and zero raw video upload.
- **Unified Nutrition + Fitness Intelligence (`/dashboard`, `/nutrition`)**:
  - Connects completed workouts with post-workout protein & hydration recovery guidance and weekly combined reports without silently inflating dietary calorie limits.
- **Dedicated Admin Control Plane (`admin-frontend/`, port 3001)**:
  - Full CRUD for Food Database, 38 Nutrients, Categories, Recipes, Scan Review Queue, AI Provider/Budget Settings, Exercise Library (with image/video/GLB upload), Drag-and-Drop Monday–Sunday Weekly Workout Planner, 3D Animation Manager, Workout Assignments, Fitness Analytics, User Governance, MongoDB Stats, Import/Export, and Audit Logs.

## Quick Start (Local Development)

### 1. Configure Environment
Copy `.env.example` to `.env` in `NutriVision-AI/` and set `MONGODB_URI`, `JWT_SECRET_KEY`, `JWT_REFRESH_SECRET_KEY`, `ADMIN_BOOTSTRAP_SECRET`, and `GEMINI_API_KEY` (`OPENAI_API_KEY` optional fallback; set `ENABLE_DEMO_AI_FALLBACK=true` for offline dev testing without live VLM API keys).

### 2. Initialize Backend & MongoDB
```bash
cd backend
uv venv --python 3.12 .venv
uv pip install --python .venv/Scripts/python.exe -e ".[dev]"

# Initialize all 46 collections, JSON Schema validators, and indexes (also auto-runs on cloud startup)
.venv/Scripts/python.exe ../scripts/init_db.py

# Seed 38 nutrients, foods, recipes, 14 exercises, 3D animations, and default weekly workout plan
.venv/Scripts/python.exe ../scripts/seed_nutrition_data.py

# Create initial administrator (protected by ADMIN_BOOTSTRAP_SECRET)
.venv/Scripts/python.exe ../scripts/create_admin.py --email admin@nutrivision.app --name "Platform Admin"

# Start FastAPI server bound on all interfaces (port 8000, supports LAN & emulator connections)
.venv/Scripts/uvicorn.exe app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 3. Start User Portal (`:3000`), Admin Portal (`:3001`) & Mobile App (`mobile-app/`)
```bash
cd user-frontend && npm install && npm run dev
cd admin-frontend && npm install && npm run dev
cd mobile-app && npm install && npx expo start
```
*(In PowerShell on Windows, use `npm.cmd` and separate commands with `;` rather than `&&`.)*

See [mobile-app/README.md](mobile-app/README.md) for physical-device API URL setup, Expo Go testing, 3D Expo GL + AI Form Coach architecture, and EAS Android APK / AAB build commands. Note that only the User Portal has a mobile app; the Admin Portal remains strictly web-only.

### 4. Automated Test Suites
- **Backend Pytest (21 integration, mobile Bearer auth, security/CSRF/allergen hardening, AI, nutrition, fitness & 7-client E2E tests against real `mongod`)**:
  `cd tests && node e2e/run-backend-tests.mjs`
- **Mobile App TypeScript, Jest + React Native Testing Library (24 tests across 2 suites) & Android Bundle Export**:
  `cd mobile-app && npm run typecheck && npm test -- --watchAll=false && npx expo export --platform android --output-dir dist-check`
- **Frontend Vitest & Next.js Production Builds**:
  - `cd user-frontend && npm test && npm run build`
  - `cd admin-frontend && npm test && npm run build`
- **Full Cross-Portal E2E Acceptance (Workflows A, B, C, D in Playwright)**:
  `cd tests && node e2e/run-acceptance.mjs`

See [docs/AUTHENTICATION_SETUP.md](docs/AUTHENTICATION_SETUP.md), [docs/SECURITY.md](docs/SECURITY.md), [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md), [docs/TESTING_REPORT.md](docs/TESTING_REPORT.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md), [docs/AI_AND_3D_GUIDE.md](docs/AI_AND_3D_GUIDE.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), and [docs/RENDER_AND_MONGODB_DEPLOY.md](docs/RENDER_AND_MONGODB_DEPLOY.md) for complete reference guides.
