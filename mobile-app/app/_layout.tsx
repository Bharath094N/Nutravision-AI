import React, { useEffect } from "react";
import { AppState, AppStateStatus } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import NetInfo from "@react-native-community/netinfo";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { hydrateRuntimeApiOverride } from "@/constants/config";
import { registerQueryCacheClear, useAuthStore } from "@/store/authStore";
import { useThemeStore } from "@/store/themeStore";
import { useOfflineStore } from "@/store/offlineStore";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: 1,
    },
  },
});

function AuthAndOfflineCoordinator() {
  const { user, status, hydrating, hydrateSession } = useAuthStore();
  const { hydrateTheme, colors } = useThemeStore();
  const { hydrateCacheAndQueue, setOnline, flushQueue } = useOfflineStore();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    registerQueryCacheClear(() => queryClient.clear());
    void (async () => {
      await Promise.all([
        hydrateTheme(),
        hydrateCacheAndQueue(),
        hydrateRuntimeApiOverride(),
      ]);
      await hydrateSession();
    })();
    return () => registerQueryCacheClear(null);
  }, [hydrateTheme, hydrateCacheAndQueue, hydrateSession]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      if (nextState === "active") {
        const uid = useAuthStore.getState().user?.id;
        if (uid) {
          void flushQueue(uid).then((res) => {
            if (res.synced > 0) void queryClient.invalidateQueries();
          });
        }
      }
    });
    return () => sub.remove();
  }, [flushQueue]);

  useEffect(() => {
    const unsub = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected && state.isInternetReachable !== false);
      setOnline(online);
      if (online) {
        const uid = useAuthStore.getState().user?.id;
        if (uid) {
          void flushQueue(uid).then((res) => {
            if (res.synced > 0) {
              void queryClient.invalidateQueries();
            }
          });
        }
      }
    });
    return () => unsub();
  }, [setOnline, flushQueue]);

  useEffect(() => {
    if (hydrating || status === "initializing" || status === "refreshing") {
      return;
    }

    const segs = segments as readonly string[];
    const inAuthGroup = segs[0] === "(auth)";
    const authLeaf = inAuthGroup ? segs[1] : undefined;
    const isPublicAuthPage =
      inAuthGroup &&
      (authLeaf === "login" ||
        authLeaf === "register" ||
        authLeaf === "forgot-password" ||
        authLeaf === "reset-password" ||
        authLeaf === "verify-email");
    const isRoot = segs.length === 0 || segs[0] === "index";

    if (!user) {
      if (!isPublicAuthPage) {
        router.replace("/(auth)/login");
      }
      return;
    }

    if (!user.onboarding_completed) {
      if (!(inAuthGroup && (authLeaf === "onboarding" || authLeaf === "verify-email"))) {
        router.replace("/(auth)/onboarding");
      }
      return;
    }

    if ((inAuthGroup && authLeaf !== "verify-email") || isRoot) {
      router.replace("/(tabs)/home");
    }
  }, [user, status, hydrating, segments, router]);

  return (
    <>
      <StatusBar style={colors.isDark ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.surface },
          headerTintColor: colors.text,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="scan/analysis/[id]" options={{ title: "Scan Analysis" }} />
        <Stack.Screen name="nutrition/history" options={{ title: "Meal History" }} />
        <Stack.Screen name="nutrition/foods" options={{ title: "Food Search & Barcode" }} />
        <Stack.Screen name="nutrition/compare" options={{ title: "Food Comparison" }} />
        <Stack.Screen name="nutrition/goals" options={{ title: "Goals & Weight Progress" }} />
        <Stack.Screen name="nutrition/meal-planner" options={{ title: "7-Day Meal Planner" }} />
        <Stack.Screen name="nutrition/recipes" options={{ title: "Recipes Explorer" }} />
        <Stack.Screen name="nutrition/grocery-list" options={{ title: "Grocery List" }} />
        <Stack.Screen name="nutrition/assistant" options={{ title: "AI Nutrition Coach" }} />
        <Stack.Screen name="fitness/workout/[day]" options={{ title: "Daily Workout Session" }} />
        <Stack.Screen name="fitness/trainer-3d" options={{ title: "3D Humanoid Trainer" }} />
        <Stack.Screen name="fitness/form-coach" options={{ title: "AI Form Coach" }} />
        <Stack.Screen name="fitness/history" options={{ title: "Workout History" }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <AuthAndOfflineCoordinator />
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
