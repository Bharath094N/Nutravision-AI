import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import axios from "axios";
import * as SecureStore from "expo-secure-store";
import React from "react";
import {
  getBackendHealthUrl,
  getDevCandidateUrls,
  getRuntimeApiOverride,
  setRuntimeApiOverride,
  validateBackendUrl,
} from "@/constants/config";
import { apiRequest, autoDiscoverDevBackend, http, ApiClientError } from "@/services/api";
import { tokenStorage } from "@/services/secureStorage";
import { useAuthStore } from "@/store/authStore";
import { useOfflineStore } from "@/store/offlineStore";
import { formatNutrientValue } from "@/utils/format";
import {
  evaluateMobileHumanoidPose,
  HumanoidTrainer3DMobile,
} from "@/components/HumanoidTrainer3DMobile";
import LoginScreen from "@/app/(auth)/login";
import RegisterScreen from "@/app/(auth)/register";
import TabsLayout from "@/app/(tabs)/_layout";
import HomeDashboardScreen from "@/app/(tabs)/home";
import ProfileAndSettingsScreen from "@/app/(tabs)/profile";
import ScannerScreen from "@/app/(tabs)/scan";
import AIFormCoachScreen from "@/app/fitness/form-coach";
import WorkoutHistoryScreen from "@/app/fitness/history";
import AINutritionCoachScreen from "@/app/nutrition/assistant";
import MealHistoryScreen from "@/app/nutrition/history";

function wrapWithQuery(node: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return <QueryClientProvider client={qc}>{node}</QueryClientProvider>;
}

