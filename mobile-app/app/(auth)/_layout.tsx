import React from "react";
import { Stack } from "expo-router";
import { useThemeStore } from "@/store/themeStore";

export default function AuthLayout() {
  const colors = useThemeStore((s) => s.colors);
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.text,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="register" options={{ headerShown: false }} />
      <Stack.Screen name="forgot-password" options={{ title: "Reset Password" }} />
      <Stack.Screen name="reset-password" options={{ title: "Reset Password" }} />
      <Stack.Screen name="verify-email" options={{ title: "Verify Email" }} />
      <Stack.Screen name="onboarding" options={{ title: "Personalize Profile", headerBackVisible: false }} />
    </Stack>
  );
}
