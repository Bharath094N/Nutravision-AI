import React, { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link, useRouter } from "expo-router";
import { Eye, EyeOff, Leaf, RefreshCw, Server, Wifi, WifiOff } from "lucide-react-native";
import { Pressable, Switch, Text, View } from "react-native";
import {
  CONFIG,
  getApiBaseUrl,
  getRuntimeApiOverride,
  setRuntimeApiOverride,
  validateBackendUrl,
} from "@/constants/config";
import { autoDiscoverDevBackend, checkBackendHealth } from "@/services/api";
import { useAuthStore } from "@/store/authStore";
import { useThemeStore } from "@/store/themeStore";
import { AlertBox, Card, InputField, PrimaryButton, ScreenContainer } from "@/components/ui/ThemePrimitives";

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

type LoginForm = z.infer<typeof loginSchema>;
type LoginUiState = "Idle" | "Loading" | "Success" | "Error";

export default function LoginScreen() {
  const router = useRouter();
  const colors = useThemeStore((s) => s.colors);
  const { loginWithPassword, errorMessage, clearError } = useAuthStore();

  const [uiState, setUiState] = useState<LoginUiState>("Idle");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberSession, setRememberSession] = useState(true);
  const [serverError, setServerError] = useState<string | null>(null);

  const [showServerConfig, setShowServerConfig] = useState(false);
  const [customApiUrl, setCustomApiUrl] = useState(getRuntimeApiOverride() || getApiBaseUrl());
  const [urlValidationError, setUrlValidationError] = useState<string | null>(null);
  const [healthStatus, setHealthStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const submittingRef = useRef(false);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  useEffect(() => {
    if (process.env.NODE_ENV === "test") return;
    let cancelled = false;
    setCheckingHealth(true);
    void autoDiscoverDevBackend()
      .then((res) => {
        if (cancelled) return;
        setCustomApiUrl(res.apiBaseUrl);
        setHealthStatus({ ok: res.ok, text: res.message });
        if (!res.ok) setShowServerConfig(true);
      })
      .finally(() => {
        if (!cancelled) setCheckingHealth(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTestServer = async (overrideUrl?: string) => {
    setUrlValidationError(null);
    setCheckingHealth(true);
    try {
      const targetInput = overrideUrl !== undefined ? overrideUrl : customApiUrl;
      if (targetInput.trim() !== "") {
        const check = validateBackendUrl(targetInput);
        if (!check.valid) {
          setUrlValidationError(check.error || "Invalid backend URL.");
          setHealthStatus({ ok: false, text: check.error || "Invalid backend URL." });
          return;
        }
      }
      const resolved = await setRuntimeApiOverride(targetInput.trim() ? targetInput : null);
      setCustomApiUrl(resolved);
      const res = await checkBackendHealth(resolved);
      setHealthStatus({ ok: res.ok, text: res.message });
      if (res.ok) setServerError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to verify backend URL.";
      setUrlValidationError(msg);
      setHealthStatus({ ok: false, text: msg });
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleAutoDetect = async () => {
    setUrlValidationError(null);
    setCheckingHealth(true);
    try {
      await setRuntimeApiOverride(null);
      const res = await autoDiscoverDevBackend();
      setCustomApiUrl(res.apiBaseUrl);
      setHealthStatus({ ok: res.ok, text: res.message });
      if (!res.ok) setShowServerConfig(true);
    } finally {
      setCheckingHealth(false);
    }
  };

  const busy = uiState === "Loading";

  const onSubmit = async (values: LoginForm) => {
    if (submittingRef.current || uiState === "Loading") return;
    submittingRef.current = true;
    setUiState("Loading");
    setServerError(null);
    clearError();

    try {
      if (process.env.NODE_ENV !== "test") {
        let probe = await checkBackendHealth(getApiBaseUrl(), CONFIG.HEALTH_TIMEOUT_MS);
        if (!probe.ok && CONFIG.APP_ENV !== "production" && !getRuntimeApiOverride()) {
          probe = await autoDiscoverDevBackend();
          setCustomApiUrl(probe.apiBaseUrl);
        }
        setHealthStatus({ ok: probe.ok, text: probe.message });
        if (!probe.ok) {
          setShowServerConfig(true);
          setServerError(probe.message);
          setUiState("Error");
          return;
        }
      }

      const user = await loginWithPassword({
        email: values.email,
        password: values.password,
        rememberSession,
      });
      setUiState("Success");
      if (user.onboarding_completed) {
        router.replace("/(tabs)/home");
      } else {
        router.replace("/(auth)/onboarding");
      }
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Sign in failed. Check your credentials.");
      setUiState("Error");
    } finally {
      submittingRef.current = false;
      setUiState((prev) => (prev === "Loading" ? "Idle" : prev));
    }
  };

  const activeError = serverError || errorMessage;

  return (
    <ScreenContainer safeEdges={["left", "right", "bottom"]}>
      <View style={{ alignItems: "center", marginTop: 22, marginBottom: 6 }}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 20,
              backgroundColor: colors.emerald,
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 12,
            }}
          >
            <Leaf size={32} color="#ffffff" />
          </View>
          <Text style={{ fontSize: 24, fontWeight: "800", color: colors.text }}>NutriVision AI</Text>
          <Text style={{ fontSize: 13, color: colors.muted, marginTop: 4 }}>
            Sign in to sync your meals, nutrients & workouts
          </Text>
        </View>

        {activeError ? <AlertBox tone="error" message={activeError} /> : null}

        <Card style={{ gap: 14 }}>
          <Controller
            control={control}
            name="email"
            render={({ field: { onChange, value } }) => (
              <InputField
                label="Email Address"
                accessibilityLabel="Email Address"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                returnKeyType="next"
                autoComplete="email"
                textContentType="emailAddress"
                placeholder="you@example.com"
                value={value}
                onChangeText={onChange}
                error={errors.email?.message}
              />
            )}
          />

          <View style={{ position: "relative" }}>
            <Controller
              control={control}
              name="password"
              render={({ field: { onChange, value } }) => (
                <InputField
                  label="Password"
                  accessibilityLabel="Password"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="password"
                  textContentType="password"
                  keyboardType="default"
                  returnKeyType="done"
                  placeholder="Enter password"
                  value={value}
                  onChangeText={onChange}
                  error={errors.password?.message}
                  style={{ paddingRight: 48 }}
                />
              )}
            />
            <Pressable
              testID="login-toggle-password"
              accessibilityRole="button"
              accessibilityLabel={showPassword ? "Hide password" : "Show password"}
              onPress={() => setShowPassword((prev) => !prev)}
              style={{
                position: "absolute",
                right: 10,
                top: 29,
                padding: 8,
                zIndex: 2,
              }}
            >
              {showPassword ? (
                <EyeOff size={19} color={colors.text} />
              ) : (
                <Eye size={19} color={colors.muted} />
              )}
            </Pressable>
          </View>

          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Switch
                testID="login-remember-switch"
                accessibilityLabel="Remember session securely"
                value={rememberSession}
                onValueChange={setRememberSession}
                trackColor={{ false: colors.border, true: colors.emerald }}
              />
              <Text style={{ fontSize: 12, color: colors.text }}>Remember session</Text>
            </View>

            <Link href="/(auth)/forgot-password" asChild>
              <Pressable accessibilityRole="link">
                <Text style={{ fontSize: 12, fontWeight: "600", color: colors.emerald }}>
                  Forgot password?
                </Text>
              </Pressable>
            </Link>
          </View>

          <PrimaryButton
            testID="login-submit-btn"
            title={busy ? "Signing In..." : uiState === "Error" ? "Retry Sign In" : "Sign In"}
            loading={busy}
            disabled={busy}
            onPress={() => void handleSubmit(onSubmit)()}
          />

          <View style={{ flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 4 }}>
            <Text style={{ fontSize: 13, color: colors.muted }}>New to NutriVision?</Text>
            <Link href="/(auth)/register" asChild>
              <Pressable accessibilityRole="link">
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.emerald }}>
                  Create Account
                </Text>
              </Pressable>
            </Link>
          </View>
        </Card>

        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
              {healthStatus?.ok ? (
                <Wifi size={15} color={colors.emerald} />
              ) : (
                <WifiOff size={15} color={healthStatus ? colors.rose : colors.muted} />
              )}
              <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text, flex: 1 }}>
                {checkingHealth
                  ? "Checking NutriVision server..."
                  : healthStatus
                  ? healthStatus.ok
                    ? "Server Connected"
                    : "Server Unreachable"
                  : `Backend: ${getApiBaseUrl()}`}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Pressable
                onPress={() => void handleAutoDetect()}
                disabled={checkingHealth}
                style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
              >
                <RefreshCw size={13} color={colors.emerald} />
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.emerald }}>Retry</Text>
              </Pressable>
              {CONFIG.APP_ENV === "development" && (
                <Pressable onPress={() => setShowServerConfig((s) => !s)}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <Server size={13} color={colors.emerald} />
                    <Text style={{ fontSize: 11, fontWeight: "700", color: colors.emerald }}>
                      {showServerConfig ? "Hide" : "Configure"}
                    </Text>
                  </View>
                </Pressable>
              )}
            </View>
          </View>

          <Text style={{ fontSize: 11, color: colors.muted }}>
            Active endpoint: {getApiBaseUrl()}
          </Text>

          {healthStatus ? (
            <AlertBox tone={healthStatus.ok ? "success" : "error"} message={healthStatus.text} />
          ) : null}

          {CONFIG.APP_ENV === "development" && showServerConfig && (
            <>
              <InputField
                label="Custom Dev Backend URL (Computer LAN IP, USB 127.0.0.1, or Emulator)"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                value={customApiUrl}
                onChangeText={(txt) => {
                  setCustomApiUrl(txt);
                  if (urlValidationError) setUrlValidationError(null);
                }}
                error={urlValidationError || undefined}
                placeholder="http://192.168.1.50:8000/api/v1"
              />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Pressable
                  onPress={() => void handleTestServer("http://10.0.2.2:8000/api/v1")}
                  style={{ backgroundColor: colors.surfaceAlt, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text }}>
                    Emulator (10.0.2.2)
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleTestServer("http://127.0.0.1:8000/api/v1")}
                  style={{ backgroundColor: colors.surfaceAlt, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text }}>
                    USB Device (127.0.0.1)
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setCustomApiUrl("http://192.168.1.100:8000/api/v1");
                    setUrlValidationError(null);
                  }}
                  style={{ backgroundColor: colors.surfaceAlt, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text }}>
                    PC LAN Template
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleAutoDetect()}
                  style={{ backgroundColor: colors.surfaceAlt, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text }}>
                    Auto-Detect
                  </Text>
                </Pressable>
              </View>
              <PrimaryButton
                title="Save URL & Test Server"
                variant="secondary"
                loading={checkingHealth}
                onPress={() => void handleTestServer()}
              />
            </>
          )}
        </Card>

        <Text style={{ fontSize: 11, color: colors.muted, textAlign: "center", marginTop: 4 }}>
          Tokens are encrypted in device SecureStore. Administrators sign in via the web Admin Portal.
        </Text>
    </ScreenContainer>
  );
}
