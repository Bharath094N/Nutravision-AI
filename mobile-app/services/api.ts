import { Platform } from "react-native";
import axios, { AxiosError, AxiosHeaders, AxiosRequestConfig } from "axios";
import * as ImageManipulator from "expo-image-manipulator";
import {
  CONFIG,
  getApiBaseUrl,
  getBackendHealthUrl,
  getDevCandidateUrls,
  getRuntimeApiOverride,
  setRuntimeApiOverride,
} from "@/constants/config";
import type { AuthSessionResponse } from "@/types/api";
import { tokenStorage } from "./secureStorage";

export class ApiClientError extends Error {
  status: number;
  detail: string;
  isNetworkError: boolean;

  constructor(status: number, detail: string, isNetworkError = false) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.isNetworkError = isNetworkError;
  }
}

export interface HealthProbeResult {
  ok: boolean;
  database?: string;
  latencyMs?: number;
  message: string;
  url: string;
  apiBaseUrl: string;
}

let sessionExpiredListener: (() => void) | null = null;
export function setOnSessionExpired(cb: (() => void) | null) {
  sessionExpiredListener = cb;
}

function explainConnectionFailure(target: string, rawMsg?: string): string {
  const isEmulatorAlias = target.includes("10.0.2.2");
  if (isEmulatorAlias) {
    return (
      `Cannot reach NutriVision server (${target}). Emulator alias 10.0.2.2 only works inside Android Studio Emulator. ` +
      `On a physical phone, run "adb reverse tcp:8000 tcp:8000" (use 127.0.0.1) or configure your PC's Wi-Fi LAN IP.`
    );
  }
  const suffix = rawMsg ? ` [${rawMsg}]` : "";
  if (target.startsWith("https://") || CONFIG.APP_ENV === "production") {
    return (
      `Cannot reach NutriVision cloud server (${target}). Check your mobile data or Wi-Fi connection; ` +
      `if the backend uses free cloud hosting, wait 30–60 seconds while the server wakes up and try again.${suffix}`
    );
  }
  return (
    `Cannot reach NutriVision server (${target}). Verify FastAPI is running on 0.0.0.0:8000, ` +
    `your phone shares the same Wi-Fi, and Windows Firewall permits TCP port 8000.${suffix}`
  );
}

function extractApiErrorDetail(error: AxiosError<{ detail?: unknown }>, baseURL?: string): string {
  const rawDetail = error.response?.data?.detail;
  if (typeof rawDetail === "string" && rawDetail.trim()) {
    return rawDetail.trim();
  }
  if (Array.isArray(rawDetail) && rawDetail.length > 0) {
    const msgs = rawDetail
      .map((entry) => {
        if (typeof entry === "string") return entry;
        if (entry && typeof entry === "object" && "msg" in entry) {
          const rawMsg = String((entry as { msg?: unknown }).msg || "");
          return rawMsg.replace(/^Value error,\s*/i, "");
        }
        return "";
      })
      .filter(Boolean);
    if (msgs.length > 0) return msgs.join("\n");
  }
  if (!error.response) {
    const target = baseURL || getApiBaseUrl();
    if (error.code === "ERR_CANCELED" || error.code === "ECONNABORTED") {
      return `Connection timed out (${target}). ${explainConnectionFailure(target)}`;
    }
    return explainConnectionFailure(target, error.message);
  }
  return error.message || "Request failed. Please try again.";
}

function attachAbortTimeout(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onExtAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExtAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExtAbort);
      }
    },
  };
}

// Singleton HTTP client with connection reuse semantics
export const http = axios.create({
  timeout: CONFIG.REQUEST_TIMEOUT_MS,
  headers: {
    ...(Platform.OS !== "web" ? { "X-Client-Type": "mobile" } : {}),
    Accept: "application/json",
  },
});

// Lightweight short-lived GET cache ONLY for non-private catalog endpoints
const PUBLIC_CACHE_TTL_MS = 30_000;
const PUBLIC_CACHE_PREFIXES = ["/foods", "/recipes", "/fitness/exercises"];
const publicGetCache = new Map<string, { expiresAt: number; data: unknown }>();
const inflightGetRequests = new Map<string, Promise<unknown>>();

export function clearPublicGetCache(): void {
  publicGetCache.clear();
  inflightGetRequests.clear();
}

