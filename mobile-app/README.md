# NutriVision AI Mobile App (React Native + Expo SDK 58)

The official **User Portal mobile application** for **NutriVision AI 2.0**, built with **React Native**, **Expo Router**, **TypeScript**, **TanStack Query**, **Zustand**, **Expo Camera**, **Expo Secure Store**, **Expo Notifications**, **React Native SVG**, and **Expo GL + Three.js** (`HumanoidTrainer3DMobile`).

> **Scope & Portal Separation**: Only the **User Portal** runs on mobile. The **Admin Portal (`../admin-frontend/`)** strictly remains a separate web-only application. All mobile accounts authenticate against the same FastAPI backend (`../backend/`) and MongoDB database (`nutrivision_db`) with `role === "user"` enforced server-side and client-side.

---

## Architecture & Key Technical Decisions

- **5 Main Bottom Tabs (`app/(tabs)/`)**: `Home`, `Scan`, `Nutrition`, `Fitness`, and `Profile`.
- **Full Stack Sub-Routes (`app/`)**:
  - `(auth)/`: `login`, `register`, `forgot-password` (6-digit 15-min reset flow), `onboarding` (BMR/TDEE/macro personalization)
  - `scan/analysis/[id]`: Multi-item food detection crops, low-confidence warnings, editable serving grams/names, alternative database matches, and meal confirmation
  - `nutrition/`: `foods` (DB search + barcode lookup + portion calculator + offline-queued manual meal log), `compare`, `history`, `goals` (targets + weight/BMI logs), `meal-planner` (7-day plan generator), `recipes`, `grocery-list`, `assistant` (grounded AI Nutrition Coach)
  - `fitness/`: `workout/[day]` (Start/Pause/Resume/Complete/Skip/Rest Timer + 3D viewer + RPE feedback), `trainer-3d`, `form-coach`, `history`
- **3D Humanoid Trainer (`components/HumanoidTrainer3DMobile.tsx`)**:
  - Built directly with **`expo-gl` + `three`** rather than `@react-three/fiber/native` to guarantee compatibility with **Expo SDK 58 + React 19.3.0 + React Native 0.88.2** without WebView wrappers or static image replacements.
  - Supports **Play/Pause**, **Replay**, **`0.25x / 0.5x / 1x / 1.5x` playback speed**, **Front / Side / 3-4 views**, **drag-to-rotate**, **muscle highlights**, and **placeholder asset warnings** (`animation.status === "placeholder"`).
- **AI Form Coach (`app/fitness/form-coach.tsx`)**:
  - Camera access stays strictly opt-in (`useCameraPermissions()`), never uploads or saves raw workout video, displays clear non-clinical limitations, and evaluates biomechanical posture rules & confidence thresholds via `POST /api/v1/fitness/form-analysis`.
- **Security & Offline Persistence**:
  - JWT access, refresh, and CSRF tokens are stored exclusively inside **`expo-secure-store`** (`services/secureStorage.ts`)—never in plain `AsyncStorage`.
  - `@react-native-async-storage/async-storage` stores **only** non-auth offline read caches (today's summary, fitness dashboard, meal history summary), theme/notification UI preferences, and offline queued write actions (`store/offlineStore.ts`), all cleared on logout.
  - Missing micronutrient/macronutrient composition records are rendered strictly as **`"Unavailable"`**, never zero (`utils/format.ts`).

---

## 1. Install Dependencies

From inside `NutriVision-AI/mobile-app/`:

```bash
npm install
```

*(If npm reports a React 19 peer dependency conflict with `react-dom`, install with `npm install --legacy-peer-deps`.)*

---

## 2. Configure the Backend URL

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Edit `EXPO_PUBLIC_API_URL` in `.env` depending on where the app runs:

| Target Environment | Recommended `EXPO_PUBLIC_API_URL` | Notes |
| --- | --- | --- |
| **Android Emulator** | `http://localhost:8000/api/v1` (auto-mapped to `10.0.2.2`) | `constants/config.ts` automatically maps `localhost` to `10.0.2.2` on Android AVD when no Metro LAN host is detected. |
| **iOS Simulator (macOS)** | `http://localhost:8000/api/v1` | Connects directly to local host port `8000`. |
| **Physical Phone (Expo Go / Dev Build / APK on same Wi-Fi or USB)** | `EXPO_PUBLIC_API_URL=http://localhost:8000/api/v1` + `EXPO_PUBLIC_DEV_LAN_API_URL=http://<YOUR_PC_LAN_IP>:8000/api/v1` | Start FastAPI bound to `0.0.0.0:8000`. In non-production builds, `services/api.ts` auto-probes `10.0.2.2` (emulator), `127.0.0.1` (`adb reverse tcp:8000 tcp:8000` over USB), and `EXPO_PUBLIC_DEV_LAN_API_URL` via `/api/v1/health`, or lets you save any LAN URL right on the Login screen. If using Wi-Fi, allow TCP port `8000` inbound on Windows Defender Firewall. |
| **Production HTTPS** | `https://api.yourdomain.com/api/v1` | Set `EXPO_PUBLIC_APP_ENV=production`. `plugins/withCleartextTraffic.js` strictly enforces `<base-config cleartextTrafficPermitted="false" />` with zero HTTP exceptions in production builds. |

- **Optional Backend SMTP Config (for live email delivery of verification & reset codes)**: Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`, and `SMTP_USE_TLS` in `NutriVision-AI/.env`. When omitted, backend endpoints honestly report `email_delivery_configured: false` (and issue `dev_reset_code` / `dev_verification_code` only in `development` / `test`).

Never place AI keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`), JWT secrets, or MongoDB URIs in `mobile-app/.env`.

