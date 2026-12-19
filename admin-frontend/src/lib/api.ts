const CONFIGURED_API = (process.env.NEXT_PUBLIC_API_URL || "").trim().replace(/\/$/, "");
const DEFAULT_TIMEOUT_MS = 50000;
const UPLOAD_TIMEOUT_MS = 65000;

let cachedAdminCsrf = "";
let inflightAdminRefresh: Promise<boolean> | null = null;

export function setAdminCsrfCache(token: string) {
  cachedAdminCsrf = token;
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

export function formatAdminErrorDetail(data: unknown, status: number): string {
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
  return `Admin request failed (${status})`;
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
      throw new ApiError(0, "Admin API request timed out while waiting for the server.", {
        isNetworkError: true,
        isOffline: offline,
      });
    }
    throw new ApiError(
      0,
      offline
        ? "Offline detected. Check network connectivity and retry."
        : "Cannot reach NutriVision Admin API. Please retry.",
      { isNetworkError: true, isOffline: offline }
    );
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

async function refreshAdminSessionLocked(baseUrl: string): Promise<boolean> {
  if (inflightAdminRefresh) return inflightAdminRefresh;
  inflightAdminRefresh = (async () => {
    try {
      const headers = new Headers({ "Content-Type": "application/json" });
      const csrf = readCookie("nv_admin_csrf") || cachedAdminCsrf;
      if (csrf) headers.set("X-CSRF-Token", csrf);

      const refreshRes = await fetchWithTimeout(
        `${baseUrl}/admin/auth/refresh`,
        {
          method: "POST",
          headers,
          credentials: "include",
        },
        DEFAULT_TIMEOUT_MS
      );
      if (refreshRes.ok) {
        const data = await refreshRes.json().catch(() => null);
        if (data?.csrf_token) setAdminCsrfCache(data.csrf_token);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      inflightAdminRefresh = null;
    }
  })();
  return inflightAdminRefresh;
}

async function rawAdminFetch(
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
    const csrf = readCookie("nv_admin_csrf") || cachedAdminCsrf;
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
      return rawAdminFetch(path, options, retryRefresh, transientRetriesLeft - 1);
    }
    throw err;
  }

  if ([502, 503, 504].includes(res.status) && method === "GET" && transientRetriesLeft > 0) {
    await new Promise((r) => setTimeout(r, 400));
    return rawAdminFetch(path, options, retryRefresh, transientRetriesLeft - 1);
  }

  if (
    res.status === 401 &&
    retryRefresh &&
    !path.includes("/admin/auth/login") &&
    !path.includes("/admin/auth/refresh")
  ) {
    const refreshed = await refreshAdminSessionLocked(baseUrl);
    if (refreshed) {
      return rawAdminFetch(path, options, false, transientRetriesLeft);
    }
  }

  return res;
}

export async function adminApiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await rawAdminFetch(path, options);
  const contentType = res.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await res.json().catch(() => ({}))
    : await res.text();

  if (!res.ok) {
    throw new ApiError(res.status, formatAdminErrorDetail(data, res.status));
  }
  return data as T;
}

export async function adminFetchBlob(path: string, options: RequestInit = {}): Promise<Blob> {
  const res = await rawAdminFetch(path, options);
  if (!res.ok) {
    const contentType = res.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await res.json().catch(() => ({}))
      : await res.text();
    throw new ApiError(res.status, formatAdminErrorDetail(data, res.status));
  }
  return res.blob();
}

export function getAdminWorkoutMediaContentUrl(mediaId: string): string {
  return `${getApiBaseUrl()}/admin/exercise-media/${mediaId}/content`;
}
