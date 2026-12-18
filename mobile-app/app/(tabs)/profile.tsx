import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import {
  Bell,
  HelpCircle,
  Lock,
  LogOut,
  Moon,
  ShieldCheck,
  Target,
  User as UserIcon,
} from "lucide-react-native";
import { Platform, Pressable, Share, Switch, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import type { AuthSessionResponse, EmailVerificationSendResponse } from "@/types/api";
import {
  DEFAULT_NOTIFICATION_PREFS,
  getNotificationPrefs,
  syncScheduledReminders,
  type NotificationCategoryPrefs,
} from "@/services/notifications";
import { useAuthStore } from "@/store/authStore";
import { useOfflineStore } from "@/store/offlineStore";
import { useThemeStore, type ThemePreference } from "@/store/themeStore";
import {
  AlertBox,
  BadgePill,
  Card,
  InputField,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

interface ProfilePayload {
  user: { id: string; email: string; full_name: string; role: string; status: string };
  profile: {
    age?: number;
    gender?: string;
    height_cm?: number;
    weight_kg?: number;
    target_weight_kg?: number;
    activity_level?: string;
    dietary_pattern?: string;
    bmi?: number;
    tdee?: number;
  } | null;
  preferences: {
    allergen_ids?: string[];
    notification_settings?: Partial<NotificationCategoryPrefs>;
  } | null;
  available_allergens: Array<{ id: string; code: string; name: string }>;
}

const NOTIF_OPTIONS: Array<{ key: keyof NotificationCategoryPrefs; label: string }> = [
  { key: "meal_reminders", label: "Daily Meal Logging Reminders" },
  { key: "water_reminders", label: "Hydration Check-In Reminders" },
  { key: "workout_reminders", label: "Daily Workout Reminders" },
  { key: "upcoming_sessions", label: "Evening Upcoming Workout Alert" },
  { key: "weekly_nutrition_report", label: "Weekly Nutrition Report Ready" },
  { key: "weekly_fitness_report", label: "Weekly Fitness Progress Summary" },
  { key: "schedule_updates", label: "Admin Workout Schedule Updates" },
];

export default function ProfileAndSettingsScreen() {
  const colors = useThemeStore((s) => s.colors);
  const { preference, setPreference } = useThemeStore();
  const { user, setUser, logout } = useAuthStore();
  const { pendingActions, syncing, flushQueue } = useOfflineStore();
  const queryClient = useQueryClient();
  const router = useRouter();

  const profileQuery = useQuery({
    queryKey: ["user-profile"],
    queryFn: () => apiRequest<ProfilePayload>("/users/profile"),
  });

  const notifInboxQuery = useQuery({
    queryKey: ["user-notifications"],
    queryFn: () =>
      apiRequest<{ items: Array<{ id: string; title: string; message: string; is_read?: boolean }> }>(
        "/users/notifications"
      ),
  });

  const [fullName, setFullName] = useState(user?.full_name || "");
  const [age, setAge] = useState("28");
  const [heightCm, setHeightCm] = useState("170");
  const [weightKg, setWeightKg] = useState("68");
  const [diet, setDiet] = useState("vegetarian");
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>([]);
  const [notifPrefs, setNotifPrefs] = useState<NotificationCategoryPrefs>(DEFAULT_NOTIFICATION_PREFS);

  const [currentPwd, setCurrentPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");

  const [supportSubject, setSupportSubject] = useState("");
  const [supportMessage, setSupportMessage] = useState("");
  const [allowInspection, setAllowInspection] = useState(false);

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyCodeOpen, setVerifyCodeOpen] = useState(false);
  const [showPrivacyInfo, setShowPrivacyInfo] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deletePwd, setDeletePwd] = useState("");

  useEffect(() => {
    void getNotificationPrefs().then(setNotifPrefs);
  }, []);

  useEffect(() => {
    const data = profileQuery.data;
    if (!data) return;
    setFullName(data.user.full_name || "");
    if (data.profile) {
      if (data.profile.age) setAge(String(data.profile.age));
      if (data.profile.height_cm) setHeightCm(String(data.profile.height_cm));
      if (data.profile.weight_kg) setWeightKg(String(data.profile.weight_kg));
      if (data.profile.dietary_pattern) setDiet(data.profile.dietary_pattern);
    }
    if (data.preferences?.allergen_ids) {
      setSelectedAllergens(data.preferences.allergen_ids);
    }
    if (data.preferences?.notification_settings) {
      setNotifPrefs({ ...DEFAULT_NOTIFICATION_PREFS, ...data.preferences.notification_settings });
    }
  }, [profileQuery.data]);

  const handleSaveProfile = async () => {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await apiRequest("/users/profile", {
        method: "PUT",
        data: {
          full_name: fullName.trim() || undefined,
          age: Number(age) || undefined,
          height_cm: Number(heightCm) || undefined,
          weight_kg: Number(weightKg) || undefined,
          dietary_pattern: diet,
        },
      });
      await apiRequest("/users/preferences", {
        method: "PUT",
        data: { allergen_ids: selectedAllergens },
      });
      if (user && fullName.trim()) {
        setUser({ ...user, full_name: fullName.trim() });
      }
      await queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      setNotice("Personal profile, dietary pattern, and allergy exclusions saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save profile.");
    } finally {
      setSaving(false);
    }
  };

  const toggleAllergen = (id: string) => {
    setSelectedAllergens((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleToggleNotif = async (key: keyof NotificationCategoryPrefs, value: boolean) => {
    const next = { ...notifPrefs, [key]: value };
    setNotifPrefs(next);
    const { permissionGranted } = await syncScheduledReminders(next);
    await apiRequest("/users/preferences", {
      method: "PUT",
      data: { notification_settings: next },
    }).catch(() => {});
    if (value && !permissionGranted) {
      setNotice("Preference saved. Enable OS notification permission on a physical/dev build to receive scheduled alerts.");
    }
  };

  const handleChangePassword = async () => {
    setError(null);
    setNotice(null);
    if (currentPwd.length < 4 || newPwd.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    setSaving(true);
    try {
      await apiRequest("/auth/change-password", {
        method: "POST",
        data: { current_password: currentPwd, new_password: newPwd },
      });
      setCurrentPwd("");
      setNewPwd("");
      setNotice("Password updated successfully.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password change failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleSendSupport = async () => {
    setError(null);
    setNotice(null);
    if (supportSubject.trim().length < 4 || supportMessage.trim().length < 10) {
      setError("Enter a clear subject (4+ chars) and message (10+ chars).");
      return;
    }
    setSaving(true);
    try {
      await apiRequest("/users/support", {
        method: "POST",
        data: {
          subject: supportSubject.trim(),
          message: supportMessage.trim(),
          allow_data_inspection: allowInspection,
        },
      });
      setSupportSubject("");
      setSupportMessage("");
      setNotice("Support request submitted cleanly.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit support request.");
    } finally {
      setSaving(false);
    }
  };

  const handleSendVerifyEmail = async () => {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const res = await apiRequest<EmailVerificationSendResponse>("/auth/send-verification", { method: "POST" });
      setVerifyCodeOpen(true);
      if (res.dev_verification_code) setVerifyCode(res.dev_verification_code);
      setNotice(
        res.dev_verification_code ? `${res.message} Dev code: ${res.dev_verification_code}` : res.message
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send verification email.");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmVerifyEmail = async () => {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const res = await apiRequest<AuthSessionResponse>("/auth/verify-email", {
        method: "POST",
        data: { code: verifyCode.trim() },
      });
      setUser(res.user);
      setVerifyCodeOpen(false);
      setVerifyCode("");
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Email verification failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleExportMyData = async () => {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const data = await apiRequest<{
        exported_at: string;
        meals?: unknown[];
        workouts?: unknown[];
        ai_conversations?: unknown[];
      }>("/users/export");
      const jsonText = JSON.stringify(data, null, 2);
      let savedUri: string | null = null;
      try {
        const fsMod = await import("expo-file-system");
        if (fsMod.File && fsMod.Paths?.document) {
          const outFile = new fsMod.File(fsMod.Paths.document, "nutrivision-export.json");
          outFile.create({ overwrite: true });
          await outFile.write(jsonText);
          savedUri = outFile.uri;
        }
      } catch {
        // Fallback cleanly on environments without FileSystem native module
      }

      const sharePayload =
        Platform.OS === "ios" && savedUri
          ? { title: "NutriVision AI Personal Data Export", url: savedUri }
          : {
              title: "NutriVision AI Personal Data Export",
              message:
                jsonText.length <= 45000
                  ? jsonText
                  : `${jsonText.slice(0, 40000)}\n\n... [Truncated for Android share limit; complete export saved${savedUri ? ` at ${savedUri}` : ""}]`,
            };

      await Share.share(sharePayload).catch(() => {});
      setNotice(
        `Export ready (${data.meals?.length ?? 0} meals, ${data.workouts?.length ?? 0} workouts, ${
          data.ai_conversations?.length ?? 0
        } AI chats)${savedUri ? " · saved locally" : ""}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export user data.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMyAccount = async () => {
    setError(null);
    setNotice(null);
    if (!deletePwd.trim()) {
      setError("Enter your current password to confirm account deletion.");
      return;
    }
    setSaving(true);
    try {
      await apiRequest("/users/account", {
        method: "DELETE",
        data: { password: deletePwd },
      });
      setDeletePwd("");
      setShowDeleteAccount(false);
      await logout();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete account.");
    } finally {
      setSaving(false);
    }
  };

  const prof = profileQuery.data?.profile;

  return (
    <ScreenContainer refreshing={profileQuery.isRefetching} onRefresh={() => void profileQuery.refetch()}>
      {notice ? <AlertBox tone="success" message={notice} /> : null}
      {error ? <AlertBox tone="error" message={error} /> : null}

      {/* Account Header & Navigation to Goals */}
      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <UserIcon size={18} color={colors.emerald} />
            <Text style={{ fontSize: 16, fontWeight: "800", color: colors.text }}>
              {user?.full_name || "NutriVision Member"}
            </Text>
          </View>
          <BadgePill
            label={user?.is_verified ? "Verified Email" : "Unverified"}
            tone={user?.is_verified ? "emerald" : "amber"}
          />
        </View>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          {user?.email} · BMI {prof?.bmi ?? "—"} · TDEE {prof?.tdee ? `${Math.round(prof.tdee)} kcal` : "—"}
        </Text>
        {!user?.is_verified ? (
          <View style={{ gap: 8, marginTop: 4 }}>
            {!verifyCodeOpen ? (
              <PrimaryButton
                title="Verify Email Address"
                variant="outline"
                loading={saving}
                onPress={() => void handleSendVerifyEmail()}
              />
            ) : (
              <>
                <InputField
                  label="6-Digit Verification Code"
                  keyboardType="number-pad"
                  value={verifyCode}
                  onChangeText={setVerifyCode}
                />
                <PrimaryButton
                  title="Confirm Email Verification"
                  loading={saving}
                  onPress={() => void handleConfirmVerifyEmail()}
                />
              </>
            )}
          </View>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
          <View style={{ flex: 1 }}>
            <PrimaryButton
              title="Nutrition Goals & Weight Logs"
              variant="secondary"
              onPress={() => router.push("/nutrition/goals")}
            />
          </View>
          <Target size={18} color={colors.emerald} />
        </View>
      </Card>

      {/* Personal Info & Allergens */}
      <Card style={{ gap: 10 }}>
        <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Personal & Dietary Settings</Text>
        <InputField label="Full Name" value={fullName} onChangeText={setFullName} />
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <InputField label="Age" keyboardType="numeric" value={age} onChangeText={setAge} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Height (cm)" keyboardType="numeric" value={heightCm} onChangeText={setHeightCm} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Weight (kg)" keyboardType="decimal-pad" value={weightKg} onChangeText={setWeightKg} />
          </View>
        </View>

        <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>Dietary Preference</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {["vegetarian", "vegan", "eggetarian", "pescatarian", "non_vegetarian"].map((d) => (
            <Pressable
              key={d}
              onPress={() => setDiet(d)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: diet === d ? colors.emerald : colors.surfaceAlt,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: diet === d ? "#fff" : colors.text }}>
                {d.replace("_", " ")}
              </Text>
            </Pressable>
          ))}
        </View>

        {profileQuery.data?.available_allergens?.length ? (
          <>
            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>Allergens to Exclude</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {profileQuery.data.available_allergens.map((alg) => {
                const active = selectedAllergens.includes(alg.id);
                return (
                  <Pressable
                    key={alg.id}
                    onPress={() => toggleAllergen(alg.id)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 999,
                      backgroundColor: active ? colors.rose : colors.surfaceAlt,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "700", color: active ? "#fff" : colors.text }}>
                      {alg.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}

        <PrimaryButton title="Save Profile & Allergens" loading={saving} onPress={() => void handleSaveProfile()} />
      </Card>

      {/* Appearance Theme */}
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Moon size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Theme Appearance</Text>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(["light", "dark", "system"] as ThemePreference[]).map((mode) => (
            <Pressable
              key={mode}
              onPress={() => void setPreference(mode)}
              style={{
                flex: 1,
                paddingVertical: 9,
                borderRadius: 10,
                backgroundColor: preference === mode ? colors.emerald : colors.surfaceAlt,
                alignItems: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "700",
                  color: preference === mode ? "#fff" : colors.text,
                  textTransform: "capitalize",
                }}
              >
                {mode}
              </Text>
            </Pressable>
          ))}
        </View>
      </Card>

      {/* Push Notification Preferences */}
      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Bell size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Notification Preferences</Text>
        </View>
        {NOTIF_OPTIONS.map((opt) => (
          <View
            key={opt.key}
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              paddingVertical: 4,
            }}
          >
            <Text style={{ fontSize: 13, color: colors.text, flex: 1, paddingRight: 8 }}>{opt.label}</Text>
            <Switch
              testID={`notif-switch-${opt.key}`}
              value={notifPrefs[opt.key]}
              onValueChange={(v) => void handleToggleNotif(opt.key, v)}
              trackColor={{ false: colors.border, true: colors.emerald }}
            />
          </View>
        ))}
      </Card>

      {/* Backend Notification Inbox */}
      {notifInboxQuery.data?.items?.length ? (
        <Card style={{ gap: 6 }}>
          <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>Recent Account Alerts</Text>
          {notifInboxQuery.data.items.slice(0, 4).map((n) => (
            <Pressable
              key={n.id}
              onPress={() => {
                if (n.is_read) return;
                void apiRequest(`/users/notifications/${n.id}/read`, { method: "POST" })
                  .then(() => queryClient.invalidateQueries({ queryKey: ["user-notifications"] }))
                  .catch(() => {});
              }}
              style={{
                paddingVertical: 8,
                paddingHorizontal: n.is_read ? 0 : 8,
                borderRadius: n.is_read ? 0 : 8,
                backgroundColor: n.is_read ? "transparent" : colors.emeraldLight,
                borderTopWidth: 1,
                borderTopColor: colors.border,
              }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text, flex: 1 }}>{n.title}</Text>
                {!n.is_read ? <BadgePill label="Unread" tone="emerald" /> : null}
              </View>
              <Text style={{ fontSize: 11, color: colors.muted }}>{n.message}</Text>
            </Pressable>
          ))}
        </Card>
      ) : null}

      {/* Security, Offline Sync & Support */}
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <ShieldCheck size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Privacy, Security & Sync</Text>
        </View>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          Authentication JWTs live strictly inside Expo SecureStore (never AsyncStorage). Raw AI Form Coach camera frames remain local and are never saved.
        </Text>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>
            Pending offline sync items: {pendingActions.length}
          </Text>
          {pendingActions.length > 0 && (
            <PrimaryButton
              title={syncing ? "Syncing..." : "Sync Now"}
              variant="secondary"
              loading={syncing}
              onPress={() => void flushQueue()}
            />
          )}
        </View>

        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <PrimaryButton
              testID="profile-export-btn"
              title="Export My Data"
              variant="secondary"
              loading={saving}
              onPress={() => void handleExportMyData()}
            />
          </View>
          <View style={{ flex: 1 }}>
            <PrimaryButton
              title={showPrivacyInfo ? "Hide Privacy" : "Privacy Policy"}
              variant="outline"
              onPress={() => setShowPrivacyInfo((v) => !v)}
            />
          </View>
        </View>

        {showPrivacyInfo ? (
          <View style={{ backgroundColor: colors.surfaceAlt, padding: 12, borderRadius: 12, gap: 4 }}>
            <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
              NutriVision AI Privacy & Consent Disclosure
            </Text>
            <Text style={{ fontSize: 11, color: colors.muted, lineHeight: 17 }}>
              • Only your authenticated account can read your meals, workouts, water logs, and AI coach chats.{"\n"}
              • Meal photographs are processed strictly on the backend API without sharing keys on-device.{"\n"}
              • Nutritional insights and AI recommendations are informational only and never medical diagnoses.{"\n"}
              • You can export your complete records or permanently anonymize/delete your account at any time below.
            </Text>
          </View>
        ) : null}

        <Pressable
          onPress={() => setShowDeleteAccount((v) => !v)}
          style={{ paddingVertical: 4 }}
        >
          <Text style={{ fontSize: 12, fontWeight: "700", color: colors.rose }}>
            {showDeleteAccount ? "Cancel Account Deletion" : "Delete My Account & Revoke Sessions"}
          </Text>
        </Pressable>

        {showDeleteAccount ? (
          <View style={{ backgroundColor: colors.roseBg, padding: 12, borderRadius: 12, gap: 8 }}>
            <Text style={{ fontSize: 12, fontWeight: "700", color: colors.rose }}>
              Confirm Account Deletion (Irreversible Anonymization)
            </Text>
            <InputField
              label="Current Password"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              value={deletePwd}
              onChangeText={setDeletePwd}
              placeholder="Enter current password"
            />
            <PrimaryButton
              testID="profile-confirm-delete-btn"
              title="Confirm Permanent Account Deletion"
              variant="danger"
              loading={saving}
              onPress={() => void handleDeleteMyAccount()}
            />
          </View>
        ) : null}
      </Card>

      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Lock size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Update Password</Text>
        </View>
        <InputField label="Current Password" secureTextEntry value={currentPwd} onChangeText={setCurrentPwd} />
        <InputField label="New Password (min 8 chars)" secureTextEntry value={newPwd} onChangeText={setNewPwd} />
        <PrimaryButton title="Change Password" variant="outline" loading={saving} onPress={() => void handleChangePassword()} />
      </Card>

      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <HelpCircle size={17} color={colors.sky} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Support Request</Text>
        </View>
        <InputField label="Subject" value={supportSubject} onChangeText={setSupportSubject} />
        <InputField
          label="Message"
          multiline
          numberOfLines={3}
          value={supportMessage}
          onChangeText={setSupportMessage}
        />
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ fontSize: 12, color: colors.text, flex: 1, paddingRight: 8 }}>
            Allow authorized staff to inspect my nutrition logs for this ticket
          </Text>
          <Switch value={allowInspection} onValueChange={setAllowInspection} />
        </View>
        <PrimaryButton title="Submit Support Ticket" variant="secondary" loading={saving} onPress={() => void handleSendSupport()} />
      </Card>

      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <PrimaryButton
              testID="profile-logout-button"
              title="Log Out Securely"
              variant="danger"
              onPress={() => void logout(false)}
            />
          </View>
          <LogOut size={18} color={colors.rose} />
        </View>
        <PrimaryButton
          testID="profile-logout-all-button"
          title="Log Out Everywhere (All Devices)"
          variant="outline"
          onPress={() => void logout(true)}
        />
      </View>
    </ScreenContainer>
  );
}
