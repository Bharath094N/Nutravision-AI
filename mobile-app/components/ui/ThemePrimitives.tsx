import React from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
  type ViewProps,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets, type Edge } from "react-native-safe-area-context";
import { useThemeStore } from "@/store/themeStore";
import { useOfflineStore } from "@/store/offlineStore";

export function OfflineBanner() {
  const colors = useThemeStore((s) => s.colors);
  const { isOnline, pendingActions, syncing, flushQueue } = useOfflineStore();

  if (isOnline && pendingActions.length === 0) return null;

  return (
    <View
      testID="offline-sync-banner"
      style={[
        styles.banner,
        {
          backgroundColor: isOnline ? colors.surfaceAlt : colors.amberBg,
          borderColor: isOnline ? colors.emerald : colors.amber,
        },
      ]}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
          {!isOnline
            ? "Offline Mode — Showing Cached Data"
            : `${pendingActions.length} queued change(s) pending sync`}
        </Text>
        <Text style={{ fontSize: 11, color: colors.muted, marginTop: 2 }}>
          {!isOnline
            ? `${pendingActions.length} offline action(s) queued safely for sync.`
            : syncing
            ? "Synchronizing queued actions with NutriVision server..."
            : "Tap Sync Now to upload saved offline logs."}
        </Text>
      </View>
      {isOnline && pendingActions.length > 0 && !syncing && (
        <Pressable
          onPress={() => void flushQueue()}
          style={{
            backgroundColor: colors.emerald,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 8,
          }}
        >
          <Text style={{ color: "#ffffff", fontSize: 11, fontWeight: "700" }}>Sync Now</Text>
        </Pressable>
      )}
    </View>
  );
}

export function ScreenContainer({
  children,
  scroll = true,
  refreshing = false,
  onRefresh,
  safeEdges = ["left", "right"],
  keyboardAvoid = true,
  keyboardVerticalOffset = 88,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  safeEdges?: Edge[];
  keyboardAvoid?: boolean;
  keyboardVerticalOffset?: number;
}) {
  const colors = useThemeStore((s) => s.colors);
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(40, insets.bottom + 24);
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={{ padding: 16, paddingBottom: bottomPad, gap: 14 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.emerald} />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  ) : (
    <View style={{ flex: 1, padding: 16, paddingBottom: Math.max(16, insets.bottom) }}>{children}</View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={safeEdges}>
      <OfflineBanner />
      {keyboardAvoid ? (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={Platform.OS === "ios" ? keyboardVerticalOffset : 0}
        >
          {body}
        </KeyboardAvoidingView>
      ) : (
        body
      )}
    </SafeAreaView>
  );
}

export function Card({ style, children, ...props }: ViewProps) {
  const colors = useThemeStore((s) => s.colors);
  return (
    <View
      style={[
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: 18,
          padding: 16,
          shadowColor: "#000",
          shadowOpacity: colors.isDark ? 0.25 : 0.04,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
          elevation: 2,
        },
        style,
      ]}
      {...props}
    >
      {children}
    </View>
  );
}

export function PrimaryButton({
  title,
  onPress,
  loading = false,
  disabled = false,
  variant = "primary",
  testID,
}: {
  title: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: "primary" | "secondary" | "outline" | "danger";
  testID?: string;
}) {
  const colors = useThemeStore((s) => s.colors);
  const bgMap = {
    primary: colors.emerald,
    secondary: colors.surfaceAlt,
    outline: "transparent",
    danger: colors.rose,
  };
  const fgMap = {
    primary: "#ffffff",
    secondary: colors.emeraldText,
    outline: colors.text,
    danger: "#ffffff",
  };

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => ({
        minHeight: 46,
        borderRadius: 14,
        backgroundColor: bgMap[variant],
        borderWidth: variant === "outline" ? 1 : 0,
        borderColor: colors.border,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 16,
        flexDirection: "row",
        gap: 8,
        opacity: disabled || loading ? 0.55 : pressed ? 0.85 : 1,
      })}
    >
      {loading && <ActivityIndicator size="small" color={fgMap[variant]} />}
      <Text style={{ color: fgMap[variant], fontWeight: "700", fontSize: 14 }}>{title}</Text>
    </Pressable>
  );
}

