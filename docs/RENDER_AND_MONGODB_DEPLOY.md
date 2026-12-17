# Deploying NutriVision AI on Render Free + MongoDB Atlas ("MANGO")

This guide walks through putting your FastAPI backend and MongoDB database online on **free cloud infrastructure**, then building a standalone Android APK that every client can open from anywhere without USB debugging or a running laptop.

---

## Step 1 — Create Free Cloud Database on MongoDB Atlas

1. Sign in to [MongoDB Atlas](https://www.mongodb.com/atlas) and create a **Free M0 Cluster**.
2. Go to **Database Access** → **Add New Database User** (Password authentication, `readWriteAnyDatabase` or `readWrite` on `nutrivision_db`). Never share this password.
3. Go to **Network Access** → **Add IP Address** → select **Allow Access from Anywhere (`0.0.0.0/0`)** (required because Render Free Tier uses rotating outbound IPs).
4. Click **Connect → Drivers** and copy your SRV connection string:
   `mongodb+srv://<username>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority`

---

## Step 2 — Push Project to GitHub & Deploy Free Backend on Render

1. Push `NutriVision-AI/` to your GitHub account (`.gitignore` already excludes `.env`, `node_modules/`, `.venv/`, and `*.apk`).
2. Open [Render Dashboard](https://dashboard.render.com/) → **New + → Blueprint**, and select your GitHub repository (`render.yaml` is preconfigured automatically).
3. When Render prompts for environment variables:
   - **`MONGODB_URI`**: Paste your MongoDB Atlas SRV string from Step 1.
   - **`GEMINI_API_KEY`**: Paste your Google AI Studio Gemini API key for live food recognition (optional if using catalog lookup only; never enable demo fallback in production unless explicitly intended).
   - **Defaults already configured in `render.yaml`**:
     - `IMAGE_STORAGE_PROVIDER=mongodb` (persists compressed scan images inside MongoDB Atlas `stored_assets` so zero images are lost when Render sleeps, without requiring a separate Cloudinary/S3 account first — you can switch to `cloudinary` + add keys anytime later)
     - `AUTO_SEED_ON_EMPTY=true` (automatically creates all `46` collections, indexes, `38` nutrients, Indian & international foods, recipes, `14` exercises, 3D animations, and 7-day weekly workout plan on first boot — no SSH shell needed)
     - Strong auto-generated `JWT_SECRET_KEY`, `JWT_REFRESH_SECRET_KEY`, `ADMIN_BOOTSTRAP_SECRET`
4. Wait for Render to go **Live** and open in your phone or PC browser:
   `https://<your-render-service>.onrender.com/api/v1/health/ready`
   Verify it returns HTTP `200` with `{"status":"ready","database":"connected",...}`.

*(Note on Render Free Tier: Free web services sleep after 15 minutes of inactivity and wake in ~30–55 seconds on the first request. The mobile app is preconfigured with `30s–45s` cold-start timeouts and retry handling so client sign-in/registration waits cleanly while Render wakes.)*

---

## Step 3 — Build the Standalone Client APK With Your Live Render URL

Once you have your live `https://<your-render-service>.onrender.com` URL:

1. Update `NutriVision-AI/mobile-app/.env`:
   ```env
   EXPO_PUBLIC_API_URL=https://<your-render-service>.onrender.com/api/v1
   EXPO_PUBLIC_APP_ENV=production
   ```
   *(Never use `localhost`, `127.0.0.1`, `10.0.2.2`, or `192.168.x.x` here.)*
2. Rebuild the signed Android APK (`NutriVision-AI-release.apk`) cleanly with `assembleRelease` (or `eas build --platform android --profile preview` / `production`), then distribute that APK to all 7 clients.
3. Clients install the APK on mobile data or any Wi-Fi, open **Create Account** or **Sign In**, and all accounts, tokens (`Expo SecureStore`), meals, workouts, water logs, and AI scans persist permanently in MongoDB Atlas.
