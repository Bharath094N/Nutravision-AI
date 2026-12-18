import { create } from "zustand";
import { CONFIG } from "@/constants/config";
import {
  apiRequest,
  ApiClientError,
  clearPublicGetCache,
  refreshSessionToken,
  setOnSessionExpired,
} from "@/services/api";
import { tokenStorage } from "@/services/secureStorage";
import { useOfflineStore } from "@/store/offlineStore";
import type { AuthSessionResponse, UserSummary } from "@/types/api";

export type AuthStatus =
  | "initializing"
  | "logged_out"
  | "logging_in"
  | "registering"
  | "refreshing"
  | "authenticated"
  | "error";

let queryCacheClearListener: (() => void) | null = null;
export function registerQueryCacheClear(cb: (() => void) | null): void {
  queryCacheClearListener = cb;
}

interface LoginCredentials {
  email: string;
  password: string;
  rememberSession?: boolean;
}

interface RegisterPayload {
  full_name: string;
  email: string;
  password: string;
  phone?: string;
  accepted_terms: boolean;
}

interface AuthState {
  user: UserSummary | null;
  status: AuthStatus;
  hydrating: boolean;
  errorMessage: string | null;
  setSession: (payload: AuthSessionResponse) => Promise<void>;
  setUser: (user: UserSummary | null) => void;
  clearError: () => void;
  loginWithPassword: (creds: LoginCredentials) => Promise<UserSummary>;
  registerAccount: (payload: RegisterPayload) => Promise<UserSummary>;
  hydrateSession: () => Promise<void>;
  logout: (allDevices?: boolean) => Promise<void>;
}