---

## 3. Run the App Locally

First start the FastAPI backend (`NutriVision-AI/backend/`) bound on port `8000`:

```bash
# In NutriVision-AI/backend (Windows PowerShell):
.\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 8000 --reload
```

Then start Expo from `NutriVision-AI/mobile-app/`:

```bash
npx expo start
```

Or launch directly:

```bash
# Android Emulator / Connected Device
npm run android

# iOS Simulator (macOS)
npm run ios
```

### Testing on a Physical Phone
1. Ensure your PC and phone are on the same Wi-Fi network and port `8000` (FastAPI) and `8081` (Metro) are allowed through the local firewall.
2. Start FastAPI with `--host 0.0.0.0 --port 8000`.
3. Run `npx expo start` in `mobile-app/` and scan the QR code using **Expo Go** (or an EAS Development Client).
4. Note: Scheduled push notifications and camera hardware require a real device or development build rather than headless preview environments.

---

## 4. Run Automated Tests & Bundle Verification

```bash
# TypeScript strict typecheck
npm run typecheck

# Jest + React Native Testing Library suite (24 security, offline, auth, CRUD, 3D & UI tests across 2 suites)
npm test -- --watchAll=false

# Verify production Android Hermes Metro bundle compilation
npx expo export --platform android --output-dir dist-check
```

---

## 5. Build APK, Android AAB & iOS Binaries (EAS)

`eas.json` is preconfigured with `development`, `staging` (APK), `preview` (APK), and `production` (Android AAB / iOS Store) profiles, and `app.json` configures the app name (`NutriVision AI`), bundle IDs (`com.nutrivision.ai`), adaptive icons, splash screen, and runtime permissions.

```bash
# 1. Install EAS CLI and authenticate (once)
npm install -g eas-cli
eas login

# 2. Link this directory to your own Expo EAS projectId (updates app.json)
eas init

# 3. Build an installable Android APK for testing / QA distribution
eas build --platform android --profile preview

# 4. Build an Android Development Client
eas build --platform android --profile development

# 5. Build a Google Play Store Android App Bundle (.aab)
eas build --platform android --profile production

# 6. Build iOS Development / App Store Archive (requires Apple Developer account)
eas build --platform ios --profile development
eas build --platform ios --profile production

# 7. Publish Over-the-Air (OTA) JS updates cleanly
npx eas-cli update --branch preview --message "Mobile update"
```

### Local Windows Release APK Build (Without EAS Cloud)

If Android SDK (with NDK 27.1 + CMake 3.22) and JDK 17/21 are installed locally:

```powershell
cd NutriVision-AI/mobile-app
npx expo prebuild --platform android
cd android
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
.\gradlew.bat assembleRelease --no-daemon
```

The release APK is written to `mobile-app/android/app/build/outputs/apk/release/app-release.apk` (and copied to `mobile-app/NutriVision-AI-release.apk`). Note that local `assembleRelease` signs with the standard development keystore for QA/emulator testing; production store releases must use your own upload keystore or EAS `production` profile.

- **Install on a connected device/emulator via ADB**:
  `"$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r .\NutriVision-AI-release.apk`
- **USB backend forwarding on a physical phone**:
  `"$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" reverse tcp:8000 tcp:8000`

> **Publication Disclosure**: This application is prepared and verified locally for EAS and Gradle APK builds and is **not** submitted or published to Google Play or the Apple App Store.
