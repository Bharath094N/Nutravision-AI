# Google Play Store Privacy, Data Safety & Account Deletion Disclosure

Use this checklist when completing **Google Play Console -> App content -> Data safety & Privacy Policy** for **NutriVision AI (`com.nutrivision.ai`)**.

---

## 1. Data Collected & Purpose

| Data Category | Collected? | Shared with Third Parties? | Purpose | Storage / Protection |
| --- | --- | --- | --- | --- |
| **Account Info** (Name, Email, optional Phone) | Yes | No | Account creation, authentication, password recovery | Encrypted in transit (HTTPS/TLS); passwords hashed via Argon2id; tokens stored in Android Keystore via `expo-secure-store` |
| **Health & Fitness Metrics** (Age, Height, Weight, Goals, Meals, Water, Workouts) | Yes | No | Personalized calorie/macro/workout tracking & AI Coach context | Stored user-isolated in MongoDB Atlas (`nutrivision_db`), never accessible across clients |
| **Food Photos** (AI Scanner) | Yes (user-initiated) | Processed by configured Vision AI model provider (Gemini / OpenAI) solely to identify dishes | Meal food identification & portion analysis | Uploaded securely over HTTPS to backend; private storage mode |
| **Camera (AI Form Coach / Scanner)** | Optional opt-in | No | Live food capture or local form posture guidance | Form coach never saves raw workout video by default |
| **App Diagnostics / Error Logs** | Operational logs only | No | Reliability & API error monitoring (`api_usage_logs`) | Sensitive fields (passwords, tokens) are excluded |

---

## 2. Play Store Required User Rights (Implemented In-App)

1. **In-App Data Export**: Profile & Settings -> **Export My Data** calls `GET /api/v1/users/export` and generates a JSON export of all personal nutrition, meal, workout, water, and AI conversation logs.
2. **In-App Account Deletion**: Profile & Settings -> **Delete My Account & Revoke Sessions** requires current password confirmation (`DELETE /api/v1/users/account`), anonymizes personal identifiers in `users`, revokes all `refresh_tokens`, and clears on-device SecureStore.
3. **Medical / Diagnostic Non-Claim Notice**: All food, micronutrient, and AI Coach responses carry explicit non-diagnostic notices stating they provide informational guidance rather than medical diagnoses.
