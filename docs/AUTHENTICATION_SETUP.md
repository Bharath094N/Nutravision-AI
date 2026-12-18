# NutriVision AI — Authentication Setup Guide

## 1. Architecture Overview

NutriVision AI preserves its centralized **FastAPI + PyMongo Async + MongoDB (`nutrivision_db`)** authentication backend and **Expo SecureStore** mobile client architecture (with zero Supabase or Firebase dependencies):

| Layer | Technology / File | Purpose |
| :--- | :--- | :--- |
| Password Hashing | `Argon2id` (`argon2-cffi`) in [`backend/app/auth/security.py`](../backend/app/auth/security.py) | Memory-hard one-way password hashing (never stored in plain text or logs). |
| Session Tokens | HS256 JWT Access (30m) + Refresh (7d) + `tv` claim | Stateless short-lived access verification paired with DB-tracked refresh rotation & instant revocation. |
| Mobile Token Vault | `expo-secure-store` (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`) in [`mobile-app/services/secureStorage.ts`](../mobile-app/services/secureStorage.ts) | Hardware Keychain (iOS) / Keystore (Android) token storage. Never stored in `AsyncStorage`. |
| Unified Mobile Auth UI | [`mobile-app/components/auth/AuthUnifiedScreen.tsx`](../mobile-app/components/auth/AuthUnifiedScreen.tsx) | Same-page `Sign In` / `Create Account` segmented control preserving deep-link entry routes. |
| Route & Session Guard | [`mobile-app/app/_layout.tsx`](../mobile-app/app/_layout.tsx) & [`mobile-app/store/authStore.ts`](../mobile-app/store/authStore.ts) | Prevents unauthenticated flash rendering and clears cached queries & offline queues on logout. |

---

## 2. Backend Authentication Endpoints (`/api/v1/auth`)

| Method & Path | Purpose | Security Controls |
| :--- | :--- | :--- |
| `POST /api/v1/auth/register` | Creates `role="user"` account & `user_profiles` stub | Rejects weak/common passwords, normalizes email, hashes password with Argon2id, schedules verification email via `BackgroundTasks` when SMTP is configured. |
| `POST /api/v1/auth/login` | Authenticates user with email + password | Sliding-window IP+email rate limit (`LOGIN_RATE_LIMIT_MAX_ATTEMPTS`), checks `status === "active"`, optional `REQUIRE_EMAIL_VERIFICATION` gate (`403`), issues Bearer tokens for mobile (`X-Client-Type: mobile`) or HttpOnly cookies for web. |
| `POST /api/v1/auth/refresh` | Rotates refresh token & issues fresh JWTs | Validates `token_version` (`tv`), revokes old `refresh_tokens` document, detects replay reuse, and forces re-login on compromised token reuse. |
| `POST /api/v1/auth/logout` | Ends current device session (or all devices if `all_devices=true`) | Revokes single `refresh_tokens` hash, or atomically increments `users.token_version` and revokes all user refresh tokens when `all_devices=true`. |
| `POST /api/v1/auth/logout-all` | Immediate global session revocation | Requires active session; increments `users.token_version` (`$inc`) and revokes all refresh tokens so active access tokens fail with `401` immediately. |
| `GET /api/v1/auth/me` | Returns authenticated user profile & verification state | Verified against active DB user status and `token_version`. |
| `POST /api/v1/auth/send-verification` | Issues 6-digit 15-minute email verification code | SHA-256 hashed code stored in MongoDB; dispatches SMTP email with `nutrivision://verify-email?code=...` deep link. |
| `POST /api/v1/auth/verify-email` | Confirms verification code | Enforces 5-attempt cap + expiry check + `secrets.compare_digest` hash verification. |
| `POST /api/v1/auth/forgot-password` | Requests single-use 6-digit password reset code | Non-enumerating generic `200` response regardless of whether the email exists. |
| `POST /api/v1/auth/reset-password` | Resets password, clears lockouts & revokes all sessions | Bumps `token_version` and revokes all `refresh_tokens` records across all devices. |

---

## 3. Enabling Transactional Email (SMTP) & Mandatory Verification

By default in local development (`SMTP_HOST` empty), verification and password-reset codes return a `dev_verification_code` / `dev_reset_code` notice in development/test mode so developers can test locally without SMTP credentials.

To enable real emails in production (e.g., Render + Resend SMTP, SendGrid, Gmail App Password, or Postmark):

1. Configure backend environment variables in Render (or `.env`):
   ```ini
   SMTP_HOST=smtp.resend.com
   SMTP_PORT=587
   SMTP_USER=resend
   SMTP_PASSWORD=<your_smtp_api_key_or_password>
   EMAIL_FROM=no-reply@yourdomain.com
   SMTP_USE_TLS=true
   MOBILE_APP_SCHEME=nutrivision
   REQUIRE_EMAIL_VERIFICATION=true
   ```
2. Verification emails automatically include the deep link:
   `nutrivision://verify-email?code=<6-digit-code>`
3. Password reset emails automatically include:
   `nutrivision://reset-password?email=<email>&code=<6-digit-code>`
   Which opens [`mobile-app/app/(auth)/reset-password.tsx`](../mobile-app/app/(auth)/reset-password.tsx) (`ForgotPasswordScreen` Step 2) directly inside the Expo Router stack.

> **Important:** Only set `REQUIRE_EMAIL_VERIFICATION=true` in production **after** `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, and `EMAIL_FROM` are verified working so newly registered users receive their codes.

---

## 4. Same-Page Login & Registration + Remember Me Behavior

- [`AuthUnifiedScreen.tsx`](../mobile-app/components/auth/AuthUnifiedScreen.tsx) powers both `/(auth)/login` and `/(auth)/register` via an in-place segmented tab switcher (`Sign In` / `Create Account`) so switching views never reloads the app.
- **Remember Me ON (`default`)**: Access, refresh, CSRF tokens, and cached non-sensitive user summary are persisted in `expo-secure-store` and automatically hydrated on cold app launch via `hydrateSession()`.
- **Remember Me OFF**: Tokens remain strictly in process memory for the active session and any previously persisted tokens in `SecureStore` are erased immediately.
- **Password Visibility**: Both Sign In, Create Account, and Reset Password fields support explicit show/hide eye toggles with accessible contrast and Android `visible-password` keyboard fallback when visible.

---

## 5. Optional Social OAuth (Google / Apple Sign-In) — If Added Later

Social OAuth buttons are intentionally omitted until real OAuth Client IDs and server-side token-verification routes are provisioned:

1. **Google Sign-In**: Configure OAuth 2.0 Web/Android/iOS Client IDs in Google Cloud Console, add `expo-auth-session` / `@react-native-google-signin/google-signin` on mobile, and implement `POST /api/v1/auth/oauth/google` on FastAPI using Google's `id_token` verification endpoint (`oauth2.googleapis.com/tokeninfo` or `google-auth` library) to link/create the verified `users` document.
2. **Apple Sign-In** (required on iOS App Store only if third-party social login is enabled): Enable the "Sign In with Apple" capability in Apple Developer Portal (`expo-apple-authentication`) and verify Apple's identity JWT against `https://appleid.apple.com/auth/keys` on FastAPI before issuing NutriVision tokens.