export function BadgePill({
  label,
  tone = "emerald",
}: {
  label: string;
  tone?: "emerald" | "amber" | "rose" | "sky" | "slate";
}) {
  const colors = useThemeStore((s) => s.colors);
  const map = {
    emerald: { bg: colors.emeraldLight, fg: colors.emeraldText },
    amber: { bg: colors.amberBg, fg: colors.amber },
    rose: { bg: colors.roseBg, fg: colors.rose },
    sky: { bg: colors.isDark ? "#082f49" : "#e0f2fe", fg: colors.sky },
    slate: { bg: colors.isDark ? "#1e293b" : "#f1f5f9", fg: colors.muted },
  }[tone];
  return (
    <View style={{ backgroundColor: map.bg, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
      <Text style={{ color: map.fg, fontSize: 11, fontWeight: "700" }}>{label}</Text>
    </View>
  );
}

export function ProgressBar({
  value,
  max,
  color,
}: {
  value: number | null | undefined;
  max: number;
  color?: string;
}) {
  const colors = useThemeStore((s) => s.colors);
  const pct = !value || max <= 0 ? 0 : Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <View
      style={{
        height: 8,
        borderRadius: 999,
        backgroundColor: colors.isDark ? "#1e293b" : "#e2e8f0",
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height: "100%",
          width: `${pct}%`,
          backgroundColor: color || colors.emerald,
          borderRadius: 999,
        }}
      />
    </View>
  );
}

export function InputField({
  label,
  error,
  style,
  multiline,
  ...restProps
}: TextInputProps & { label: string; error?: string }) {
  const colors = useThemeStore((s) => s.colors);
  const inputTextColor = colors.text;
  const inputBg = colors.isDark ? "#020617" : "#ffffff";
  return (
    <View style={{ gap: 5 }}>
      <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.muted}
        selectionColor={colors.emerald}
        cursorColor={colors.emerald}
        underlineColorAndroid="transparent"
        multiline={multiline ?? false}
        {...restProps}
        style={[
          {
            minHeight: 46,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: error ? colors.rose : colors.border,
            backgroundColor: inputBg,
            paddingHorizontal: 14,
            paddingVertical: 11,
            fontSize: 15,
            color: inputTextColor,
            textAlignVertical: multiline ? "top" : "center",
          },
          style,
        ]}
      />
      {error ? <Text style={{ fontSize: 11, color: colors.rose, fontWeight: "600" }}>{error}</Text> : null}
    </View>
  );
}

export function AlertBox({
  title,
  message,
  tone = "info",
}: {
  title?: string;
  message: string;
  tone?: "info" | "warning" | "error" | "success";
}) {
  const colors = useThemeStore((s) => s.colors);
  const bg =
    tone === "error"
      ? colors.roseBg
      : tone === "warning"
      ? colors.amberBg
      : colors.surfaceAlt;
  const fg =
    tone === "error" ? colors.rose : tone === "warning" ? colors.amber : colors.emeraldText;
  return (
    <View
      style={{
        backgroundColor: bg,
        borderRadius: 12,
        padding: 12,
        borderWidth: 1,
        borderColor: fg,
      }}
    >
      {title ? <Text style={{ fontSize: 12, fontWeight: "700", color: fg }}>{title}</Text> : null}
      <Text style={{ fontSize: 12, color: fg, marginTop: title ? 3 : 0 }}>{message}</Text>
    </View>
  );
}

export function EmptyState({ title, subtitle }: { title: string; subtitle: string }) {
  const colors = useThemeStore((s) => s.colors);
  return (
    <Card style={{ alignItems: "center", paddingVertical: 28 }}>
      <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>{title}</Text>
      <Text style={{ fontSize: 12, color: colors.muted, textAlign: "center", marginTop: 6 }}>{subtitle}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
});
