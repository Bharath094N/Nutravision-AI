import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import axios from "axios";
import * as SecureStore from "expo-secure-store";
import React from "react";
import LoginScreen from "@/app/(auth)/login";
import { checkBackendHealth, clearPublicGetCache, resolveBackendMediaUrl, http } from "@/services/api";
import { tokenStorage } from "@/services/secureStorage";
import { useAuthStore } from "@/store/authStore";
import { useOfflineStore } from "@/store/offlineStore";

describe("NutriVision AI Mobile Security, Offline Auth & Cross-User Isolation", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    clearPublicGetCache();
    await tokenStorage.setRememberSession(true);
    await tokenStorage.clearAll();
    await useOfflineStore.getState().resetStoreForLogout();
    useAuthStore.setState({ user: null, status: "logged_out", hydrating: false, errorMessage: null });
  });

  test("offline startup preserves session and tokens on network error instead of logging out", async () => {
    const sampleUser = {
      id: "user-offline-1",
      email: "offline@nutrivision.app",
      full_name: "Offline User",
      role: "user",
      account_status: "active",
      is_verified: true,
    };
    await tokenStorage.saveTokens("acc-token-123", "ref-token-123");
    await tokenStorage.saveUserSummary(JSON.stringify(sampleUser));

    const getSpy = jest.spyOn(http, "get").mockRejectedValueOnce(new Error("Network Error"));

    await useAuthStore.getState().hydrateSession();

    expect(useAuthStore.getState().status).toBe("authenticated");
    expect(useAuthStore.getState().user?.email).toBe("offline@nutrivision.app");
    expect(await tokenStorage.getAccessToken()).toBe("acc-token-123");
    expect(await tokenStorage.getRefreshToken()).toBe("ref-token-123");
    getSpy.mockRestore();
  });

  test("cross-user switch and logout completely scrub offline cache and queued actions", async () => {
    await useOfflineStore.getState().setActiveUser("user-A");
    await useOfflineStore.getState().enqueueAction({
      type: "log_water",
      endpoint: "/water",
      payload: { amount_ml: 350, date_str: "2026-12-17" },
      label: "Water 350ml",
    });
    await useOfflineStore.getState().saveDailyCache({ date: "2026-12-17" } as never);
    expect(useOfflineStore.getState().pendingActions).toHaveLength(1);
    expect(useOfflineStore.getState().cachedDaily).not.toBeNull();

    // Switching directly to User B must wipe User A's cache & queue
    await useOfflineStore.getState().setActiveUser("user-B");
    expect(useOfflineStore.getState().activeUserId).toBe("user-B");
    expect(useOfflineStore.getState().pendingActions).toHaveLength(0);
    expect(useOfflineStore.getState().cachedDaily).toBeNull();

    // Queueing User B action then logging out scrubs SecureStore & AsyncStorage
    await useOfflineStore.getState().enqueueAction({
      type: "log_water",
      endpoint: "/water",
      payload: { amount_ml: 250, date_str: "2026-12-17" },
      label: "Water 250ml",
    });
    const postSpy = jest.spyOn(http, "post").mockResolvedValueOnce({ data: { message: "Logged out" } } as never);
    await tokenStorage.saveTokens("acc-b", "ref-b");
    await useAuthStore.getState().logout();

    expect(useAuthStore.getState().status).toBe("logged_out");
    expect(useOfflineStore.getState().pendingActions).toHaveLength(0);
    expect(await AsyncStorage.getItem("nv_offline_action_queue_v1")).toBeNull();
    expect(SecureStore.deleteItemAsync).toHaveBeenCalled();
    postSpy.mockRestore();
  });

  test("complete_workout_day offline action replays session start and completion cleanly", async () => {
    await useOfflineStore.getState().setActiveUser("user-workout-1");
    await useOfflineStore.getState().enqueueAction({
      type: "complete_workout_day",
      endpoint: "/fitness/sessions/start",
      payload: { day_of_week: "monday", date_str: "2026-12-17", duration_min: 30, notes: "Offline workout" },
      label: "Complete Monday workout",
    });

    const requestSpy = jest
      .spyOn(http, "request")
      .mockResolvedValueOnce({ data: { session: { id: "sess-99" } } } as never)
      .mockResolvedValueOnce({ data: { message: "Completed" } } as never);

    const res = await useOfflineStore.getState().flushQueue("user-workout-1");
    expect(res.synced).toBe(1);
    expect(res.failed).toBe(0);
    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(requestSpy.mock.calls[0]?.[0]?.url).toBe("/fitness/sessions/start");
    expect(requestSpy.mock.calls[1]?.[0]?.url).toBe("/fitness/sessions/sess-99/complete");
    requestSpy.mockRestore();
  });

  test("resolveBackendMediaUrl avoids /api/v1 duplication and flags external URLs", () => {
    const rel = resolveBackendMediaUrl("/api/v1/foods/abc/image");
    expect(rel.isExternal).toBe(false);
    expect(rel.url).not.toContain("/api/v1/api/v1");
    expect(rel.url.endsWith("/api/v1/foods/abc/image")).toBe(true);

    const ext = resolveBackendMediaUrl("https://cdn.example.com/food.jpg");
    expect(ext.isExternal).toBe(true);
    expect(ext.url).toBe("https://cdn.example.com/food.jpg");
  });

  test("production config enforces HTTPS and development preserves explicit 127.0.0.1 for ADB reverse", () => {
    const prevEnv = process.env.EXPO_PUBLIC_APP_ENV;
    const prevUrl = process.env.EXPO_PUBLIC_API_URL;
    try {
      jest.isolateModules(() => {
        process.env.EXPO_PUBLIC_APP_ENV = "production";
        process.env.EXPO_PUBLIC_API_URL = "http://api.nutrivision.ai/api/v1";
        const cfg = require("@/constants/config");
        expect(cfg.validateBackendUrl("http://192.168.1.5:8000/api/v1").valid).toBe(false);
        expect(cfg.validateBackendUrl("https://api.nutrivision.ai/api/v1").valid).toBe(true);
        expect(() => cfg.getApiBaseUrl()).toThrow(/HTTPS/i);
      });

      jest.isolateModules(() => {
        process.env.EXPO_PUBLIC_APP_ENV = "production";
        process.env.EXPO_PUBLIC_API_URL = "https://api.nutrivision.ai/api/v1";
        const cfg = require("@/constants/config");
        expect(cfg.CONFIG.REQUEST_TIMEOUT_MS).toBeGreaterThanOrEqual(30000);
        expect(cfg.CONFIG.HEALTH_TIMEOUT_MS).toBeGreaterThanOrEqual(30000);
      });

      jest.isolateModules(() => {
        process.env.EXPO_PUBLIC_APP_ENV = "development";
        process.env.EXPO_PUBLIC_API_URL = "http://127.0.0.1:8000/api/v1";
        const cfg = require("@/constants/config");
        expect(cfg.getApiBaseUrl()).toBe("http://127.0.0.1:8000/api/v1");
      });
    } finally {
      process.env.EXPO_PUBLIC_APP_ENV = prevEnv;
      process.env.EXPO_PUBLIC_API_URL = prevUrl;
    }
  });

  test("HTTPS cloud health failure reports cloud wake-up guidance instead of local firewall text", async () => {
    const getSpy = jest.spyOn(axios, "get").mockRejectedValueOnce(new Error("timeout of 35000ms exceeded"));
    const probe = await checkBackendHealth("https://nutrivision-api.onrender.com/api/v1", 35000);
    expect(probe.ok).toBe(false);
    expect(probe.message).toMatch(/free cloud hosting/i);
    expect(probe.message).not.toMatch(/Windows Firewall/i);
    getSpy.mockRestore();
  });

  test("same-page Sign In and Create Account tabs toggle cleanly and validate weak passwords", async () => {
    const { getByTestId, getByPlaceholderText, findByText, queryByTestId } = await render(<LoginScreen />);

    expect(getByTestId("login-submit-btn")).toBeTruthy();
    await fireEvent.changeText(getByPlaceholderText("you@example.com"), "client@nutrivision.ai");

    await fireEvent.press(getByTestId("auth-tab-register"));
    expect(await findByText("Create Your Account")).toBeTruthy();
    expect(getByTestId("register-submit-btn")).toBeTruthy();
    expect(queryByTestId("login-submit-btn")).toBeNull();
    // Shared email persists smoothly across in-place tab switch
    expect(getByPlaceholderText("you@example.com").props.value).toBe("client@nutrivision.ai");

    await fireEvent.changeText(getByPlaceholderText("Aarav Sharma"), "Bharath");
    await fireEvent.changeText(getByPlaceholderText("Min 8 chars, letters + numbers"), "password123");
    await fireEvent.changeText(getByPlaceholderText("Repeat password"), "password123");
    expect(await findByText(/Common passwords are blocked/i)).toBeTruthy();

    await fireEvent.press(getByTestId("register-toggle-password"));
    await fireEvent(getByTestId("register-terms-switch"), "valueChange", true);
    await fireEvent.press(getByTestId("register-submit-btn"));
    expect(await findByText(/common passwords are not permitted/i)).toBeTruthy();

    await fireEvent.press(getByTestId("auth-tab-login"));
    expect(await findByText("Welcome Back")).toBeTruthy();
    expect(getByTestId("login-submit-btn")).toBeTruthy();
  });

  test("logout(true) sends all_devices=true for global revocation", async () => {
    const reqSpy = jest.spyOn(http, "request").mockResolvedValueOnce({ data: { message: "Revoked all" } } as never);
    await tokenStorage.saveTokens("acc-all-1", "ref-all-1");
    await useAuthStore.getState().logout(true);

    await waitFor(() => {
      expect(reqSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "/auth/logout",
          method: "POST",
          data: expect.objectContaining({ all_devices: true }),
        })
      );
    });
    expect(useAuthStore.getState().status).toBe("logged_out");
    expect(await tokenStorage.getAccessToken()).toBeNull();
    reqSpy.mockRestore();
  });
});