async function clearClientSessionState(): Promise<void> {
  await tokenStorage.clearAll();
  clearPublicGetCache();
  await useOfflineStore.getState().resetStoreForLogout();
  if (queryCacheClearListener) {
    try {
      queryCacheClearListener();
    } catch {
      // ignore query cleanup failures
    }
  }
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  status: "initializing",
  hydrating: true,
  errorMessage: null,

  clearError: () => set({ errorMessage: null }),

  setSession: async (payload) => {
    if (payload.user.role !== "user") {
      await clearClientSessionState();
      set({
        user: null,
        status: "error",
        hydrating: false,
        errorMessage: "Admin accounts must access the dedicated Admin Web Portal.",
      });
      throw new Error("Admin accounts must access the dedicated Admin Web Portal.");
    }
    if (!payload.access_token || !payload.refresh_token) {
      await clearClientSessionState();
      set({
        user: null,
        status: "error",
        hydrating: false,
        errorMessage: "Authentication tokens missing from server response.",
      });
      throw new Error("Authentication tokens missing from server response.");
    }
    await useOfflineStore.getState().setActiveUser(payload.user.id);
    await tokenStorage.saveTokens(
      payload.access_token,
      payload.refresh_token,
      payload.csrf_token
    );
    await tokenStorage.saveUserSummary(JSON.stringify(payload.user));
    set({
      user: payload.user,
      status: "authenticated",
      hydrating: false,
      errorMessage: null,
    });
  },

  setUser: (user) => {
    if (user) {
      void tokenStorage.saveUserSummary(JSON.stringify(user));
    }
    set((prev) => ({
      user,
      status: user ? "authenticated" : prev.status === "initializing" ? "initializing" : "logged_out",
    }));
  },

  loginWithPassword: async ({ email, password, rememberSession = true }) => {
    let completed = false;
    set({ status: "logging_in", errorMessage: null });
    try {
      await tokenStorage.setRememberSession(rememberSession);
      const res = await apiRequest<AuthSessionResponse>("/auth/login", {
        method: "POST",
        timeout: CONFIG.APP_ENV === "development" ? 15000 : 45000,
        data: { email: email.trim().toLowerCase(), password },
      });
      if (res.user.role !== "user") {
        await clearClientSessionState();
        throw new Error("Admin accounts must access the dedicated Admin Web Portal.");
      }
      if (!res.access_token || !res.refresh_token) {
        throw new Error("Mobile Bearer tokens missing in login response.");
      }
      clearPublicGetCache();
      await useOfflineStore.getState().setActiveUser(res.user.id);
      await tokenStorage.saveTokens(res.access_token, res.refresh_token, res.csrf_token);
      await tokenStorage.saveUserSummary(JSON.stringify(res.user));
      set({
        user: res.user,
        status: "authenticated",
        hydrating: false,
        errorMessage: null,
      });
      completed = true;
      return res.user;
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.detail
          : err instanceof Error
          ? err.message
          : "Sign in failed. Please check your credentials.";
      set({ user: null, status: "error", hydrating: false, errorMessage: msg });
      throw new Error(msg);
    } finally {
      if (!completed) {
        set((prev) => (prev.status === "logging_in" ? { status: "error", hydrating: false } : prev));
      }
    }
  },

  registerAccount: async ({ full_name, email, password, phone, accepted_terms }) => {
    let completed = false;
    set({ status: "registering", errorMessage: null });
    try {
      await tokenStorage.setRememberSession(true);
      const res = await apiRequest<AuthSessionResponse>("/auth/register", {
        method: "POST",
        timeout: CONFIG.APP_ENV === "development" ? 15000 : 45000,
        data: {
          full_name: full_name.trim(),
          email: email.trim().toLowerCase(),
          password,
          phone: phone?.trim() || undefined,
          accepted_terms,
        },
      });
      if (res.user.role !== "user") {
        await clearClientSessionState();
        throw new Error("Only user accounts are allowed on mobile.");
      }
      if (!res.access_token || !res.refresh_token) {
        throw new Error("Mobile Bearer tokens missing in registration response.");
      }
      clearPublicGetCache();
      await useOfflineStore.getState().setActiveUser(res.user.id);
      await tokenStorage.saveTokens(res.access_token, res.refresh_token, res.csrf_token);
      await tokenStorage.saveUserSummary(JSON.stringify(res.user));
      set({
        user: res.user,
        status: "authenticated",
        hydrating: false,
        errorMessage: null,
      });
      completed = true;
      return res.user;
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.detail
          : err instanceof Error
          ? err.message
          : "Registration failed.";
      set({ user: null, status: "error", hydrating: false, errorMessage: msg });
      throw new Error(msg);
    } finally {
      if (!completed) {
        set((prev) => (prev.status === "registering" ? { status: "error", hydrating: false } : prev));
      }
    }
  },

  hydrateSession: async () => {
    set({ hydrating: true, status: "initializing", errorMessage: null });
    try {
      const remember = await tokenStorage.getRememberSession();
      if (!remember) {
        await clearClientSessionState();
        set({ user: null, status: "logged_out", hydrating: false });
        return;
      }

      let accessToken = await tokenStorage.getAccessToken();
      const refreshToken = await tokenStorage.getRefreshToken();

      if (!accessToken && !refreshToken) {
        set({ user: null, status: "logged_out", hydrating: false });
        return;
      }

      if (!accessToken && refreshToken) {
        set({ status: "refreshing" });
        accessToken = await refreshSessionToken();
        if (!accessToken) {
          // Only keep offline fallback if cached summary exists and store was not explicitly wiped
          const stillHasRefresh = await tokenStorage.getRefreshToken();
          const savedSummary = stillHasRefresh ? await tokenStorage.getUserSummary() : null;
          if (savedSummary) {
            try {
              const parsed = JSON.parse(savedSummary) as UserSummary;
              if (parsed?.role === "user") {
                await useOfflineStore.getState().setActiveUser(parsed.id);
                set({ user: parsed, status: "authenticated", hydrating: false, errorMessage: null });
                return;
              }
            } catch {
              // invalid summary -> continue to clear
            }
          }
          await clearClientSessionState();
          set({ user: null, status: "logged_out", hydrating: false });
          return;
        }
      }

      const res = await apiRequest<AuthSessionResponse>("/auth/me");
      if (res.user?.role !== "user") {
        await clearClientSessionState();
        set({ user: null, status: "logged_out", hydrating: false });
        return;
      }
      await useOfflineStore.getState().setActiveUser(res.user.id);
      await tokenStorage.saveUserSummary(JSON.stringify(res.user));
      set({
        user: res.user,
        status: "authenticated",
        hydrating: false,
        errorMessage: null,
      });
    } catch (err) {
      const isAuthFailure =
        err instanceof ApiClientError && (err.status === 401 || err.status === 403);
      if (!isAuthFailure) {
        const savedSummary = await tokenStorage.getUserSummary();
        if (savedSummary) {
          try {
            const parsed = JSON.parse(savedSummary) as UserSummary;
            if (parsed?.role === "user") {
              await useOfflineStore.getState().setActiveUser(parsed.id);
              set({
                user: parsed,
                status: "authenticated",
                hydrating: false,
                errorMessage: null,
              });
              return;
            }
          } catch {
            // fall through to clear
          }
        }
      }
      await clearClientSessionState();
      set({ user: null, status: "logged_out", hydrating: false });
    }
  },

  logout: async (allDevices = false) => {
    const refreshToken = await tokenStorage.getRefreshToken();
    const logoutPayload: Record<string, unknown> = refreshToken ? { refresh_token: refreshToken } : {};
    if (allDevices) {
      logoutPayload.all_devices = true;
    }
    try {
      await apiRequest("/auth/logout", {
        method: "POST",
        data: logoutPayload,
      });
    } catch {
      // Clear local credentials cleanly even offline or if token already expired
    }
    await clearClientSessionState();
    set({ user: null, status: "logged_out", hydrating: false, errorMessage: null });
  },
}));

setOnSessionExpired(() => {
  void useOfflineStore.getState().resetStoreForLogout();
  clearPublicGetCache();
  if (queryCacheClearListener) {
    try {
      queryCacheClearListener();
    } catch {
      // ignore
    }
  }
  useAuthStore.setState({
    user: null,
    status: "logged_out",
    hydrating: false,
    errorMessage: "Your session expired. Please sign in again.",
  });
});