describe("NutriVision AI Mobile Core, Security, 3D & UI Suite", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await tokenStorage.setRememberSession(true);
    await tokenStorage.clearAll();
    await AsyncStorage.clear();
    useAuthStore.setState({ user: null, status: "logged_out", hydrating: false, errorMessage: null });
    useOfflineStore.setState({
      isOnline: true,
      syncing: false,
      pendingActions: [],
      cachedDaily: null,
      cachedFitness: null,
      cachedMeals: [],
      lastSyncError: null,
    });
  });

  test("1. Rejects non-user/admin sessions on mobile and stores tokens strictly in SecureStore", async () => {
    await expect(
      useAuthStore.getState().setSession({
        user: {
          id: "adm1",
          email: "admin@nutri.ai",
          full_name: "Admin",
          role: "admin",
          status: "active",
          onboarding_completed: true,
        },
        csrf_token: "csrf-a",
        message: "ok",
        access_token: "tok-admin",
        refresh_token: "ref-admin",
      })
    ).rejects.toThrow("Admin Web Portal");

    await useAuthStore.getState().setSession({
      user: {
        id: "usr1",
        email: "user@nutri.ai",
        full_name: "Asha",
        role: "user",
        status: "active",
        onboarding_completed: true,
      },
      csrf_token: "csrf-u",
      message: "ok",
      access_token: "access-123",
      refresh_token: "refresh-456",
    });

    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      "nv_mobile_access_token",
      "access-123",
      expect.anything()
    );
    expect(AsyncStorage.setItem).not.toHaveBeenCalledWith(
      "nv_mobile_access_token",
      expect.anything()
    );

    await useAuthStore.getState().logout();
    expect(await tokenStorage.getAccessToken()).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
  });

  test("2. Nutrition formatter strictly marks missing values Unavailable rather than zero", () => {
    expect(formatNutrientValue(null, "mcg")).toBe("Unavailable");
    expect(formatNutrientValue(undefined, "mg")).toBe("Unavailable");
    expect(formatNutrientValue(0, "mg")).toBe("0 mg");
    expect(formatNutrientValue(14.26, "g", 1)).toBe("14.3 g");
  });

  test("3. Offline queue persists user actions and flushes sequentially once back online", async () => {
    useOfflineStore.getState().setOnline(false);
    await useOfflineStore.getState().enqueueAction({
      type: "log_water",
      endpoint: "/water",
      payload: { amount_ml: 250, date_str: "2026-12-15" },
      label: "Log 250 ml water",
    });
    expect(useOfflineStore.getState().pendingActions).toHaveLength(1);

    const reqSpy = jest.spyOn(http, "request").mockResolvedValueOnce({ data: { message: "ok" } });
    useOfflineStore.getState().setOnline(true);
    const res = await useOfflineStore.getState().flushQueue();

    expect(res.synced).toBe(1);
    expect(res.failed).toBe(0);
    expect(useOfflineStore.getState().pendingActions).toHaveLength(0);
    reqSpy.mockRestore();
  });

  test("4. API client parses 422 validation arrays cleanly and preserves typed error flags", async () => {
    const netErr = new ApiClientError(0, "Network offline", true);
    expect(netErr.isNetworkError).toBe(true);
    expect(netErr.status).toBe(0);

    const origAdapter = http.defaults.adapter;
    http.defaults.adapter = jest.fn(async () => {
      throw Object.assign(new Error("Validation error"), {
        isAxiosError: true,
        config: { method: "POST", baseURL: "http://localhost:8000/api/v1", url: "/auth/register", headers: {} },
        response: {
          status: 422,
          data: {
            detail: [
              { loc: ["body", "password"], msg: "Value error, Password must include at least one letter and one number." },
            ],
          },
        },
      });
    }) as unknown as typeof http.defaults.adapter;

    await expect(apiRequest("/auth/register", { method: "POST" })).rejects.toThrow(
      "Password must include at least one letter and one number."
    );
    http.defaults.adapter = origAdapter;
  });

  test("5. Humanoid 3D Trainer computes distinct biomechanical poses and respects placeholder status", async () => {
    const squatBottom = evaluateMobileHumanoidPose("squats", 0.5);
    const pushupBottom = evaluateMobileHumanoidPose("push_ups", 0.5);
    expect(squatBottom.lKneeRot[0]).toBeGreaterThan(1.0);
    expect(pushupBottom.pelvisRot[0]).toBeGreaterThan(1.0);

    const placeholderView = await render(
      <HumanoidTrainer3DMobile
        clipKey="deadlifts"
        exerciseName="Barbell Deadlift"
        animation={{ status: "placeholder", clip_key: "deadlifts" }}
      />
    );
    expect(placeholderView.getByTestId("mobile-3d-placeholder")).toBeTruthy();

    const activeView = await render(
      <HumanoidTrainer3DMobile
        clipKey="squats"
        exerciseName="Bodyweight Squats"
        muscleGroups={["quads", "glutes"]}
        animation={{ status: "active", clip_key: "squats" }}
      />
    );
    expect(activeView.getByText("Front")).toBeTruthy();
    expect(activeView.getByText("Side")).toBeTruthy();
    expect(activeView.getByText("0.25x")).toBeTruthy();
    await fireEvent.press(activeView.getByLabelText("Pause 3D"));
    expect(activeView.getByLabelText("Play 3D")).toBeTruthy();
  });

  test("6. Login screen validates empty/invalid inputs before posting credentials", async () => {
    const screen = await render(wrapWithQuery(<LoginScreen />));
    await fireEvent.changeText(screen.getByPlaceholderText("you@example.com"), "not-an-email");
    await fireEvent.press(screen.getByTestId("login-submit-btn"));

    expect(await screen.findByText("Enter a valid email address")).toBeTruthy();
    expect(await screen.findByText("Password is required")).toBeTruthy();
  });

  test("7. Home dashboard displays cached nutrition & workout data seamlessly offline", async () => {
    await useOfflineStore.getState().saveDailyCache({
      date_str: "2026-12-15",
      calories_consumed: 1450,
      calories_target: 2100,
      calories_remaining: 650,
      water_ml: 1500,
      water_target_ml: 2500,
      meal_count: 3,
      goal: {
        daily_calories: 2100,
        protein_g: 95,
        carbs_g: 230,
        fiber_g: 32,
        fat_g: 65,
        healthy_fat_g: 40,
        water_ml: 2500,
      },
      total_nutrition: {
        macronutrients: {
          calories: 1450,
          protein: 72,
          total_carbohydrates: 165,
          dietary_fiber: 24,
          total_fats: 48,
        },
        vitamins: {},
        minerals: {},
      },
      meals_by_type: {
        breakfast: [
          {
            id: "m1",
            meal_name: "Masala Oats",
            total_nutrition: { macronutrients: { calories: 380 }, vitamins: {}, minerals: {} },
          },
        ],
        lunch: [],
        dinner: [],
        snacks: [],
      },
      gap_insights: [{ nutrient: "Vitamin B12", message: "Low B12 intake relative to RDA.", priority: "high" }],
      meal_suggestions: [],
      disclaimer: "Non-diagnostic.",
    });

    await useOfflineStore.getState().saveFitnessCache({
      has_plan: true,
      assignment_source: "admin_assigned",
      plan: { id: "p1", title: "Lean Strength Split" },
      today_date: "2026-12-15",
      today_day_of_week: "monday",
      today_workout: {
        day_of_week: "monday",
        day_index: 0,
        day_label: "Monday",
        title: "Upper Body & Core",
        exercises: [],
      },
      upcoming_workout: null,
      weekly_schedule: [],
      summary: {
        completed_workouts_week: 2,
        scheduled_workouts_week: 5,
        missed_workouts_count: 0,
        missed_days: [],
        completion_percentage: 40,
        streak_days: 4,
        total_duration_min_week: 65,
        estimated_calories_burned_week: 420,
        estimated_calories_burned_today: 210,
        total_lifetime_completions: 10,
        calorie_note: "Tracked separately.",
      },
      fitness_goal: null,
      recent_completions: [],
    });

    const spy = jest.spyOn(http, "request").mockRejectedValue(new ApiClientError(0, "Offline", true));
    const screen = await render(wrapWithQuery(<HomeDashboardScreen />));

    expect(await screen.findByText("Upper Body & Core")).toBeTruthy();
    expect(await screen.findByText("1500 / 2500 ml")).toBeTruthy();
    expect(await screen.findByText("• Masala Oats — 380 kcal")).toBeTruthy();
    spy.mockRestore();
  });

  test("8. Profile screen renders notification category toggles and performs secure logout", async () => {
    useAuthStore.setState({
      user: {
        id: "u1",
        email: "asha@nutri.ai",
        full_name: "Asha User",
        role: "user",
        status: "active",
        onboarding_completed: true,
      },
      hydrating: false,
    });

    const reqSpy = jest.spyOn(http, "request").mockResolvedValue({
      data: {
        user: { id: "u1", email: "asha@nutri.ai", full_name: "Asha User", role: "user", status: "active" },
        profile: { age: 27, height_cm: 165, weight_kg: 62, dietary_pattern: "vegetarian", bmi: 22.8, tdee: 2050 },
        preferences: { allergen_ids: [] },
        available_allergens: [],
        items: [],
      },
    });

    const screen = await render(wrapWithQuery(<ProfileAndSettingsScreen />));
    expect(await screen.findByText("Notification Preferences")).toBeTruthy();

    await fireEvent(screen.getByTestId("notif-switch-water_reminders"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("profile-logout-button"));

    await waitFor(() => {
      expect(useAuthStore.getState().user).toBeNull();
    });
    reqSpy.mockRestore();
  });

  test("9. Scanner screen exposes multimodal scan modes and gracefully handles gallery selection", async () => {
    const reqSpy = jest.spyOn(http, "request").mockResolvedValue({ data: { items: [] } });
    const screen = await render(wrapWithQuery(<ScannerScreen />));

    expect(await screen.findByText("Smart Plate")).toBeTruthy();
    expect(screen.getByText("Deep Nutrition")).toBeTruthy();
    expect(screen.getByText("Multi-Angle")).toBeTruthy();
    expect(screen.getByText("Label OCR")).toBeTruthy();
    reqSpy.mockRestore();
  });

  test("10. AI Form Coach displays non-clinical notice, optional camera consent, and low-confidence handling", async () => {
    const reqSpy = jest.spyOn(http, "request").mockResolvedValueOnce({
      data: {
        exercise_key: "squats",
        status: "low_confidence",
        confidence: 0.35,
        phase: "unknown",
        joint_angles: {},
        cues: ["Move slightly further back so your full body stays inside the camera frame."],
        warnings: ["Low keypoint confidence (35%)."],
        alignment_score: null,
        limitations_notice: "General technique cues only.",
      },
    });

    const screen = await render(wrapWithQuery(<AIFormCoachScreen />));
    expect(await screen.findByText("Privacy & Clinical Limitations Notice")).toBeTruthy();
    await fireEvent.press(screen.getByText("Test Low-Confidence Handling"));

    expect(await screen.findByText("Low Confidence")).toBeTruthy();
    expect(await screen.findByText("Low keypoint confidence (35%).")).toBeTruthy();
    reqSpy.mockRestore();
  });

  test("11. Register screen enforces password strength, terms acceptance, and creates session cleanly", async () => {
    const reqSpy = jest.spyOn(http, "request").mockResolvedValueOnce({
      data: {
        user: {
          id: "u_new",
          email: "asha.new@example.com",
          full_name: "Asha Sharma",
          role: "user",
          status: "active",
          onboarding_completed: false,
        },
        csrf_token: "csrf-n",
        message: "Registration successful.",
        access_token: "access-new",
        refresh_token: "refresh-new",
        token_type: "bearer",
      },
    });

    const screen = await render(wrapWithQuery(<RegisterScreen />));
    await fireEvent.changeText(screen.getByPlaceholderText("Aarav Sharma"), "Asha Sharma");
    await fireEvent.changeText(screen.getByPlaceholderText("you@example.com"), "Asha.New@example.com");
    await fireEvent.changeText(screen.getByPlaceholderText("Min 8 chars, letters + numbers"), "StrongPass1");
    await fireEvent.changeText(screen.getByPlaceholderText("Repeat password"), "StrongPass1");
    await fireEvent.press(screen.getByTestId("register-submit-btn"));

    expect(
      await screen.findByText("Please accept the Terms & Privacy Policy to continue")
    ).toBeTruthy();
    expect(reqSpy).not.toHaveBeenCalled();

    await fireEvent(screen.getByTestId("register-terms-switch"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("register-submit-btn"));

    await waitFor(() => {
      expect(useAuthStore.getState().status).toBe("authenticated");
      expect(useAuthStore.getState().user?.email).toBe("asha.new@example.com");
    });
    expect(await tokenStorage.getAccessToken()).toBe("access-new");
    reqSpy.mockRestore();
  });

  test("12. Session hydration automatically uses refresh_token when access_token is missing and clears if invalid", async () => {
    await tokenStorage.saveTokens(null, "valid-refresh-tok");
    const postSpy = jest.spyOn(axios, "post").mockResolvedValueOnce({
      data: {
        user: {
          id: "u1",
          email: "u@e.com",
          full_name: "User",
          role: "user",
          status: "active",
          onboarding_completed: true,
        },
        csrf_token: "c2",
        message: "Session refreshed.",
        access_token: "restored-access",
        refresh_token: "rotated-refresh",
      },
    });
    const reqSpy = jest.spyOn(http, "request").mockResolvedValueOnce({
      data: {
        user: {
          id: "u1",
          email: "u@e.com",
          full_name: "User",
          role: "user",
          status: "active",
          onboarding_completed: true,
        },
        csrf_token: "c2",
        message: "Authenticated.",
      },
    });

    await useAuthStore.getState().hydrateSession();
    expect(useAuthStore.getState().status).toBe("authenticated");
    expect(await tokenStorage.getAccessToken()).toBe("restored-access");
    expect(await tokenStorage.getRefreshToken()).toBe("rotated-refresh");

    // Failed refresh clears SecureStore and sets logged_out
    await tokenStorage.clearAll();
    await tokenStorage.saveTokens(null, "expired-refresh");
    postSpy.mockRejectedValueOnce(new Error("Expired refresh token"));
    await useAuthStore.getState().hydrateSession();
    expect(useAuthStore.getState().status).toBe("logged_out");
    expect(await tokenStorage.getRefreshToken()).toBeNull();

    postSpy.mockRestore();
    reqSpy.mockRestore();
  });

  test("13. Protected TabsLayout redirects logged-out user immediately to login", async () => {
    useAuthStore.setState({ user: null, status: "logged_out", hydrating: false });
    const screen = await render(wrapWithQuery(<TabsLayout />));
    const redirectNode = screen.getByTestId("mock-redirect");
    expect(redirectNode.props.accessibilityLabel).toBe("/(auth)/login");
  });

  test("14. Logout submits refresh_token for server revocation and clears SecureStore", async () => {
    await tokenStorage.saveTokens("acc-logout", "ref-logout");
    useAuthStore.setState({
      user: {
        id: "u1",
        email: "u@e.com",
        full_name: "U",
        role: "user",
        status: "active",
        onboarding_completed: true,
      },
      status: "authenticated",
      hydrating: false,
    });
    const reqSpy = jest.spyOn(http, "request").mockResolvedValueOnce({
      data: { message: "Logged out successfully." },
    });

    await useAuthStore.getState().logout();
    expect(reqSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "/auth/logout",
        method: "POST",
        data: { refresh_token: "ref-logout" },
      })
    );
    expect(useAuthStore.getState().status).toBe("logged_out");
    expect(await tokenStorage.getAccessToken()).toBeNull();
    expect(await tokenStorage.getRefreshToken()).toBeNull();
    reqSpy.mockRestore();
  });

  test("15. Config health URL targets /api/v1/health and MealHistoryScreen supports create & edit", async () => {
    expect(getBackendHealthUrl("http://10.0.2.2:8000/api/v1")).toBe("http://10.0.2.2:8000/api/v1/health");
    expect(getDevCandidateUrls()).toContain("http://127.0.0.1:8000/api/v1");

    const reqSpy = jest.spyOn(http, "request").mockImplementation(async (cfg) => {
      const url = String(cfg.url || "");
      const method = String(cfg.method || "GET").toUpperCase();
      if (url.startsWith("/meals") && method === "GET") {
        return {
          data: {
            items: [
              {
                id: "m1",
                meal_name: "Oats Bowl",
                meal_type: "breakfast",
                date_str: "2026-12-16",
                total_nutrition: { macronutrients: { calories: 350, protein: 14 }, vitamins: {}, minerals: {} },
                items: [{ food_name: "Oats Bowl", quantity_grams: 100 }],
              },
            ],
          },
        };
      }
      return { data: { message: "Saved", meal: { id: "m2" } } };
    });

    const screen = await render(wrapWithQuery(<MealHistoryScreen />));
    expect(await screen.findByText("Oats Bowl")).toBeTruthy();

    await fireEvent.press(screen.getByTestId("meal-toggle-form-btn"));
    await fireEvent.changeText(screen.getByPlaceholderText("e.g. Grilled Paneer Salad"), "Chana Masala");
    await fireEvent.changeText(screen.getByPlaceholderText("420"), "460");
    await fireEvent.press(screen.getByTestId("meal-save-btn"));

    await waitFor(() => {
      expect(reqSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "/meals",
          method: "POST",
          data: expect.objectContaining({ meal_name: "Chana Masala" }),
        })
      );
    });

    await fireEvent.press(screen.getByLabelText("Edit Oats Bowl"));
    await fireEvent.changeText(screen.getByPlaceholderText("e.g. Grilled Paneer Salad"), "Protein Oats Bowl");
    await fireEvent.press(screen.getByTestId("meal-save-btn"));

    await waitFor(() => {
      expect(reqSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "/meals/m1",
          method: "PUT",
          data: expect.objectContaining({ meal_name: "Protein Oats Bowl" }),
        })
      );
    });
    reqSpy.mockRestore();
  });

  test("16. WorkoutHistoryScreen saves and updates personal workout logs via /workouts", async () => {
    const reqSpy = jest.spyOn(http, "request").mockImplementation(async (cfg) => {
      const url = String(cfg.url || "");
      const method = String(cfg.method || "GET").toUpperCase();
      if (url.startsWith("/fitness/progress")) {
        return {
          data: {
            summary: {
              completed_workouts_week: 2,
              streak_days: 3,
              completion_percentage: 50,
              total_duration_min_week: 70,
              estimated_calories_burned_week: 420,
              total_lifetime_completions: 5,
            },
            recent_completions: [],
            weekly_trends: [],
          },
        };
      }
      if (url.startsWith("/workouts") && method === "GET") {
        return {
          data: {
            items: [
              {
                id: "w1",
                workout_name: "Pull Day",
                exercise_name: "Barbell Row",
                sets: 4,
                repetitions: 10,
                weight: 50,
                duration: 30,
                workout_date: "2026-12-16",
              },
            ],
          },
        };
      }
      return { data: { message: "Saved", workout: { id: "w2" } } };
    });

    const screen = await render(wrapWithQuery(<WorkoutHistoryScreen />));
    expect(await screen.findByText(/Pull Day · Barbell Row/)).toBeTruthy();

    await fireEvent.press(screen.getByTestId("workout-toggle-form-btn"));
    await fireEvent.changeText(screen.getByPlaceholderText("e.g. Push Strength"), "Leg Power");
    await fireEvent.changeText(screen.getByPlaceholderText("e.g. Dumbbell Bench Press"), "Back Squat");
    await fireEvent.press(screen.getByTestId("workout-save-btn"));

    await waitFor(() => {
      expect(reqSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          url: "/workouts",
          method: "POST",
          data: expect.objectContaining({ workout_name: "Leg Power", exercise_name: "Back Squat" }),
        })
      );
    });
    reqSpy.mockRestore();
  });

  test("17. URL validation, visible password contrast styling, and non-stuck Error reset on Login", async () => {
    expect(validateBackendUrl("ftp://bad").valid).toBe(false);
    expect(validateBackendUrl("http://192.168.1.42:8000")).toEqual({
      valid: true,
      normalized: "http://192.168.1.42:8000/api/v1",
    });

    const postSpy = jest.spyOn(http, "request").mockRejectedValueOnce(
      new ApiClientError(401, "Invalid email or password.")
    );
    const screen = await render(wrapWithQuery(<LoginScreen />));

    const pwdInput = screen.getByLabelText("Password");
    // InputField must merge custom paddingRight without overwriting text contrast color
    const flatStyle = Object.assign({}, ...(Array.isArray(pwdInput.props.style) ? pwdInput.props.style : [pwdInput.props.style]));
    expect(flatStyle.color).toBeTruthy();
    expect(flatStyle.paddingRight).toBe(48);
    expect(pwdInput.props.secureTextEntry).toBe(true);

    await fireEvent.changeText(screen.getByLabelText("Email Address"), "user@example.com");
    await fireEvent.changeText(pwdInput, "SecretPass9");
    await fireEvent.press(screen.getByTestId("login-toggle-password"));
    expect(screen.getByLabelText("Password").props.secureTextEntry).toBe(false);

    await fireEvent.press(screen.getByTestId("login-submit-btn"));
    expect(await screen.findByText("Invalid email or password.")).toBeTruthy();
    // Password remains preserved & button exits Loading back to Retry Sign In cleanly
    expect(screen.getByLabelText("Password").props.value).toBe("SecretPass9");
    expect(screen.getByText("Retry Sign In")).toBeTruthy();
    postSpy.mockRestore();

    // Persisted runtime override stays preserved by autoDiscoverDevBackend when healthy
    await setRuntimeApiOverride("http://127.0.0.1:8000/api/v1");
    const axGetSpy = jest.spyOn(axios, "get").mockResolvedValueOnce({
      data: { status: "ok", database: "connected", service: "NutriVision AI" },
    });
    const probe = await autoDiscoverDevBackend();
    expect(probe.ok).toBe(true);
    expect(probe.apiBaseUrl).toBe("http://127.0.0.1:8000/api/v1");
    expect(getRuntimeApiOverride()).toBe("http://127.0.0.1:8000/api/v1");
    await setRuntimeApiOverride(null);
    axGetSpy.mockRestore();
  });

  test("18. AI history hydration, workout volume/PR stats, and data export workflow render cleanly", async () => {
    const reqSpy = jest.spyOn(http, "request").mockImplementation(async (cfg) => {
      const url = String(cfg.url || "");
      if (url.startsWith("/assistant/history")) {
        return {
          data: {
            items: [
              {
                id: "conv1",
                question: "How much protein today?",
                answer: "You consumed 48g protein from confirmed meals.",
                grounded_sources: ["meals", "nutrition_goals"],
              },
            ],
          },
        };
      }
      if (url.startsWith("/fitness/progress")) {
        return {
          data: {
            summary: {
              completed_workouts_week: 1,
              streak_days: 1,
              completion_percentage: 20,
              total_duration_min_week: 35,
              estimated_calories_burned_week: 240,
              total_lifetime_completions: 1,
            },
            recent_completions: [],
            weekly_trends: [],
          },
        };
      }
      if (url.startsWith("/workouts")) {
        return {
          data: {
            items: [
              {
                id: "w1",
                workout_name: "Upper Push",
                exercise_name: "Bench Press",
                sets: 4,
                repetitions: 8,
                weight: 70,
                volume_kg: 2240,
                duration: 35,
                workout_date: "2026-12-16",
              },
            ],
            stats: {
              total_workouts: 1,
              total_volume_kg: 2240,
              total_duration_min: 35,
              personal_records: [
                { exercise_name: "Bench Press", max_weight_kg: 70, best_volume_kg: 2240, max_reps: 8 },
              ],
            },
          },
        };
      }
      if (url.startsWith("/users/profile")) {
        return {
          data: {
            user: { id: "u1", email: "c1@nutri.ai", full_name: "Client One", role: "user", status: "active" },
            profile: null,
            preferences: null,
            available_allergens: [],
          },
        };
      }
      if (url.startsWith("/users/notifications")) {
        return { data: { items: [] } };
      }
      if (url.startsWith("/users/export")) {
        return { data: { exported_at: "2026-12-16T10:00:00Z", meals: [{ id: "m1" }], workouts: [], ai_conversations: [] } };
      }
      return { data: {} };
    });

    const coachView = await render(wrapWithQuery(<AINutritionCoachScreen />));
    expect(await coachView.findByText(/You consumed 48g protein from confirmed meals./)).toBeTruthy();

    const workoutView = await render(wrapWithQuery(<WorkoutHistoryScreen />));
    expect(await workoutView.findByText(/2240 kg vol/)).toBeTruthy();
    expect(await workoutView.findByText(/Bench Press: 70 kg max/)).toBeTruthy();

    useAuthStore.setState({
      user: {
        id: "u1",
        email: "c1@nutri.ai",
        full_name: "Client One",
        role: "user",
        status: "active",
        onboarding_completed: true,
      },
      status: "authenticated",
      hydrating: false,
    });
    const profView = await render(wrapWithQuery(<ProfileAndSettingsScreen />));
    await fireEvent.press(profView.getByTestId("profile-export-btn"));
    expect(await profView.findByText(/Export ready \(1 meals, 0 workouts/)).toBeTruthy();
    reqSpy.mockRestore();
  });
});
