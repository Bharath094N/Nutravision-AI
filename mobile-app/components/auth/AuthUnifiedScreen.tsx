import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "expo-router";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Leaf,
  RefreshCw,
  Server,
  ShieldCheck,
  WifiOff,
} from "lucide-react-native";
import { Platform, Pressable, Switch, Text, View } from "react-native";
import {
  AlertBox,
  BadgePill,
  Card,
  InputField,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";
import {
  CONFIG,
  getApiBaseUrl,
  getRuntimeApiOverride,
  setRuntimeApiOverride,
  validateBackendUrl,
} from "@/constants/config";
import { autoDiscoverDevBackend, checkBackendHealth, type HealthProbeResult } from "@/services/api";
import { useAuthStore } from "@/store/authStore";
import { useThemeStore } from "@/store/themeStore";

export type AuthTabMode = "login" | "register";

const COMMON_WEAK_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwerty123",
  "admin123",
  "welcome1",
  "letmein1",
  "nutrivision",
  "iloveyou1",
]);

function evaluatePasswordStrength(pw: string): {
  label: string;
  score: number;
  tone: "rose" | "amber" | "sky" | "emerald";
} {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;

  if (!pw || COMMON_WEAK_PASSWORDS.has(pw.toLowerCase())) {
    return { label: "Weak", score: pw ? 1 : 0, tone: "rose" };
  }
  if (score <= 2) return { label: "Fair", score: 2, tone: "amber" };
  if (score <= 3) return { label: "Good", score: 3, tone: "sky" };
  return { label: "Strong", score: 5, tone: "emerald" };
}

