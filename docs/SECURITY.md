# NutriVision AI — Security Architecture

## 1. Authentication & Cryptographic Session Revocation

- **Password Storage**: Every user and administrator password is hashed with **Argon2id** (`argon2.PasswordHasher()`) in [`backend/app/auth/security.py`](../backend/app/auth/security.py). Plain-text passwords are never stored, returned in responses, or logged.
- **Password Strength & Weak Password Blocklist**: Registration, password change, and password reset reject passwords shorter than 8 characters, missing letters or numbers, or matching known weak passwords (`_COMMON_WEAK_PASSWORDS` in [`backend/app/schemas/auth.py`](../backend/app/schemas/auth.py)).
- **Immediate All-Device Revocation (`token_version` / `"tv"`)**:
  - Every JWT access token and refresh token embeds `"tv": user.get("token_version", 0)`.
  - Calling `POST /api/v1/auth/logout-all`, `POST /api/v1/auth/logout` with `{"all_devices": true}`, `POST /api/v1/auth/reset-password`, or `DELETE /api/v1/users/account` atomically increments `users.token_version` (`$inc`) and revokes all active documents in `refresh_tokens`.
  - Both `get_current_user` and `get_current_admin` reject any JWT whose `tv` claim is lower than the user's current `token_version` with `HTTP 401`, ensuring compromised or logged-out devices lose access immediately even before the 30-minute access TTL expires.
- **Refresh Token Rotation & Replay Detection**: `refresh_tokens` stores only SHA-256 hashes of refresh JWTs with `revoked`, `expires_at`, and client metadata. Presenting an already-revoked refresh token clears session cookies and returns `HTTP 401`.

---

## 2. Mobile Secure Token Storage & Session Hygiene

- **Encrypted Vault**: Mobile tokens (`access_token`, `refresh_token`, `csrf_token`) are persisted via [`mobile-app/services/secureStorage.ts`](../mobile-app/services/secureStorage.ts) using `expo-secure-store` (`SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`).
- **No Plain-Text Token Persistence**: Tokens are **never** stored in `AsyncStorage` or URL query parameters.
- **Logout Hygiene**: `useAuthStore.logout(allDevices)` revokes tokens server-side, wipes `SecureStore`, clears the public HTTP response cache, purges the Zustand offline meal/water queue (`useOfflineStore.resetStoreForLogout()`), and clears the TanStack React Query cache so subsequent users on a shared device never see prior user data.
- **Protected Route Enforcement**: [`mobile-app/app/_layout.tsx`](../mobile-app/app/_layout.tsx) guards all `(tabs)`, `scan/*`, `nutrition/*`, and `fitness/*` screens so unauthenticated navigation or Android back button usage cannot bypass `/(auth)/login`.

---

## 3. Data Isolation & Authorization (MongoDB Equivalent to RLS)

Unlike client-direct BaaS setups, mobile and web apps **never connect directly to MongoDB**:

1. **Strict Portal Separation**:
   - Mobile requests (`X-Client-Type: mobile`) are accepted only on user endpoints; accounts with `role != "user"` (such as `admin` / `superadmin`) are explicitly blocked with `HTTP 403` on user login.
   - Admin routes verify `role in ("admin", "superadmin")` via `get_current_admin`.
   - Public registration hardcodes `role = "user"` and rejects privilege fields.
2. **Per-User Ownership Filtering**:
   - Every private collection (`user_profiles`, `user_preferences`, `nutrition_goals`, `weight_logs`, `meals`, `food_scans`, `food_images`, `ai_analyses`, `meal_plans`, `water_logs`, `workouts`, `workout_logs`, `ai_chat_messages`, `support_requests`, etc.) scopes queries, updates, and deletes strictly by `"user_id": current_user["_id"]` (derived only from the verified JWT/cookie, never from client request bodies).
3. **Private Binary Media**:
   - Uploaded food scan images in MongoDB (`stored_assets`) and disk (`storage/food_images`) are served through authenticated FastAPI routes checking asset ownership (or authorized admin scan review role).

---

## 4. Transport Security, CORS, Rate Limiting & Log Redaction

- **Production TLS Enforcement**: In [`mobile-app/constants/config.ts`](../mobile-app/constants/config.ts), `APP_ENV=production` rejects plain `http://` URLs and private/loopback hosts (`localhost`, `127.0.0.1`, `10.0.2.2`, RFC1918 LAN ranges).
- **Web Cookie & CORS Isolation**: Production (`APP_ENV=production`) strips any local origins (`localhost`, `127.0.0.1`, `0.0.0.0`) from `cors_origins_list`, enforces separate User (`nv_user_*`) vs Admin (`nv_admin_*`) HttpOnly cookie namespaces, and requires matching double-submit CSRF tokens (`X-CSRF-Token`) on cookie-authenticated mutations.
- **Rate Limiting & Enumeration Prevention**:
  - Sliding-window rate limiters guard `/auth/login`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/send-verification`, and `/auth/verify-email`.
  - Verification & reset codes enforce SHA-256 hashing, 15-minute expiry, constant-time `secrets.compare_digest`, and 5-attempt lockout.
  - `/auth/forgot-password` returns a constant `200` message whether or not the submitted email is registered.
- **Secret & PII Log Redaction**: Structured backend logging redacts `password`, `authorization`, `token`, `secret`, and DB credentials using [`backend/app/core/logging_config.py`](../backend/app/core/logging_config.py).