export function resolveBackendMediaUrl(rawPath: string): { url: string; isExternal: boolean } {
  const base = getApiBaseUrl().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(rawPath)) {
    try {
      const targetOrigin = new URL(rawPath).origin;
      const apiOrigin = new URL(base).origin;
      return { url: rawPath, isExternal: targetOrigin !== apiOrigin };
    } catch {
      return { url: rawPath, isExternal: true };
    }
  }
  const cleanRel = rawPath.startsWith("/api/v1/")
    ? rawPath.replace(/^\/api\/v1/, "")
    : rawPath.startsWith("/")
    ? rawPath
    : `/${rawPath}`;
  return { url: `${base}${cleanRel}`, isExternal: false };
}

function isPublicCacheableGet(url: string, method: string): boolean {
  if (method !== "GET") return false;
  return PUBLIC_CACHE_PREFIXES.some((p) => url.startsWith(p));
}

http.interceptors.request.use(async (config) => {
  config.baseURL = config.baseURL || getApiBaseUrl();
  const headers = AxiosHeaders.from(config.headers);
  const reqUrl = String(config.url || "");
  let sendBearer = true;
  if (/^https?:\/\//i.test(reqUrl)) {
    try {
      sendBearer = new URL(reqUrl).origin === new URL(config.baseURL).origin;
    } catch {
      sendBearer = false;
    }
  }
  if (sendBearer) {
    const accessToken = await tokenStorage.getAccessToken();
    if (accessToken && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${accessToken}`);
    }
    if (Platform.OS !== "web") {
      headers.set("X-Client-Type", "mobile");
    }
  }
  config.headers = headers;
  return config;
});

let refreshPromise: Promise<{ token: string | null; authRejected: boolean }> | null = null;
let lastRotatedToken: string | null = null;
let lastRotatedAt = 0;

export async function refreshSessionToken(): Promise<string | null> {
  const res = await refreshSessionTokenDetailed();
  return res.token;
}

async function refreshSessionTokenDetailed(): Promise<{ token: string | null; authRejected: boolean }> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const { signal, cleanup } = attachAbortTimeout(CONFIG.REQUEST_TIMEOUT_MS);
    try {
      const refreshToken = await tokenStorage.getRefreshToken();
      if (!refreshToken) return { token: null, authRejected: true };

      const res = await axios.post<AuthSessionResponse>(
        `${getApiBaseUrl()}/auth/refresh`,
        { refresh_token: refreshToken },
        {
          headers: {
            ...(Platform.OS !== "web" ? { "X-Client-Type": "mobile" } : {}),
            "Content-Type": "application/json",
          },
          timeout: CONFIG.REQUEST_TIMEOUT_MS,
          signal,
        }
      );
      if (res.data?.access_token && res.data?.refresh_token) {
        await tokenStorage.saveTokens(
          res.data.access_token,
          res.data.refresh_token,
          res.data.csrf_token
        );
        lastRotatedToken = res.data.access_token;
        lastRotatedAt = Date.now();
        return { token: res.data.access_token, authRejected: false };
      }
      return { token: null, authRejected: true };
    } catch (err) {
      const st = axios.isAxiosError(err) ? err.response?.status ?? 0 : 0;
      return { token: null, authRejected: st === 401 || st === 403 };
    } finally {
      cleanup();
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

http.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ detail?: unknown }>) => {
    if (error instanceof ApiClientError) {
      throw error;
    }
    const original = error.config as
      | (AxiosRequestConfig & { _retryAuth?: boolean; _retryNet?: number; _retryDiscovered?: boolean })
      | undefined;
    const statusCode = error.response?.status ?? 0;

    if (
      statusCode === 401 &&
      original &&
      !original._retryAuth &&
      !String(original.url || "").includes("/auth/login") &&
      !String(original.url || "").includes("/auth/register") &&
      !String(original.url || "").includes("/auth/refresh") &&
      !String(original.url || "").includes("/auth/logout")
    ) {
      original._retryAuth = true;
      const sentHeaders = AxiosHeaders.from(original.headers as AxiosHeaders | undefined);
      const sentAuth = String(sentHeaders.get("Authorization") || "");
      const currentAccess = await tokenStorage.getAccessToken();
      let nextToken: string | null = null;
      let authRejected = false;

      if (
        lastRotatedToken &&
        currentAccess &&
        currentAccess === lastRotatedToken &&
        sentAuth !== `Bearer ${currentAccess}` &&
        Date.now() - lastRotatedAt < 4000
      ) {
        // Another concurrent request already rotated tokens moments ago; retry with the fresh token
        nextToken = currentAccess;
      } else {
        const refreshed = await refreshSessionTokenDetailed();
        nextToken = refreshed.token;
        authRejected = refreshed.authRejected;
      }

      if (nextToken) {
        sentHeaders.set("Authorization", `Bearer ${nextToken}`);
        if (Platform.OS !== "web") {
          sentHeaders.set("X-Client-Type", "mobile");
        }
        original.headers = sentHeaders;
        return http.request(original);
      }
      if (authRejected) {
        await tokenStorage.clearAll();
        if (sessionExpiredListener) sessionExpiredListener();
      }
    }

    if (
      !error.response &&
      original &&
      !original._retryDiscovered &&
      CONFIG.APP_ENV !== "production" &&
      process.env.NODE_ENV !== "test" &&
      !getRuntimeApiOverride()
    ) {
      original._retryDiscovered = true;
      const discovered = await autoDiscoverDevBackend();
      if (discovered.ok && discovered.apiBaseUrl && discovered.apiBaseUrl !== original.baseURL) {
        original.baseURL = discovered.apiBaseUrl;
        original.signal = undefined;
        return http.request(original);
      }
    }

    const method = String(original?.method || "GET").toUpperCase();
    const retryCount = original?._retryNet ?? 0;
    const transient =
      !error.response ||
      statusCode === 502 ||
      statusCode === 503 ||
      statusCode === 504 ||
      error.code === "ECONNABORTED";
    if (original && method === "GET" && transient && retryCount < CONFIG.MAX_RETRIES) {
      original._retryNet = retryCount + 1;
      original.signal = undefined;
      original.timeout = CONFIG.REQUEST_TIMEOUT_MS;
      await new Promise((r) => setTimeout(r, 300 * (retryCount + 1)));
      return http.request(original);
    }

    throw new ApiClientError(statusCode, extractApiErrorDetail(error, original?.baseURL), !error.response);
  }
);

export async function apiRequest<T>(url: string, options: AxiosRequestConfig = {}): Promise<T> {
  const method = String(options.method || "GET").toUpperCase();
  const paramsKey = options.params ? JSON.stringify(options.params) : "";
  const cacheKey = `${getApiBaseUrl()}|${url}|${paramsKey}`;

  if (isPublicCacheableGet(url, method)) {
    const cached = publicGetCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as T;
    }
  }

  if (method === "GET" && !options.signal && inflightGetRequests.has(cacheKey)) {
    return (await inflightGetRequests.get(cacheKey)) as T;
  }

  const run = async (): Promise<T> => {
    const timeoutMs = options.timeout ?? CONFIG.REQUEST_TIMEOUT_MS;
    const externalSig = options.signal as AbortSignal | undefined;
    const useAbort = process.env.NODE_ENV !== "test";
    const { signal, cleanup } = useAbort
      ? attachAbortTimeout(timeoutMs, externalSig)
      : { signal: externalSig, cleanup: () => {} };

    try {
      const res = await http.request<T>({
        url,
        timeout: timeoutMs,
        ...(signal ? { signal } : {}),
        ...options,
      });
      if (isPublicCacheableGet(url, method)) {
        publicGetCache.set(cacheKey, { expiresAt: Date.now() + PUBLIC_CACHE_TTL_MS, data: res.data });
      }
      return res.data;
    } finally {
      cleanup();
    }
  };

  if (method === "GET" && !options.signal) {
    const p = run().finally(() => {
      inflightGetRequests.delete(cacheKey);
    });
    inflightGetRequests.set(cacheKey, p);
    return p;
  }
  return run();
}

export async function checkBackendHealth(
  apiBaseUrl?: string,
  timeoutMs = CONFIG.HEALTH_TIMEOUT_MS
): Promise<HealthProbeResult> {
  const resolvedBase = (apiBaseUrl || getApiBaseUrl()).replace(/\/+$/, "");
  const healthUrl = getBackendHealthUrl(resolvedBase);
  const { signal, cleanup } = attachAbortTimeout(timeoutMs);
  const t0 = Date.now();
  try {
    const res = await axios.get<{ status: string; database: string; service?: string }>(healthUrl, {
      timeout: timeoutMs,
      signal,
    });
    const latencyMs = Math.max(1, Date.now() - t0);
    return {
      ok: res.data?.status === "ok",
      database: res.data?.database,
      latencyMs,
      message: `Connected (${res.data?.service || "NutriVision AI"}, DB: ${res.data?.database || "ok"}, ${latencyMs} ms)`,
      url: healthUrl,
      apiBaseUrl: resolvedBase,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    return {
      ok: false,
      message: explainConnectionFailure(resolvedBase, msg),
      url: healthUrl,
      apiBaseUrl: resolvedBase,
    };
  } finally {
    cleanup();
  }
}

let discoverPromise: Promise<HealthProbeResult> | null = null;

/**
 * Concurrently probes Emulator (10.0.2.2), USB adb-reverse (127.0.0.1), Expo Metro host,
 * and optional DEV LAN IP so discovery completes within ~2.0s even if firewall drops some targets.
 */
export async function autoDiscoverDevBackend(): Promise<HealthProbeResult> {
  if (discoverPromise) return discoverPromise;
  discoverPromise = (async () => {
    const savedOverride = getRuntimeApiOverride();
    const current = getApiBaseUrl();
    if (CONFIG.APP_ENV === "production") {
      return checkBackendHealth(current, CONFIG.HEALTH_TIMEOUT_MS);
    }

    // Preserve a user-saved URL whenever it is reachable; never clobber it with a faster race candidate.
    if (savedOverride) {
      const savedProbe = await checkBackendHealth(savedOverride, CONFIG.HEALTH_TIMEOUT_MS);
      if (savedProbe.ok) {
        return savedProbe;
      }
      return savedProbe;
    }

    const candidates = getDevCandidateUrls();
    const probePromises = candidates.map(async (candidate) => {
      const res = await checkBackendHealth(candidate, CONFIG.HEALTH_TIMEOUT_MS);
      if (!res.ok) {
        throw new Error(res.message);
      }
      return res;
    });

    try {
      const winner = await Promise.any(probePromises);
      if (winner.apiBaseUrl !== current) {
        await setRuntimeApiOverride(winner.apiBaseUrl).catch(() => {});
      }
      return winner;
    } catch {
      return checkBackendHealth(current, 1800);
    }
  })().finally(() => {
    discoverPromise = null;
  });
  return discoverPromise;
}

export async function compressFoodImage(
  uri: string
): Promise<{ uri: string; name: string; type: string }> {
  try {
    const result = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: 1280 } }],
      { compress: 0.82, format: ImageManipulator.SaveFormat.JPEG }
    );
    return {
      uri: result.uri,
      name: `meal-${Date.now()}.jpg`,
      type: "image/jpeg",
    };
  } catch {
    return {
      uri,
      name: `meal-${Date.now()}.jpg`,
      type: "image/jpeg",
    };
  }
}

export async function uploadMultipartScan<T>(
  endpoint: string,
  formData: FormData,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal
): Promise<T> {
  const { signal: combinedSignal, cleanup } = attachAbortTimeout(CONFIG.UPLOAD_TIMEOUT_MS, signal);
  try {
    const res = await http.post<T>(endpoint, formData, {
      timeout: CONFIG.UPLOAD_TIMEOUT_MS,
      signal: combinedSignal,
      headers: {
        ...(Platform.OS !== "web" ? { "Content-Type": "multipart/form-data", "X-Client-Type": "mobile" } : {}),
      },
      onUploadProgress: (evt) => {
        if (onProgress && evt.total) {
          onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
        }
      },
    });
    return res.data;
  } finally {
    cleanup();
  }
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(bytes: Uint8Array): string {
  let result = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    result += B64_CHARS[(triplet >> 18) & 0x3f];
    result += B64_CHARS[(triplet >> 12) & 0x3f];
    result += i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 0x3f] : "=";
    result += i + 2 < bytes.length ? B64_CHARS[triplet & 0x3f] : "=";
  }
  return result;
}

export async function fetchProtectedImageDataUri(relativeOrFullPath: string): Promise<string | null> {
  try {
    const { url, isExternal } = resolveBackendMediaUrl(relativeOrFullPath);
    const res = isExternal
      ? await axios.get<ArrayBuffer>(url, { responseType: "arraybuffer", timeout: CONFIG.REQUEST_TIMEOUT_MS })
      : await http.get<ArrayBuffer>(url, { responseType: "arraybuffer" });
    const bytes = new Uint8Array(res.data);
    const base64 = bytesToBase64(bytes);
    const mime = (res.headers["content-type"] as string) || "image/jpeg";
    return `data:${mime};base64,${base64}`;
  } catch {
    return null;
  }
}
