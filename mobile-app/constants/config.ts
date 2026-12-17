import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";

const ENV_API_URL = (process.env.EXPO_PUBLIC_API_URL || "").trim();
const ENV_DEV_LAN_API_URL = (process.env.EXPO_PUBLIC_DEV_LAN_API_URL || "").trim();
const APP_ENV = (process.env.EXPO_PUBLIC_APP_ENV || "development").trim();
const DEV_API_OVERRIDE_KEY = "nv_mobile_dev_api_url";

let runtimeApiOverride: string | null = null;

function extractMetroHost(): string | null {
  const expoGoConfig = (Constants as unknown as { expoGoConfig?: { debuggerHost?: string } }).expoGoConfig;
  const manifest2 = Constants.manifest2 as { extra?: { expoClient?: { hostUri?: string } } } | null;
  const candidate =
    Constants.expoConfig?.hostUri ||
    expoGoConfig?.debuggerHost ||
    manifest2?.extra?.expoClient?.hostUri ||
    "";
  if (!candidate) return null;
  const cleaned = candidate.replace(/^https?:\/\//i, "").replace(/^exp:\/\//i, "");
  const host = cleaned.split(":")[0]?.trim();
  return host || null;
}

export function validateBackendUrl(rawUrl: string): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: "Backend URL cannot be empty." };
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return { valid: false, error: "URL must start with http:// or https:// (e.g. https://api.yourdomain.com/api/v1)." };
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.hostname) {
      return { valid: false, error: "URL must include a valid IP address or hostname." };
    }
    if (APP_ENV === "production") {
      if (parsed.protocol !== "https:") {
        return { valid: false, error: "Production builds require HTTPS." };
      }
      const host = parsed.hostname.toLowerCase();
      if (
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "10.0.2.2" ||
        /^192\.168\./.test(host) ||
        /^10\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return { valid: false, error: "Production builds must not target localhost or private LAN IPs." };
      }
    }
    if (parsed.port) {
      const p = Number(parsed.port);
      if (!Number.isInteger(p) || p < 1 || p > 65535) {
        return { valid: false, error: "Port number must be between 1 and 65535." };
      }
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    if (!cleanPath || cleanPath === "/") {
      parsed.pathname = "/api/v1";
    } else if (/\/health$/i.test(cleanPath)) {
      parsed.pathname = cleanPath.replace(/\/health$/i, "") || "/api/v1";
    } else {
      parsed.pathname = cleanPath;
    }
    return { valid: true, normalized: parsed.toString().replace(/\/+$/, "") };
  } catch {
    return { valid: false, error: "Malformed backend URL format." };
  }
}

export async function hydrateRuntimeApiOverride(): Promise<void> {
  if (APP_ENV === "production" || APP_ENV === "staging") {
    runtimeApiOverride = null;
    return;
  }
  try {
    const saved = await AsyncStorage.getItem(DEV_API_OVERRIDE_KEY);
    if (saved) {
      const check = validateBackendUrl(saved);
      runtimeApiOverride = check.valid && check.normalized ? check.normalized : null;
    } else {
      runtimeApiOverride = null;
    }
  } catch {
    runtimeApiOverride = null;
  }
}

export async function setRuntimeApiOverride(url: string | null): Promise<string> {
  if (!url || !url.trim()) {
    runtimeApiOverride = null;
    await AsyncStorage.removeItem(DEV_API_OVERRIDE_KEY).catch(() => {});
    return getApiBaseUrl();
  }
  const check = validateBackendUrl(url);
  if (!check.valid || !check.normalized) {
    throw new Error(check.error || "Invalid backend URL.");
  }
  runtimeApiOverride = check.normalized;
  await AsyncStorage.setItem(DEV_API_OVERRIDE_KEY, check.normalized).catch(() => {});
  return check.normalized;
}

export function getRuntimeApiOverride(): string | null {
  return runtimeApiOverride;
}

/**
 * Resolve FastAPI base URL cleanly across:
 * - Production HTTPS builds (EXPO_PUBLIC_API_URL)
 * - Optional persisted dev URL override (non-production physical phone LAN / USB switch)
 * - Physical devices via Expo Go Metro hostUri / debuggerHost
 * - Android Emulator (10.0.2.2 host loopback alias)
 * - iOS Simulator & Web (localhost)
 */
export function getApiBaseUrl(): string {
  if (APP_ENV === "development" && runtimeApiOverride) {
    return runtimeApiOverride.replace(/\/+$/, "");
  }

  let raw = ENV_API_URL;
  if (!raw) {
    if (APP_ENV === "production" || APP_ENV === "staging") {
      throw new Error(`EXPO_PUBLIC_API_URL must be configured for ${APP_ENV} builds.`);
    }
    raw = "http://localhost:8000/api/v1";
  }

  if (APP_ENV === "production") {
    const prodCheck = validateBackendUrl(raw);
    if (!prodCheck.valid || !prodCheck.normalized) {
      throw new Error(prodCheck.error || "Invalid production EXPO_PUBLIC_API_URL.");
    }
    return prodCheck.normalized;
  }

  try {
    const parsed = new URL(raw);
    // Preserve explicit 127.0.0.1 for USB `adb reverse tcp:8000 tcp:8000`; only auto-map generic `localhost`.
    if (parsed.hostname === "localhost" && APP_ENV === "development") {
      const metroHost = extractMetroHost();
      const isTunnel = metroHost ? /exp\.direct|ngrok|loca\.lt/i.test(metroHost) : false;
      if (metroHost && !isTunnel && metroHost !== "localhost" && metroHost !== "127.0.0.1") {
        parsed.hostname = metroHost;
      } else if (Platform.OS === "android") {
        parsed.hostname = "10.0.2.2";
      }
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return raw.replace(/\/+$/, "");
  }
}

export function getBackendHealthUrl(apiBaseUrl?: string): string {
  const base = (apiBaseUrl || getApiBaseUrl()).replace(/\/+$/, "");
  return /\/api\/v1$/i.test(base) ? `${base}/health` : `${base}/api/v1/health`;
}

export function getDevCandidateUrls(): string[] {
  if (APP_ENV !== "development") {
    return [getApiBaseUrl()];
  }
  const metroHost = extractMetroHost();
  const isTunnel = metroHost ? /exp\.direct|ngrok|loca\.lt/i.test(metroHost) : false;
  const metroCandidate =
    metroHost && !isTunnel && metroHost !== "localhost" && metroHost !== "127.0.0.1"
      ? `http://${metroHost}:8000/api/v1`
      : "";

  const rawList = [
    runtimeApiOverride,
    getApiBaseUrl(),
    metroCandidate,
    ENV_DEV_LAN_API_URL ? ENV_DEV_LAN_API_URL.replace(/\/+$/, "") : "",
    "http://10.0.2.2:8000/api/v1",
    "http://127.0.0.1:8000/api/v1",
    "http://localhost:8000/api/v1",
  ];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const item of rawList) {
    const clean = (item || "").trim().replace(/\/+$/, "");
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      unique.push(clean);
    }
  }
  return unique;
}

export const CONFIG = {
  APP_ENV,
  ENV_API_URL,
  DEV_LAN_API_URL: ENV_DEV_LAN_API_URL,
  REQUEST_TIMEOUT_MS: APP_ENV === "production" || APP_ENV === "staging" ? 30000 : 12000,
  HEALTH_TIMEOUT_MS: APP_ENV === "production" || APP_ENV === "staging" ? 35000 : 2500,
  UPLOAD_TIMEOUT_MS: 45000,
  MAX_RETRIES: 2,
};
