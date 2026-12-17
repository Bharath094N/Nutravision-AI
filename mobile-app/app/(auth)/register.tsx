import React, { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Link, useRouter } from "expo-router";
import { Eye, EyeOff } from "lucide-react-native";
import { Pressable, Switch, Text, View } from "react-native";
import { CONFIG } from "@/constants/config";
import { useAuthStore } from "@/store/authStore";
import { useThemeStore } from "@/store/themeStore";
import {
  AlertBox,
  BadgePill,
  Card,
  InputField,
  PrimaryButton,
  ProgressBar,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

const registerSchema = z
  .object({
    full_name: z.string().trim().min(2, "Full name must be at least 2 characters"),
    email: z.string().trim().email("Enter a valid email address"),
    phone: z
      .string()
      .optional()
      .refine((v) => !v || !v.trim() || /^\+?\d{7,15}$/.test(v.replace(/[\s()-]/g, "")), {
        message: "Enter a valid phone number (7–15 digits) or leave blank",
      }),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), {
        message: "Password must include at least one letter and one number",
      }),
    confirmPassword: z.string(),
    accepted_terms: z.boolean().refine((v) => v === true, {
      message: "Please accept the Terms & Privacy Policy to continue",
    }),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match",
  });

type RegisterForm = z.infer<typeof registerSchema>;

function evaluatePasswordStrength(pwd: string): {
  score: number;
  label: "Too weak" | "Fair" | "Good" | "Strong";
  color: string;
} {
  let pts = 0;
  if (pwd.length >= 8) pts += 1;
  if (/[A-Za-z]/.test(pwd) && /\d/.test(pwd)) pts += 1;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) pts += 1;
  if (/[^A-Za-z0-9]/.test(pwd) || pwd.length >= 12) pts += 1;
  if (pts <= 1) return { score: 25, label: "Too weak", color: "#e11d48" };
  if (pts === 2) return { score: 50, label: "Fair", color: "#d97706" };
  if (pts === 3) return { score: 75, label: "Good", color: "#0284c7" };
  return { score: 100, label: "Strong", color: "#059669" };
}

export default function RegisterScreen() {
  const router = useRouter();
  const colors = useThemeStore((s) => s.colors);
  const { registerAccount, status, clearError } = useAuthStore();

  const [showPwd, setShowPwd] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      full_name: "",
      email: "",
      phone: "",
      password: "",
      confirmPassword: "",
      accepted_terms: false,
    },
  });

  const watchedPassword = watch("password") || "";
  const strength = evaluatePasswordStrength(watchedPassword);
  const busy = isSubmitting || status === "registering";

  const onSubmit = async (values: RegisterForm) => {
    if (busy) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    clearError();
    try {
      await registerAccount({
        full_name: values.full_name,
        email: values.email,
        password: values.password,
        phone: values.phone,
        accepted_terms: values.accepted_terms,
      });
      setSuccessMsg("Account created securely! Redirecting to profile onboarding...");
      router.replace("/(auth)/onboarding");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Registration failed.");
    }
  };

  return (
    <ScreenContainer safeEdges={["left", "right", "bottom"]}>
      {errorMsg ? (
        <View style={{ gap: 8 }}>
          <AlertBox tone="error" message={errorMsg} />
          {CONFIG.APP_ENV === "development" && errorMsg.includes("Cannot reach") ? (
            <Pressable
              onPress={() => router.replace("/(auth)/login")}
              style={{
                alignSelf: "flex-start",
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 8,
                backgroundColor: colors.surfaceAlt,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "700", color: colors.emerald }}>
                Open Server Settings on Sign In
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {successMsg ? <AlertBox tone="success" message={successMsg} /> : null}

        <Card style={{ gap: 14 }}>
          <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>Join NutriVision AI</Text>
          <Text style={{ fontSize: 12, color: colors.muted }}>
            Creates an ordinary user account in MongoDB with encrypted SecureStore tokens.
          </Text>

          <Controller
            control={control}
            name="full_name"
            render={({ field: { onChange, value } }) => (
              <InputField
                label="Full Name"
                accessibilityLabel="Full Name"
                placeholder="Aarav Sharma"
                value={value}
                onChangeText={onChange}
                error={errors.full_name?.message}
              />
            )}
          />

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
                placeholder="you@example.com"
                value={value}
                onChangeText={onChange}
                error={errors.email?.message}
              />
            )}
          />

          <Controller
            control={control}
            name="phone"
            render={({ field: { onChange, value } }) => (
              <InputField
                label="Phone Number (Optional)"
                accessibilityLabel="Phone Number"
                keyboardType="phone-pad"
                placeholder="+91 9876543210"
                value={value}
                onChangeText={onChange}
                error={errors.phone?.message}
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
                  secureTextEntry={!showPwd}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  textContentType="newPassword"
                  keyboardType="default"
                  returnKeyType="next"
                  placeholder="Min 8 chars, letters + numbers"
                  value={value}
                  onChangeText={onChange}
                  error={errors.password?.message}
                  style={{ paddingRight: 46 }}
                />
              )}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={showPwd ? "Hide password" : "Show password"}
              onPress={() => setShowPwd((p) => !p)}
              style={{ position: "absolute", right: 12, top: 34, padding: 6 }}
            >
              {showPwd ? <EyeOff size={18} color={colors.muted} /> : <Eye size={18} color={colors.muted} />}
            </Pressable>
          </View>

          {watchedPassword.length > 0 && (
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ fontSize: 11, color: colors.muted }}>Password strength</Text>
                <BadgePill
                  label={strength.label}
                  tone={strength.score >= 75 ? "emerald" : strength.score >= 50 ? "amber" : "rose"}
                />
              </View>
              <ProgressBar value={strength.score} max={100} color={strength.color} />
            </View>
          )}

          <Controller
            control={control}
            name="confirmPassword"
            render={({ field: { onChange, value } }) => (
              <InputField
                label="Confirm Password"
                accessibilityLabel="Confirm Password"
                secureTextEntry={!showPwd}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="new-password"
                textContentType="newPassword"
                keyboardType="default"
                returnKeyType="done"
                placeholder="Repeat password"
                value={value}
                onChangeText={onChange}
                error={errors.confirmPassword?.message}
              />
            )}
          />

          <Controller
            control={control}
            name="accepted_terms"
            render={({ field: { onChange, value } }) => (
              <View style={{ gap: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <Switch
                    testID="register-terms-switch"
                    accessibilityLabel="Accept Terms and Privacy Policy"
                    value={value}
                    onValueChange={onChange}
                    trackColor={{ false: colors.border, true: colors.emerald }}
                  />
                  <Text style={{ fontSize: 12, color: colors.text, flex: 1 }}>
                    I accept the Terms of Service and Privacy Policy (no nutrition/medical diagnosis claims).
                  </Text>
                </View>
                {errors.accepted_terms?.message ? (
                  <Text style={{ fontSize: 11, color: colors.rose, fontWeight: "600" }}>
                    {errors.accepted_terms.message}
                  </Text>
                ) : null}
              </View>
            )}
          />

          <PrimaryButton
            testID="register-submit-btn"
            title={busy ? "Creating Account..." : "Create Account & Continue"}
            loading={busy}
            disabled={busy}
            onPress={() => void handleSubmit(onSubmit)()}
          />

          <View style={{ flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 4 }}>
            <Text style={{ fontSize: 13, color: colors.muted }}>Already have an account?</Text>
            <Link href="/(auth)/login" asChild>
              <Pressable accessibilityRole="link">
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.emerald }}>Sign In</Text>
              </Pressable>
            </Link>
          </View>
        </Card>
    </ScreenContainer>
  );
}
