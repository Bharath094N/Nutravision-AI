# NutriVision AI — Cloud Deployment & Mobile Release Guide

This guide documents every step required so NutriVision AI runs independently on public cloud infrastructure (no USB cable, no Android Studio, and no developer laptop required).

---

## 1. MongoDB Atlas Setup (Database)

1. Create a free **M0** (or dedicated) cluster in [MongoDB Atlas](https://www.mongodb.com/cloud/atlas).
2. Create a dedicated database user (for example `nutrivision_api`) with read/write privileges scoped to `nutrivision_db`.
3. Under **Network Access**, allow Render's outbound IPs (or `0.0.0.0/0` paired with strong 32+ char DB credentials).
4. Copy the SRV connection string:
   ```text
   mongodb+srv://nutrivision_api:<PASSWORD>@<CLUSTER>.mongodb.net/?retryWrites=true&w=majority&appName=NutriVision
   ```

---

## 2. FastAPI Backend Deployment on Render (HTTPS)

The repository root includes [`render.yaml`](../render.yaml) targeting `rootDir: backend` and [`backend/Dockerfile`](../backend/Dockerfile).

1. Connect the GitHub repository in **Render Dashboard -> New -> Blueprint** (or create a Web Service with `rootDir=backend`).
2. Configure required secret environment variables in Render (never commit secrets into Git):
   | Variable | Recommended Value | Notes |
   | :--- | :--- | :--- |
   | `APP_ENV` | `production` | Activates HTTPS/TLS CORS filtering and fails fast if `MONGODB_URI` is invalid. |
   | `MONGODB_URI` | `mongodb+srv://...` | Your Atlas SRV URI. |
   | `MONGODB_DB_NAME` | `nutrivision_db` | Primary database name. |
   | `JWT_SECRET_KEY` | Auto-generated 64+ chars | Never reuse dev secrets. |
   | `JWT_REFRESH_SECRET_KEY` | Auto-generated 64+ chars | Distinct from access secret. |
   | `ADMIN_BOOTSTRAP_SECRET` | Auto-generated secret | Used once by `scripts/create_admin.py` to seed initial admin. |
   | `USER_PORTAL_ORIGIN` | `https://<user-app>.vercel.app` | Deployed User Portal origin. |
   | `ADMIN_PORTAL_ORIGIN` | `https://<admin-app>.vercel.app` | Deployed Admin Portal origin. |
   | `IMAGE_STORAGE_PROVIDER` | `mongodb` (or `cloudinary` / `s3`) | Stores uploaded meal images persistently across container restarts. |
   | `AUTO_SEED_ON_EMPTY` | `true` | Automatically creates indexes, validators, 38 nutrients, sample foods/recipes & 14 exercises on first boot. |
   | `GEMINI_API_KEY` | `<your_gemini_key>` | Primary multimodal VLM key (optional `OPENAI_API_KEY` fallback). |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | Optional SMTP provider | Required before setting `REQUIRE_EMAIL_VERIFICATION=true`. |
3. Verify live deployment health:
   - `GET https://<your-render-service>.onrender.com/api/v1/health/ready` -> `200 OK` (`database: ok`).
4. Create an initial Admin account (run locally once against the Atlas DB or inside Render Shell):
   ```bash
   python scripts/create_admin.py --email admin@yourdomain.com --name "Platform Admin"
   ```

> **Note on Render Free Tier:** Free instances spin down after 15 minutes of inactivity (~30–50s cold start on the next request). The mobile client already uses a `30000 ms` request timeout and `35000 ms` health check timeout in production mode (`mobile-app/constants/config.ts`) to tolerate wake-ups cleanly.

---

## 3. User & Admin Web Portals on Vercel

Deploy `user-frontend/` and `admin-frontend/` as two separate Vercel projects with **Next.js** framework preset:
- Set `NEXT_PUBLIC_API_URL=https://<your-render-service>.onrender.com/api/v1` in both Vercel projects.
- Ensure `USER_PORTAL_ORIGIN` and `ADMIN_PORTAL_ORIGIN` in Render match the exact `https://...` Vercel domains (no trailing slashes) so HttpOnly cookies and CORS headers succeed.

---

## 4. Mobile App Production Builds via Expo EAS (Android & iOS)

Never embed `localhost`, `10.0.2.2`, `192.168.x.x`, or AI/DB secrets in production mobile builds.

1. Set production environment variables via `mobile-app/.env` (local EAS trigger) or **Expo EAS Secrets** / GitHub Actions secrets:
   ```ini
   EXPO_PUBLIC_APP_ENV=production
   EXPO_PUBLIC_API_URL=https://<your-render-service>.onrender.com/api/v1
   ```
2. Log in to Expo and initialize EAS project ID (once):
   ```bash
   cd mobile-app
   npx eas-cli login
   npx eas-cli init
   ```
3. Build Android APK (for direct 7+ client installation) or Play Store App Bundle (`.aab`):
   ```bash
   # Standalone installable Android APK (distribution: internal, profile: preview -> APP_ENV=production)
   eas build --platform android --profile preview

   # Google Play Store App Bundle (.aab)
   eas build --platform android --profile production
   ```
4. Build iOS (requires active Apple Developer Program membership on macOS/EAS Cloud):
   ```bash
   eas build --platform ios --profile production
   eas submit --platform ios --profile production
   ```
5. Publish store listings:
   - **Google Play Console**: Upload the `.aab` from `eas build --platform android --profile production`, provide the Privacy Policy (see [PLAY_STORE_PRIVACY.md](PLAY_STORE_PRIVACY.md)), complete Data Safety disclosures (Camera, Encrypted Auth Tokens via Keystore), and submit for Internal Testing / Production track.
   - **Apple App Store Connect**: `app.json` already sets `bundleIdentifier: com.nutrivision.ai`, `ITSAppUsesNonExemptEncryption: false`, and camera/photo/notification `NS*UsageDescription` strings. Distribute via **TestFlight** first for external client testing before App Review submission.

---

## 5. GitHub CI/CD Automation

[`../.github/workflows/ci-and-release.yml`](../.github/workflows/ci-and-release.yml) automatically runs on every push/PR to `main`:
- FastAPI Pytest suite against real `mongo:8.0`
- Next.js TypeScript + Vitest + Production `next build` on both portals
- Mobile TypeScript + Jest + `expo export --platform android`
- Optional `workflow_dispatch` EAS preview APK build when `EXPO_TOKEN` and `EXPO_PUBLIC_API_URL` repository secrets are configured.
