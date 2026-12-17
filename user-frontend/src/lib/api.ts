const CONFIGURED_API = (process.env.NEXT_PUBLIC_API_URL || "").trim().replace(/\/$/, "");
const DEFAULT_TIMEOUT_MS = 15000;
const UPLOAD_TIMEOUT_MS = 45000;

let cachedCsrfToken = "";
let inflightRefreshPromise: Promise<boolean> | null = null;

export function setCsrfTokenCache(token: string) {
  cachedCsrfToken = token;
}

export function getApiBaseUrl(): string {
  if (typeof window === "undefined") {
    return CONFIGURED_API || "http://localhost:8000/api/v1";
  }
  const winHost = window.location.hostname;
  const isBrowserLocal = winHost === "localhost" || winHost === "127.0.0.1";

  if (!CONFIGURED_API) {
    return isBrowserLocal ? `http://${winHost}:8000/api/v1` : "/api/v1";
  }
  if (CONFIGURED_API.startsWith("/")) {
    return CONFIGURED_API;
  }
  try {
    const parsed = new URL(CONFIGURED_API);
    if ((parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") && isBrowserLocal) {
      parsed.hostname = winHost;
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return CONFIGURED_API;
  }
}

function readCookie(name: string): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(new RegExp(`(^| )${name}=([^;]+)`));
  return match ? decodeURIComponent(match[2]) : "";
}

export class ApiError extends Error {
  status: number;
  detail: string;
  isNetworkError: boolean;
  isOffline: boolean;
  constructor(status: number, detail: string, opts?: { isNetworkError?: boolean; isOffline?: boolean }) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.isNetworkError = Boolean(opts?.isNetworkError);
    this.isOffline = Boolean(opts?.isOffline);
  }
}

export function formatApiErrorDetail(data: unknown, status: number): string {
  if (typeof data === "object" && data !== null && "detail" in data) {
    const rawDetail = (data as { detail: unknown }).detail;
    if (typeof rawDetail === "string" && rawDetail.trim()) return rawDetail;
    if (Array.isArray(rawDetail)) {
      const msgs = rawDetail
        .map((item) => {
          if (typeof item === "string") return item;
          if (typeof item === "object" && item !== null && "msg" in item) {
            const loc = Array.isArray((item as { loc?: unknown[] }).loc)
              ? (item as { loc: unknown[] }).loc.filter((part) => part !== "body").join(".")
              : "";
            const msg = String((item as { msg: unknown }).msg);
            return loc ? `${loc}: ${msg}` : msg;
          }
          return JSON.stringify(item);
        })
        .filter(Boolean);
      if (msgs.length) return msgs.join(" · ");
    }
  }
  return `Request failed (${status})`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError(0, "Request timed out while waiting for the NutriVision server.", {
        isNetworkError: true,
        isOffline: offline,
      });
    }
    throw new ApiError(
      0,
      offline
        ? "You appear to be offline. Reconnect to the internet and try again."
        : "Cannot connect to NutriVision server. Please try again in a moment.",
      { isNetworkError: true, isOffline: offline }
    );
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

async function refreshUserSessionLocked(baseUrl: string): Promise<boolean> {
  if (inflightRefreshPromise) return inflightRefreshPromise;
  inflightRefreshPromise = (async () => {
    try {
      const headers = new Headers({ "Content-Type": "application/json" });
      const csrf = readCookie("nv_user_csrf") || cachedCsrfToken;
      if (csrf) headers.set("X-CSRF-Token", csrf);

      const refreshRes = await fetchWithTimeout(
        `${baseUrl}/auth/refresh`,
        {
          method: "POST",
          headers,
          credentials: "include",
        },
        DEFAULT_TIMEOUT_MS
      );
      if (refreshRes.ok) {
        const refreshData = await refreshRes.json().catch(() => null);
        if (refreshData?.csrf_token) setCsrfTokenCache(refreshData.csrf_token);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      inflightRefreshPromise = null;
    }
  })();
  return inflightRefreshPromise;
}

async function rawFetch(
  path: string,
  options: RequestInit = {},
  retryRefresh = true,
  transientRetriesLeft = 1
): Promise<Response> {
  const baseUrl = getApiBaseUrl();
  const url = path.startsWith("http") ? path : `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  const method = (options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers || {});
  const isMultipart = typeof FormData !== "undefined" && options.body instanceof FormData;

  if (!isMultipart && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    const csrf = readCookie("nv_user_csrf") || cachedCsrfToken;
    if (csrf) {
      headers.set("X-CSRF-Token", csrf);
    }
  }

  const timeoutMs = isMultipart ? UPLOAD_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
  let res: Response;
  try {
    res = await fetchWithTimeout(
      url,
      {
        ...options,
        headers,
        credentials: "include",
      },
      timeoutMs
    );
  } catch (err) {
    if (method === "GET" && transientRetriesLeft > 0) {
      await new Promise((r) => setTimeout(r, 350));
      return rawFetch(path, options, retryRefresh, transientRetriesLeft - 1);
    }
    throw err;
  }

  if ([502, 503, 504].includes(res.status) && method === "GET" && transientRetriesLeft > 0) {
    await new Promise((r) => setTimeout(r, 400));
    return rawFetch(path, options, retryRefresh, transientRetriesLeft - 1);
  }

  if (
    res.status === 401 &&
    retryRefresh &&
    !path.includes("/auth/login") &&
    !path.includes("/auth/register") &&
    !path.includes("/auth/refresh")
  ) {
    const refreshed = await refreshUserSessionLocked(baseUrl);
    if (refreshed) {
      return rawFetch(path, options, false, transientRetriesLeft);
    }
  }

  return res;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await rawFetch(path, options);
  const contentType = res.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await res.json().catch(() => ({}))
    : await res.text();

  if (!res.ok) {
    throw new ApiError(res.status, formatApiErrorDetail(data, res.status));
  }
  return data as T;
}

export function getPrivateImageUrl(imageId: string): string {
  return `${getApiBaseUrl()}/scans/images/${imageId}`;
}

export function getPrivateCropUrl(imageId: string, bbox: number[]): string {
  const [ymin = 0.1, xmin = 0.1, ymax = 0.9, xmax = 0.9] = bbox;
  return `${getApiBaseUrl()}/scans/images/${imageId}/crop?ymin=${ymin}&xmin=${xmin}&ymax=${ymax}&xmax=${xmax}`;
}

export function getFitnessMediaUrl(mediaId: string): string {
  return `${getApiBaseUrl()}/fitness/media/${mediaId}`;
}
