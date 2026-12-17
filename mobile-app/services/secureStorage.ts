import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const ACCESS_TOKEN_KEY = "nv_mobile_access_token";
const REFRESH_TOKEN_KEY = "nv_mobile_refresh_token";
const CSRF_TOKEN_KEY = "nv_mobile_csrf_token";
const REMEMBER_SESSION_KEY = "nv_mobile_remember_session";
const USER_SUMMARY_KEY = "nv_mobile_user_summary";

// In-memory fallback used ONLY on web preview/tests or when user disables persistent session remember-me.
// Authentication tokens are NEVER written to plain AsyncStorage.
const memoryFallback = new Map<string, string>();
let persistSessionTokens = true;

async function setItem(key: string, value: string, persist = true): Promise<void> {
  memoryFallback.set(key, value);
  if (!persist || Platform.OS === "web") {
    if (!persist && Platform.OS !== "web") {
      await SecureStore.deleteItemAsync(key).catch(() => {});
    }
    return;
  }
  try {
    await SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  } catch {
    // Keep memory fallback active if SecureStore is unavailable in test environment
  }
}

async function getItem(key: string): Promise<string | null> {
  const inMem = memoryFallback.get(key);
  if (inMem) return inMem;
  if (Platform.OS === "web") return null;
  try {
    const val = await SecureStore.getItemAsync(key);
    if (val) memoryFallback.set(key, val);
    return val;
  } catch {
    return null;
  }
}

async function deleteItem(key: string): Promise<void> {
  memoryFallback.delete(key);
  if (Platform.OS === "web") return;
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // ignore cleanup errors
  }
}

export const tokenStorage = {
  async setRememberSession(remember: boolean): Promise<void> {
    persistSessionTokens = remember;
    if (Platform.OS !== "web") {
      await SecureStore.setItemAsync(REMEMBER_SESSION_KEY, remember ? "1" : "0", {
        keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      }).catch(() => {});
    }
    memoryFallback.set(REMEMBER_SESSION_KEY, remember ? "1" : "0");
    if (!remember) {
      await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY).catch(() => {});
      await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY).catch(() => {});
      await SecureStore.deleteItemAsync(CSRF_TOKEN_KEY).catch(() => {});
      await SecureStore.deleteItemAsync(USER_SUMMARY_KEY).catch(() => {});
      memoryFallback.delete(USER_SUMMARY_KEY);
    }
  },
  async getRememberSession(): Promise<boolean> {
    const saved = await getItem(REMEMBER_SESSION_KEY);
    if (saved === "0") {
      persistSessionTokens = false;
      return false;
    }
    persistSessionTokens = true;
    return true;
  },
  async saveTokens(
    accessToken: string | null | undefined,
    refreshToken: string | null | undefined,
    csrfToken?: string | null
  ) {
    if (accessToken) await setItem(ACCESS_TOKEN_KEY, accessToken, persistSessionTokens);
    if (refreshToken) await setItem(REFRESH_TOKEN_KEY, refreshToken, persistSessionTokens);
    if (csrfToken) await setItem(CSRF_TOKEN_KEY, csrfToken, persistSessionTokens);
  },
  async getAccessToken(): Promise<string | null> {
    return getItem(ACCESS_TOKEN_KEY);
  },
  async getRefreshToken(): Promise<string | null> {
    return getItem(REFRESH_TOKEN_KEY);
  },
  async getCsrfToken(): Promise<string | null> {
    return getItem(CSRF_TOKEN_KEY);
  },
  async saveUserSummary(userJson: string): Promise<void> {
    await setItem(USER_SUMMARY_KEY, userJson, persistSessionTokens);
  },
  async getUserSummary(): Promise<string | null> {
    return getItem(USER_SUMMARY_KEY);
  },
  async clearAll() {
    await Promise.all([
      deleteItem(ACCESS_TOKEN_KEY),
      deleteItem(REFRESH_TOKEN_KEY),
      deleteItem(CSRF_TOKEN_KEY),
      deleteItem(USER_SUMMARY_KEY),
    ]);
  },
};
