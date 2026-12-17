import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { Text } from "react-native";
import { apiRequest, ApiClientError } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import type { ForgotPasswordResponse } from "@/types/api";
import { AlertBox, Card, InputField, PrimaryButton, ScreenContainer } from "@/components/ui/ThemePrimitives";

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const colors = useThemeStore((s) => s.colors);
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
    };
  }, []);

  const requestCode = async () => {
    if (!email.trim().includes("@")) {
      setErrMsg("Enter a valid email address.");
      return;
    }
    setErrMsg(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const res = await apiRequest<ForgotPasswordResponse>("/auth/forgot-password", {
        method: "POST",
        data: { email: email.trim().toLowerCase() },
      });
      setInfoMsg(
        res.dev_reset_code
          ? `${res.message} Dev code: ${res.dev_reset_code}`
          : res.message
      );
      if (res.dev_reset_code) setCode(res.dev_reset_code);
      setStep(2);
    } catch (err) {
      setErrMsg(err instanceof ApiClientError ? err.detail : "Could not request reset code.");
    } finally {
      setLoading(false);
    }
  };

  const resetPassword = async () => {
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setErrMsg("New password must be at least 8 characters and include letters and numbers.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrMsg("Passwords do not match.");
      return;
    }
    setErrMsg(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>("/auth/reset-password", {
        method: "POST",
        data: {
          email: email.trim().toLowerCase(),
          code: code.trim(),
          new_password: newPassword,
        },
      });
      setInfoMsg(res.message);
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
      navTimerRef.current = setTimeout(() => router.replace("/(auth)/login"), 1200);
    } catch (err) {
      setErrMsg(err instanceof ApiClientError ? err.detail : "Password reset failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenContainer>
      {infoMsg ? <AlertBox tone="success" message={infoMsg} /> : null}
      {errMsg ? <AlertBox tone="error" message={errMsg} /> : null}

      <Card style={{ gap: 14 }}>
        <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>
          {step === 1 ? "Forgot Password" : "Enter Verification Code"}
        </Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          {step === 1
            ? "Enter your account email to request a 6-digit single-use reset code."
            : "Enter the 6-digit code and set a new strong password (revokes active sessions)."}
        </Text>

        <InputField
          label="Email Address"
          autoCapitalize="none"
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
          editable={step === 1}
        />

        {step === 2 && (
          <>
            <InputField
              label="6-Digit Reset Code"
              keyboardType="number-pad"
              value={code}
              onChangeText={setCode}
              placeholder="123456"
            />
            <InputField
              label="New Password"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="newPassword"
              value={newPassword}
              onChangeText={setNewPassword}
              placeholder="Min 8 chars, letters + numbers"
            />
            <InputField
              label="Confirm New Password"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              textContentType="newPassword"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Repeat new password"
            />
          </>
        )}

        {step === 1 ? (
          <PrimaryButton title="Request Reset Code" loading={loading} onPress={() => void requestCode()} />
        ) : (
          <PrimaryButton title="Reset Password" loading={loading} onPress={() => void resetPassword()} />
        )}
      </Card>
    </ScreenContainer>
  );
}