export function AuthUnifiedScreen({ initialTab = "login" }: { initialTab?: AuthTabMode }) {
  const router = useRouter();
  const colors = useThemeStore((s) => s.colors);
  const { status, errorMessage, loginWithPassword, registerAccount, clearError } = useAuthStore();

  const [activeTab, setActiveTab] = useState<AuthTabMode>(initialTab);
  const [sharedEmail, setSharedEmail] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [hasFailedAttempt, setHasFailedAttempt] = useState(false);

  // Sign In fields
  const [loginPassword, setLoginPassword] = useState("");
  const [loginFieldErrors, setLoginFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Create Account fields
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  // Environment-aware connection diagnostics
  const isDevBuild = CONFIG.APP_ENV === "development";
  const [backendStatus, setBackendStatus] = useState<HealthProbeResult | null>(null);
  const [checkingBackend, setCheckingBackend] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [customUrlInput, setCustomUrlInput] = useState("");
  const [configMsg, setConfigMsg] = useState<string | null>(null);

  const isBusy = status === "logging_in" || status === "registering";
  const mountedRef = useRef(true);
  const activeUrl = getApiBaseUrl();
  const strength = useMemo(() => evaluatePasswordStrength(regPassword), [regPassword]);

  const runHealthProbe = async (autoDetectFirst = false) => {
    if (!mountedRef.current) return;
    setCheckingBackend(true);
    try {
      const res =
        autoDetectFirst && isDevBuild ? await autoDiscoverDevBackend() : await checkBackendHealth();
      if (!mountedRef.current) return;
      setBackendStatus(res);
      setCustomUrlInput(getRuntimeApiOverride() || res.apiBaseUrl || getApiBaseUrl());
    } finally {
      if (mountedRef.current) setCheckingBackend(false);
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    clearError();
    if (process.env.NODE_ENV !== "test") {
      void runHealthProbe(isDevBuild);
    }
    return () => {
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchTab = (nextTab: AuthTabMode) => {
    if (isBusy || nextTab === activeTab) return;
    clearError();
    setLocalError(null);
    setLoginFieldErrors({});
    setSuccessNotice(null);
    setHasFailedAttempt(false);
    setActiveTab(nextTab);
  };

  const handleLogin = async () => {
    if (isBusy) return;
    clearError();
    setLocalError(null);
    setLoginFieldErrors({});
    setSuccessNotice(null);

    const trimmedEmail = sharedEmail.trim().toLowerCase();
    const fieldErrs: { email?: string; password?: string } = {};
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      fieldErrs.email = "Enter a valid email address";
    }
    if (!loginPassword) {
      fieldErrs.password = "Password is required";
    }
    if (fieldErrs.email || fieldErrs.password) {
      setLoginFieldErrors(fieldErrs);
      return;
    }

    try {
      const user = await loginWithPassword({
        email: trimmedEmail,
        password: loginPassword,
        rememberSession: rememberMe,
      });
      setHasFailedAttempt(false);
      router.replace(user.onboarding_completed ? "/(tabs)/home" : "/(auth)/onboarding");
    } catch (err) {
      setHasFailedAttempt(true);
      const msg = err instanceof Error ? err.message : "Sign in failed. Please try again.";
      setLocalError(msg);
      if (
        process.env.NODE_ENV !== "test" &&
        (msg.includes("Cannot reach") || msg.includes("timed out"))
      ) {
        void runHealthProbe(isDevBuild);
      }
    }
  };

  const handleRegister = async () => {
    if (isBusy) return;
    clearError();
    setLocalError(null);
    setSuccessNotice(null);

    const trimmedName = fullName.trim();
    const trimmedEmail = sharedEmail.trim().toLowerCase();

    if (trimmedName.length < 2) {
      setLocalError("Full name must be at least 2 characters.");
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setLocalError("Enter a valid email address");
      return;
    }
    if (regPassword.length < 8 || !/[A-Za-z]/.test(regPassword) || !/\d/.test(regPassword)) {
      setLocalError("Password must be at least 8 characters and include letters and numbers.");
      return;
    }
    if (COMMON_WEAK_PASSWORDS.has(regPassword.toLowerCase())) {
      setLocalError("Please choose a stronger password; common passwords are not permitted.");
      return;
    }
    if (regPassword !== confirmPassword) {
      setLocalError("Passwords do not match.");
      return;
    }
    if (!acceptedTerms) {
      setLocalError("Please accept the Terms & Privacy Policy to continue");
      return;
    }

    try {
      const user = await registerAccount({
        full_name: trimmedName,
        email: trimmedEmail,
        password: regPassword,
        phone: phone.trim() || undefined,
        accepted_terms: true,
      });
      setSuccessNotice("Account created securely. Finishing setup...");
      router.replace(user.onboarding_completed ? "/(tabs)/home" : "/(auth)/onboarding");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not create account.";
      setLocalError(msg);
      if (
        process.env.NODE_ENV !== "test" &&
        (msg.includes("Cannot reach") || msg.includes("timed out"))
      ) {
        void runHealthProbe(isDevBuild);
      }
    }
  };

  const applyPresetOrCustomUrl = async (targetUrl: string | null) => {
    setConfigMsg(null);
    if (targetUrl !== null) {
      const check = validateBackendUrl(targetUrl);
      if (!check.valid || !check.normalized) {
        setConfigMsg(check.error || "Invalid URL.");
        return;
      }
      await setRuntimeApiOverride(check.normalized);
    } else {
      await setRuntimeApiOverride(null);
    }
    await runHealthProbe(targetUrl === null);
  };

  const displayedError = localError || errorMessage;
  const isUnverifiedAccountError =
    typeof displayedError === "string" && /verify your email|not verified/i.test(displayedError);

  return (
    <ScreenContainer safeEdges={["top", "left", "right"]} keyboardVerticalOffset={24}>
      <View style={{ alignItems: "center", paddingTop: 12, paddingBottom: 4 }}>
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 18,
            backgroundColor: colors.emerald,
            alignItems: "center",
            justifyContent: "center",
            marginBottom: 10,
          }}
        >
          <Leaf size={28} color="#ffffff" />
        </View>
        <Text style={{ fontSize: 24, fontWeight: "800", color: colors.text }}>NutriVision AI</Text>
        <Text style={{ fontSize: 13, color: colors.muted, marginTop: 4, textAlign: "center" }}>
          Multimodal AI Nutrition, Meals & Fitness Coach
        </Text>
      </View>

      {/* Cloud / Backend Connectivity Status Card */}
      <Card style={{ padding: 12, gap: 8 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            {backendStatus?.ok ? (
              <CheckCircle2 size={16} color={colors.emerald} />
            ) : (
              <WifiOff size={16} color={checkingBackend ? colors.muted : colors.amber} />
            )}
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
                {checkingBackend
                  ? "Checking server connection..."
                  : backendStatus?.ok
                  ? `Server Ready (${backendStatus.latencyMs ?? 1} ms)`
                  : isDevBuild
                  ? "Development Server Check"
                  : "Cloud Connection Check"}
              </Text>
              <Text style={{ fontSize: 11, color: colors.muted }} numberOfLines={1}>
                {activeUrl}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Pressable
              testID="login-recheck-health-btn"
              onPress={() => void runHealthProbe(isDevBuild)}
              style={{ padding: 6, borderRadius: 8, backgroundColor: colors.surfaceAlt }}
              accessibilityLabel="Check server connection"
            >
              <RefreshCw size={14} color={colors.emerald} />
            </Pressable>
            {isDevBuild ? (
              <Pressable
                testID="login-toggle-server-config"
                onPress={() => setConfigOpen((v) => !v)}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor: colors.surfaceAlt,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Server size={13} color={colors.emerald} />
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.emeraldText }}>
                  {configOpen ? "Hide" : "Dev URL"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {backendStatus && !backendStatus.ok && !checkingBackend ? (
          <AlertBox tone="warning" title="Connection Notice" message={backendStatus.message} />
        ) : null}

        {isDevBuild && configOpen ? (
          <View
            style={{
              gap: 10,
              paddingTop: 8,
              borderTopWidth: 1,
              borderTopColor: colors.border,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
              Development Endpoint Selector
            </Text>
            <Text style={{ fontSize: 11, color: colors.muted }}>
              Production builds always use the public HTTPS backend URL. Local presets apply to
              development testing only.
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Pressable
                onPress={() => void applyPresetOrCustomUrl("http://10.0.2.2:8000/api/v1")}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor: colors.surfaceAlt,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.emeraldText }}>
                  Emulator (10.0.2.2)
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void applyPresetOrCustomUrl("http://127.0.0.1:8000/api/v1")}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor: colors.surfaceAlt,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.emeraldText }}>
                  USB ADB (127.0.0.1)
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void applyPresetOrCustomUrl(null)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor: colors.emeraldLight,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.emeraldText }}>
                  Auto-Detect
                </Text>
              </Pressable>
            </View>
            <InputField
              label="Custom Development / Cloud Backend URL"
              value={customUrlInput}
              onChangeText={setCustomUrlInput}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://your-backend.onrender.com/api/v1"
            />
            {configMsg ? <AlertBox tone="error" message={configMsg} /> : null}
            <PrimaryButton
              title="Save & Test Backend URL"
              variant="secondary"
              loading={checkingBackend}
              onPress={() => void applyPresetOrCustomUrl(customUrlInput)}
            />
          </View>
        ) : null}
      </Card>

      {/* Main Same-Page Authentication Card */}
      <Card style={{ gap: 14 }}>
        {/* Same-page segmented switcher */}
        <View
          accessibilityRole="tablist"
          style={{
            flexDirection: "row",
            padding: 4,
            borderRadius: 14,
            backgroundColor: colors.surfaceAlt,
            borderWidth: 1,
            borderColor: colors.border,
            gap: 4,
          }}
        >
          <Pressable
            testID="auth-tab-login"
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === "login" }}
            onPress={() => switchTab("login")}
            style={{
              flex: 1,
              minHeight: 40,
              borderRadius: 10,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: activeTab === "login" ? colors.emerald : "transparent",
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: "700",
                color: activeTab === "login" ? "#ffffff" : colors.emeraldText,
              }}
            >
              Sign In
            </Text>
          </Pressable>
          <Pressable
            testID="auth-tab-register"
            accessibilityRole="tab"
            accessibilityState={{ selected: activeTab === "register" }}
            onPress={() => switchTab("register")}
            style={{
              flex: 1,
              minHeight: 40,
              borderRadius: 10,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: activeTab === "register" ? colors.emerald : "transparent",
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: "700",
                color: activeTab === "register" ? "#ffffff" : colors.emeraldText,
              }}
            >
              Create Account
            </Text>
          </Pressable>
        </View>

        <View>
          <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>
            {activeTab === "login" ? "Welcome Back" : "Create Your Account"}
          </Text>
          <Text style={{ fontSize: 12, color: colors.muted, marginTop: 2 }}>
            {activeTab === "login"
              ? "Sign in with your NutriVision account to sync your meals, scans, and workouts."
              : "Every account gets isolated cloud storage secured with Argon2id & encrypted tokens."}
          </Text>
        </View>

        {displayedError ? <AlertBox tone="error" message={displayedError} /> : null}
        {successNotice ? <AlertBox tone="success" message={successNotice} /> : null}

        {isUnverifiedAccountError ? (
          <PrimaryButton
            testID="login-verify-email-cta"
            title="Verify Your Email Now"
            variant="secondary"
            onPress={() =>
              router.push({
                pathname: "/(auth)/verify-email",
                params: { email: sharedEmail.trim().toLowerCase() },
              })
            }
          />
        ) : null}

        {activeTab === "login" ? (
          <>
            <InputField
              testID="login-email-input"
              label="Email Address"
              accessibilityLabel="Email Address"
              error={loginFieldErrors.email}
              value={sharedEmail}
              onChangeText={(txt) => {
                setSharedEmail(txt);
                if (localError) setLocalError(null);
                if (loginFieldErrors.email) setLoginFieldErrors((prev) => ({ ...prev, email: undefined }));
              }}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="emailAddress"
              autoComplete="email"
              returnKeyType="next"
              editable={!isBusy}
              placeholder="you@example.com"
            />

            <View style={{ position: "relative" }}>
              <InputField
                testID="login-password-input"
                label="Password"
                accessibilityLabel="Password"
                error={loginFieldErrors.password}
                value={loginPassword}
                onChangeText={(txt) => {
                  setLoginPassword(txt);
                  if (localError) setLocalError(null);
                  if (loginFieldErrors.password) {
                    setLoginFieldErrors((prev) => ({ ...prev, password: undefined }));
                  }
                }}
                secureTextEntry={!showLoginPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                autoComplete="password"
                keyboardType={
                  Platform.OS === "android" && showLoginPassword ? "visible-password" : "default"
                }
                returnKeyType="done"
                onSubmitEditing={() => void handleLogin()}
                placeholder="Enter your password"
                style={{
                  paddingRight: 48,
                  color: colors.text,
                  opacity: 1,
                }}
              />
              <Pressable
                testID="login-toggle-password"
                accessibilityRole="button"
                accessibilityLabel={showLoginPassword ? "Hide password" : "Show password"}
                hitSlop={10}
                onPress={() => setShowLoginPassword((prev) => !prev)}
                style={{ position: "absolute", right: 14, top: 34, padding: 4 }}
              >
                {showLoginPassword ? (
                  <EyeOff size={18} color={colors.text} />
                ) : (
                  <Eye size={18} color={colors.muted} />
                )}
              </Pressable>
            </View>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                <Switch
                  testID="login-remember-switch"
                  value={rememberMe}
                  onValueChange={setRememberMe}
                  disabled={isBusy}
                  trackColor={{ false: colors.border, true: colors.emerald }}
                  thumbColor={rememberMe ? "#ffffff" : colors.muted}
                />
                <Text style={{ fontSize: 12, color: colors.muted }}>Remember me</Text>
              </View>
              <Pressable
                testID="login-forgot-password-link"
                onPress={() =>
                  router.push({
                    pathname: "/(auth)/forgot-password",
                    params: sharedEmail.trim()
                      ? { email: sharedEmail.trim().toLowerCase() }
                      : undefined,
                  })
                }
                disabled={isBusy}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", color: colors.emerald }}>
                  Forgot password?
                </Text>
              </Pressable>
            </View>

            <PrimaryButton
              testID="login-submit-btn"
              title={
                status === "logging_in"
                  ? "Signing In..."
                  : hasFailedAttempt
                  ? "Retry Sign In"
                  : "Sign In"
              }
              loading={status === "logging_in"}
              disabled={isBusy}
              onPress={() => void handleLogin()}
            />

            <View style={{ flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 2 }}>
              <Text style={{ fontSize: 13, color: colors.muted }}>New to NutriVision AI?</Text>
              <Pressable testID="auth-switch-to-register" onPress={() => switchTab("register")}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.emerald }}>
                  Create an account
                </Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <InputField
              testID="register-fullname-input"
              label="Full Name"
              value={fullName}
              onChangeText={(txt) => {
                setFullName(txt);
                if (localError) setLocalError(null);
              }}
              textContentType="name"
              autoComplete="name"
              placeholder="Aarav Sharma"
              editable={!isBusy}
            />

            <InputField
              testID="register-email-input"
              label="Email Address"
              accessibilityLabel="Email Address"
              value={sharedEmail}
              onChangeText={(txt) => {
                setSharedEmail(txt);
                if (localError) setLocalError(null);
              }}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="emailAddress"
              autoComplete="email"
              placeholder="you@example.com"
              editable={!isBusy}
            />

            <InputField
              testID="register-phone-input"
              label="Phone Number (Optional)"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              textContentType="telephoneNumber"
              placeholder="+91 98765 43210"
              editable={!isBusy}
            />

            <View style={{ position: "relative" }}>
              <InputField
                testID="register-password-input"
                label="Password"
                value={regPassword}
                onChangeText={(txt) => {
                  setRegPassword(txt);
                  if (localError) setLocalError(null);
                }}
                secureTextEntry={!showRegPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="newPassword"
                keyboardType={
                  Platform.OS === "android" && showRegPassword ? "visible-password" : "default"
                }
                placeholder="Min 8 chars, letters + numbers"
                style={{ paddingRight: 48, color: colors.text, opacity: 1 }}
                editable={!isBusy}
              />
              <Pressable
                testID="register-toggle-password"
                accessibilityRole="button"
                accessibilityLabel={showRegPassword ? "Hide password" : "Show password"}
                hitSlop={10}
                onPress={() => setShowRegPassword((prev) => !prev)}
                style={{ position: "absolute", right: 14, top: 34, padding: 4 }}
              >
                {showRegPassword ? (
                  <EyeOff size={18} color={colors.text} />
                ) : (
                  <Eye size={18} color={colors.muted} />
                )}
              </Pressable>
            </View>

            <View style={{ gap: 6 }}>
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <Text style={{ fontSize: 11, color: colors.muted }}>Password strength</Text>
                <BadgePill label={strength.label} tone={strength.tone} />
              </View>
              <View
                style={{
                  height: 6,
                  borderRadius: 999,
                  backgroundColor: colors.surfaceAlt,
                  overflow: "hidden",
                }}
              >
                <View
                  style={{
                    height: "100%",
                    width: `${(strength.score / 5) * 100}%`,
                    backgroundColor:
                      strength.tone === "rose"
                        ? colors.rose
                        : strength.tone === "amber"
                        ? colors.amber
                        : strength.tone === "sky"
                        ? colors.sky
                        : colors.emerald,
                  }}
                />
              </View>
              {regPassword.length > 0 && COMMON_WEAK_PASSWORDS.has(regPassword.toLowerCase()) ? (
                <Text style={{ fontSize: 11, color: colors.rose }}>
                  Common passwords are blocked for your security.
                </Text>
              ) : null}
            </View>

            <View style={{ position: "relative" }}>
              <InputField
                testID="register-confirm-password-input"
                label="Confirm Password"
                value={confirmPassword}
                onChangeText={(txt) => {
                  setConfirmPassword(txt);
                  if (localError) setLocalError(null);
                }}
                secureTextEntry={!showConfirmPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                keyboardType={
                  Platform.OS === "android" && showConfirmPassword ? "visible-password" : "default"
                }
                placeholder="Repeat password"
                style={{ paddingRight: 48, color: colors.text, opacity: 1 }}
                editable={!isBusy}
              />
              <Pressable
                testID="register-toggle-confirm-password"
                accessibilityRole="button"
                accessibilityLabel={
                  showConfirmPassword ? "Hide confirm password" : "Show confirm password"
                }
                hitSlop={10}
                onPress={() => setShowConfirmPassword((prev) => !prev)}
                style={{ position: "absolute", right: 14, top: 34, padding: 4 }}
              >
                {showConfirmPassword ? (
                  <EyeOff size={18} color={colors.text} />
                ) : (
                  <Eye size={18} color={colors.muted} />
                )}
              </Pressable>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Switch
                testID="register-terms-switch"
                value={acceptedTerms}
                onValueChange={(val) => {
                  setAcceptedTerms(val);
                  if (localError) setLocalError(null);
                }}
                disabled={isBusy}
                trackColor={{ false: colors.border, true: colors.emerald }}
                thumbColor={acceptedTerms ? "#ffffff" : colors.muted}
              />
              <Text style={{ flex: 1, fontSize: 12, color: colors.text }}>
                I accept the Terms of Service and Privacy Policy (no medical diagnosis claims).
              </Text>
            </View>

            <PrimaryButton
              testID="register-submit-btn"
              title={status === "registering" ? "Creating Account..." : "Create Account"}
              loading={status === "registering"}
              disabled={isBusy}
              onPress={() => void handleRegister()}
            />

            <View style={{ flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 2 }}>
              <Text style={{ fontSize: 13, color: colors.muted }}>Already have an account?</Text>
              <Pressable testID="auth-switch-to-login" onPress={() => switchTab("login")}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.emerald }}>
                  Sign In
                </Text>
              </Pressable>
            </View>
          </>
        )}
      </Card>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          paddingVertical: 4,
        }}
      >
        <ShieldCheck size={14} color={colors.emerald} />
        <Text style={{ fontSize: 11, color: colors.muted }}>
          Protected by Argon2id, HTTPS/TLS, and SecureStore token encryption
        </Text>
      </View>
    </ScreenContainer>
  );
}
