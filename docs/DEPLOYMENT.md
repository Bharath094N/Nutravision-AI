# Production Cloud Deployment & Multi-Client Release Guide

## 1. Cloud Production Stack

- **Managed Database**: **MongoDB Atlas** (`M0+` / `M10+` replica set) with TLS enforced, continuous snapshots/backups enabled on Atlas, and backend egress IP allowlisting / VPC peering.
- **FastAPI Backend (`backend/`)**: Deployed via Docker ([backend/Dockerfile](file:///C:/Users/BOBBY/OneDrive/Desktop/calorie%20tracker/NutriVision-AI/backend/Dockerfile)) on **Render Web Service** ([render.yaml](file:///C:/Users/BOBBY/OneDrive/Desktop/calorie%20tracker/NutriVision-AI/render.yaml)) or **Google Cloud Run** under a public HTTPS endpoint (e.g. `https://api.yourdomain.com`).
- **Admin Web Portal (`admin-frontend/`) & User Web Portal (`user-frontend/`)**: Separate **Vercel** projects. Set `API_PROXY_TARGET=https://api.yourdomain.com` on Vercel (with default same-origin relative `"/api/v1"` client calls) so HTTP-only cookies work seamlessly without third-party cookie blocking, OR set `NEXT_PUBLIC_API_URL=https://api.yourdomain.com/api/v1` with `COOKIE_SAMESITE=none` + `COOKIE_SECURE=true` and `USER_PORTAL_ORIGIN` / `ADMIN_PORTAL_ORIGIN`.
- **Android Mobile App (`mobile-app/`)**: Standalone EAS signed release bundle (`.aab` for Google Play / `.apk` for direct distribution) compiled with `EXPO_PUBLIC_APP_ENV=production` and `EXPO_PUBLIC_API_URL=https://api.yourdomain.com/api/v1` — zero USB/ADB/local IP dependencies.
- **Image Storage**: Cloudinary (`IMAGE_STORAGE_PROVIDER=cloudinary`, authenticated private asset mode) or AWS S3 (`IMAGE_STORAGE_PROVIDER=s3`).

---

## 2. Backend Cloud Deployment (Render or Google Cloud Run)

### Option A — Deploy with Render Blueprint (`render.yaml`)
1. Push repository to GitHub (never commit `.env` or secrets).
2. In Render Dashboard -> **New + -> Blueprint**, select your repository and load `NutriVision-AI/render.yaml`.
3. Provide the required non-generated secret environment variables:
   - `MONGODB_URI`: `mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority`
   - `BACKEND_PUBLIC_URL`: `https://api.yourdomain.com`
   - `USER_PORTAL_ORIGIN`: `https://app.yourdomain.com`
   - `ADMIN_PORTAL_ORIGIN`: `https://admin.yourdomain.com`
   - `ALLOWED_ORIGINS`: `https://app.yourdomain.com,https://admin.yourdomain.com`
   - `GEMINI_API_KEY` (and optional `OPENAI_API_KEY`)
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
   - Optional SMTP: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`, `SMTP_USE_TLS`
4. Render automatically probes `/api/v1/health/ready` before routing public traffic.

### Option B — Deploy to Google Cloud Run
```bash
cd NutriVision-AI/backend
gcloud builds submit --tag gcr.io/<PROJECT_ID>/nutrivision-api .
gcloud run deploy nutrivision-api \
  --image gcr.io/<PROJECT_ID>/nutrivision-api \
  --platform managed \
  --region us-central1 \
  --allow-unauthenticated \
  --port 8000 \
  --set-env-vars APP_ENV=production,MONGODB_DB_NAME=nutrivision_db,COOKIE_SECURE=true
```
Then add sensitive secrets (`MONGODB_URI`, `JWT_SECRET_KEY`, `JWT_REFRESH_SECRET_KEY`, `GEMINI_API_KEY`, etc.) via Cloud Run Secret Manager bindings (`--set-secrets`).

### First-Time Database Initialization & Seed
Run once from a trusted admin workstation against your Atlas URI:
```bash
cd NutriVision-AI
python scripts/init_db.py
python scripts/seed_nutrition_data.py
python scripts/seed_fitness_data.py
python scripts/create_admin.py --email admin@yourdomain.com --name "Lead Admin"
```

---

## 3. Production Security Checklist

1. `APP_ENV=production` and `APP_ENV=staging` refuse startup if default `dev-only-insecure-*` or short (<32 char) `JWT_SECRET_KEY` / `JWT_REFRESH_SECRET_KEY` strings remain set, or if `IMAGE_STORAGE_PROVIDER=local` is accidentally left enabled in cloud production.
2. `COOKIE_SECURE=true`, `COOKIE_SAMESITE=none` (cross-origin) or `lax` (same-origin Next.js rewrite via `API_PROXY_TARGET`), `ENABLE_DEMO_AI_FALLBACK=false`, and Swagger/OpenAPI schemas disabled in production.
3. Never expose `MONGODB_URI`, JWT secrets, AI API keys, or Cloudinary/S3 secrets in any `EXPO_PUBLIC_*` or `NEXT_PUBLIC_*` variable.
4. Keep MongoDB Atlas automated continuous backups enabled for point-in-time recovery.

---

## 4. Android Production Build & Release (Play Store AAB + Client APK)

1. Copy [mobile-app/.env.production.example](file:///C:/Users/BOBBY/OneDrive/Desktop/calorie%20tracker/NutriVision-AI/mobile-app/.env.production.example) to `.env` (or configure EAS Environment Secrets) with your live HTTPS backend:
   ```env
   EXPO_PUBLIC_API_URL=https://api.yourdomain.com/api/v1
   EXPO_PUBLIC_APP_ENV=production
   ```
   When `EXPO_PUBLIC_APP_ENV=production`, `plugins/withCleartextTraffic.js` automatically strips all cleartext HTTP permissions (`<base-config cleartextTrafficPermitted="false" />`) and hides the Login dev Server Configuration panel.
2. Build via Expo EAS:
   ```bash
   cd NutriVision-AI/mobile-app
   npm install -g eas-cli
   eas login
   eas init

   # Staging APK / internal QA build
   eas build --platform android --profile staging

   # Signed Android App Bundle (.aab) for Google Play Console
   eas build --platform android --profile production

   # Direct distribution APK using your production HTTPS URL (for direct client testing without Play Store review)
   EXPO_PUBLIC_APP_ENV=production EXPO_PUBLIC_API_URL=https://api.yourdomain.com/api/v1 eas build --platform android --profile preview

   # iOS builds (requires Apple Developer membership + EAS cloud macOS runners or Xcode on macOS)
   eas build --platform ios --profile production
   ```
3. Verify `https://api.yourdomain.com/api/v1/health` and `https://api.yourdomain.com/api/v1/health/ready` return HTTP `200` over mobile cellular data and Wi-Fi before distributing the APK/AAB to clients.
