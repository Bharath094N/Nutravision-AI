import React, { useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CheckCircle2, MailCheck } from "lucide-react-native";
import { Text, View } from "react-native";
import {
  AlertBox,
  BadgePill,
  Card,
  InputField,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";
import { ApiClientError, apiRequest } from "@/services/api";
import { useAuthStore } from "@/store/authStore";
import { useThemeStore } from "@/store/themeStore";
import type { AuthSessionResponse, EmailVerificationSendResponse } from "@/types/api";

export default function VerifyEmailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ code?: string; email?: string }>();
  const colors = useThemeStore((s) => s.colors);
  const { user, setUser } = useAuthStore();

  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof params.code === "string" && params.code.trim()) {
      setCode(params.code.trim());
    }
  }, [params.code]);

  const handleSendCode = async () => {
    if (!user) {
      setErrMsg("Sign in to request a new verification code.");
      return;
    }
    setErrMsg(null);
    setInfoMsg(null);
    setSending(true);
    try {
      const res = await apiRequest<EmailVerificationSendResponse>("/auth/send-verification", {
        method: "POST",
      });
      if (res.dev_verification_code) {
        setCode(res.dev_verification_code);
        setInfoMsg(`${res.message} Dev code: ${res.dev_verification_code}`);
      } else {
        setInfoMsg(res.message);
      }
    } catch (err) {
      setErrMsg(err instanceof ApiClientError ? err.detail : "Could not send verification email.");
    } finally {
      setSending(false);
    }
  };

  const handleVerifyCode = async () => {
    if (!user) {
      setErrMsg("Please sign in first, then enter your 6-digit verification code.");
      return;
    }
    const cleanCode = code.trim();
    if (cleanCode.length < 6) {
      setErrMsg("Enter the 6-digit verification code from your email.");
      return;
    }
    setErrMsg(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const res = await apiRequest<AuthSessionResponse>("/auth/verify-email", {
        method: "POST",
        data: { code: cleanCode },
      });
      setUser(res.user);
      setInfoMsg(res.message || "Email verified successfully.");
    } catch (err) {
      setErrMsg(err instanceof ApiClientError ? err.detail : "Verification code check failed.");
    } finally {
      setLoading(false);
    }
  };

  const isVerified = Boolean(user?.is_verified || user?.email_verified);

  return (
    <ScreenContainer>
      {infoMsg ? <AlertBox tone="success" message={infoMsg} /> : null}
      {errMsg ? <AlertBox tone="error" message={errMsg} /> : null}

      <Card style={{ gap: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
            <MailCheck size={20} color={colors.emerald} />
            <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>
              Email Verification
            </Text>
          </View>
          {user ? (
            <BadgePill
              label={isVerified ? "Verified" : "Pending"}
              tone={isVerified ? "emerald" : "amber"}
            />
          ) : null}
        </View>

        {!user ? (
          <>
            <Text style={{ fontSize: 13, color: colors.muted }}>
              {params.email
                ? `Sign in as ${params.email} to confirm your email verification code.`
                : "Sign in to verify your email address with your 6-digit code."}
            </Text>
            <PrimaryButton
              testID="verify-email-go-login"
              title="Go to Sign In"
              onPress={() => router.replace("/(auth)/login")}
            />
          </>
        ) : isVerified ? (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <CheckCircle2 size={18} color={colors.emerald} />
              <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text, flex: 1 }}>
                {user.email} is verified and ready for all NutriVision AI features.
              </Text>
            </View>
            <PrimaryButton
              testID="verify-email-continue-btn"
              title={user.onboarding_completed ? "Continue to Dashboard" : "Continue to Onboarding"}
              onPress={() =>
                router.replace(user.onboarding_completed ? "/(tabs)/home" : "/(auth)/onboarding")
              }
            />
          </>
        ) : (
          <>
            <Text style={{ fontSize: 12, color: colors.muted }}>
              Account: {user.email}. Request a 6-digit verification code or paste the code from your
              email below. Codes expire after 15 minutes.
            </Text>

            <PrimaryButton
              testID="verify-email-send-btn"
              title={sending ? "Sending Code..." : "Send Verification Code"}
              variant="secondary"
              loading={sending}
              disabled={sending || loading}
              onPress={() => void handleSendCode()}
            />

            <InputField
              testID="verify-email-code-input"
              label="6-Digit Verification Code"
              keyboardType="number-pad"
              value={code}
              onChangeText={setCode}
              placeholder="123456"
            />

            <PrimaryButton
              testID="verify-email-submit-btn"
              title={loading ? "Verifying..." : "Confirm Email Verification"}
              loading={loading}
              disabled={loading || sending}
              onPress={() => void handleVerifyCode()}
            />

            <PrimaryButton
              testID="verify-email-skip-btn"
              title="Back"
              variant="outline"
              onPress={() => router.back()}
            />
          </>
        )}
      </Card>
    </ScreenContainer>
  );
}
