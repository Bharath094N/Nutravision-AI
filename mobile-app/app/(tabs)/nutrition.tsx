import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import {
  Apple,
  BookOpen,
  CalendarDays,
  Droplets,
  GitCompare,
  History,
  MessageSquareHeart,
  ShoppingBasket,
  Target,
} from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useOfflineStore } from "@/store/offlineStore";
import { useThemeStore } from "@/store/themeStore";
import type { DailyNutritionDashboard } from "@/types/api";
import { formatNutrientValue, todayISO } from "@/utils/format";
import {
  AlertBox,
  BadgePill,
  Card,
  EmptyState,
  PrimaryButton,
  ProgressBar,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";
import { CalorieRingChart, WeeklyBarChart } from "@/components/charts/NutritionCharts";

interface MicroRow {
  code: string;
  name: string;
  unit: string;
  amount: number | null;
  rda: number | null;
  pct_rda: number | null;
  is_unavailable: boolean;
  is_partial: boolean;
}

interface MicroResp {
  date_str: string;
  vitamins: MicroRow[];
  minerals: MicroRow[];
  disclaimer: string;
}

interface PeriodReport {
  window_days: number;
  start_date: string;
  end_date: string;
  days_logged: number;
  food_diversity_score: number;
  meal_consistency_score: number;
  avg_nutrition: { macronutrients: Record<string, number | null> };
  daily_trends: Array<{ date: string; calories: number | null; protein: number | null; fiber: number | null }>;
  insights: string[];
  disclaimer: string;
  workout_summary?: {
    workouts_completed: number;
    total_duration_min: number;
    estimated_workout_energy_burned_kcal: number;
    note: string;
  };
}

type NutritionViewTab = "daily" | "micronutrients" | "weekly" | "monthly";

export default function NutritionHubScreen() {
  const colors = useThemeStore((s) => s.colors);
  const { isOnline, cachedDaily, enqueueAction } = useOfflineStore();
  const queryClient = useQueryClient();
  const router = useRouter();
  const dateStr = todayISO();
  const [tab, setTab] = useState<NutritionViewTab>("daily");

  const dailyQuery = useQuery({
    queryKey: ["daily-nutrition", dateStr],
    queryFn: () => apiRequest<DailyNutritionDashboard>(`/nutrition/daily?date_str=${dateStr}`),
  });

  const microQuery = useQuery({
    queryKey: ["micronutrients", dateStr],
    queryFn: () => apiRequest<MicroResp>(`/nutrition/micronutrients?date_str=${dateStr}`),
  });

  const weeklyQuery = useQuery({
    queryKey: ["nutrition-weekly"],
    queryFn: () => apiRequest<PeriodReport>("/nutrition/weekly"),
    enabled: tab === "weekly",
  });

  const monthlyQuery = useQuery({
    queryKey: ["nutrition-monthly"],
    queryFn: () => apiRequest<PeriodReport>("/nutrition/monthly?days=30"),
    enabled: tab === "monthly",
  });

  const daily = dailyQuery.data || cachedDaily;
  const macros = daily?.total_nutrition?.macronutrients || {};

  const handleWaterAdd = async (amount_ml: number) => {
    if (!isOnline) {
      await enqueueAction({
        type: "log_water",
        endpoint: "/water",
        payload: { amount_ml, date_str: dateStr },
        label: `Log ${amount_ml} ml water`,
      });
      return;
    }
    try {
      await apiRequest("/water", { method: "POST", data: { amount_ml, date_str: dateStr } });
      await queryClient.invalidateQueries({ queryKey: ["daily-nutrition", dateStr] });
    } catch {
      await enqueueAction({
        type: "log_water",
        endpoint: "/water",
        payload: { amount_ml, date_str: dateStr },
        label: `Log ${amount_ml} ml water`,
      });
    }
  };

  const quickTools = [
    { label: "Food Search & Log", route: "/nutrition/foods", icon: Apple },
    { label: "Compare Foods", route: "/nutrition/compare", icon: GitCompare },
    { label: "Meal History", route: "/nutrition/history", icon: History },
    { label: "Goals & Weight", route: "/nutrition/goals", icon: Target },
    { label: "7-Day Planner", route: "/nutrition/meal-planner", icon: CalendarDays },
    { label: "Recipes", route: "/nutrition/recipes", icon: BookOpen },
    { label: "Grocery List", route: "/nutrition/grocery-list", icon: ShoppingBasket },
    { label: "AI Coach Chat", route: "/nutrition/assistant", icon: MessageSquareHeart },
  ] as const;

  return (
    <ScreenContainer
      refreshing={dailyQuery.isRefetching || microQuery.isRefetching}
      onRefresh={() => {
        void dailyQuery.refetch();
        void microQuery.refetch();
        if (tab === "weekly") void weeklyQuery.refetch();
        if (tab === "monthly") void monthlyQuery.refetch();
      }}
    >
      {/* Quick Navigation Strip */}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {quickTools.map((tool) => {
          const IconComp = tool.icon;
          return (
            <Pressable
              key={tool.route}
              onPress={() => router.push(tool.route)}
              style={{
                width: "48.8%",
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderWidth: 1,
                borderRadius: 14,
                padding: 12,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <IconComp size={16} color={colors.emerald} />
              <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>{tool.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {/* Period / Domain Segment Switch */}
      <View style={{ flexDirection: "row", gap: 6 }}>
        {(
          [
            { key: "daily", label: "Daily" },
            { key: "micronutrients", label: "Micronutrients" },
            { key: "weekly", label: "Weekly" },
            { key: "monthly", label: "Monthly" },
          ] as const
        ).map((item) => {
          const active = tab === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => setTab(item.key)}
              style={{
                flex: 1,
                paddingVertical: 9,
                borderRadius: 10,
                backgroundColor: active ? colors.emerald : colors.surface,
                borderWidth: 1,
                borderColor: active ? colors.emerald : colors.border,
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: active ? "#fff" : colors.text }}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {tab === "daily" && (
        <>
          {daily ? (
            <>
              <Card>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Daily Energy & Targets</Text>
                  <BadgePill label={`${daily.meal_count} meals`} />
                </View>
                <CalorieRingChart
                  consumed={daily.calories_consumed}
                  target={daily.calories_target}
                  remaining={daily.calories_remaining}
                />
              </Card>

              <Card style={{ gap: 10 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
                  Complete Macronutrient Profile
                </Text>
                {[
                  { label: "Protein", val: macros.protein, unit: "g", max: daily.goal?.protein_g || 75 },
                  {
                    label: "Total Carbohydrates",
                    val: macros.total_carbohydrates,
                    unit: "g",
                    max: daily.goal?.carbs_g || 240,
                  },
                  {
                    label: "Dietary Fiber",
                    val: macros.dietary_fiber,
                    unit: "g",
                    max: daily.goal?.fiber_g || 30,
                  },
                  { label: "Total Fat", val: macros.total_fats, unit: "g", max: daily.goal?.fat_g || 65 },
                  { label: "Healthy Fats (MUFA+PUFA)", val: macros.healthy_fats, unit: "g", max: daily.goal?.healthy_fat_g || 40 },
                ].map((m) => (
                  <View key={m.label} style={{ gap: 4 }}>
                    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                      <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>{m.label}</Text>
                      <Text style={{ fontSize: 12, color: colors.muted }}>
                        {formatNutrientValue(m.val, m.unit)} / {m.max} {m.unit}
                      </Text>
                    </View>
                    <ProgressBar value={m.val} max={m.max} />
                  </View>
                ))}

                <View
                  style={{
                    borderTopWidth: 1,
                    borderTopColor: colors.border,
                    paddingTop: 10,
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  {[
                    { label: "Saturated Fat", val: macros.saturated_fats, unit: "g" },
                    { label: "Trans Fat", val: macros.trans_fats, unit: "g" },
                    { label: "Total Sugar", val: macros.total_sugar, unit: "g" },
                    { label: "Added Sugar", val: macros.added_sugar, unit: "g" },
                    { label: "Cholesterol", val: macros.cholesterol, unit: "mg" },
                    { label: "Omega-3", val: macros.omega_3, unit: "g" },
                    { label: "Omega-6", val: macros.omega_6, unit: "g" },
                  ].map((d) => (
                    <View
                      key={d.label}
                      style={{
                        width: "48%",
                        backgroundColor: colors.surfaceAlt,
                        borderRadius: 10,
                        padding: 10,
                      }}
                    >
                      <Text style={{ fontSize: 11, color: colors.muted }}>{d.label}</Text>
                      <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text, marginTop: 2 }}>
                        {formatNutrientValue(d.val, d.unit)}
                      </Text>
                    </View>
                  ))}
                </View>
              </Card>

              <Card style={{ gap: 10 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Droplets size={17} color={colors.sky} />
                    <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>Hydration Tracking</Text>
                  </View>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: colors.sky }}>
                    {daily.water_ml} / {daily.water_target_ml} ml
                  </Text>
                </View>
                <ProgressBar value={daily.water_ml} max={daily.water_target_ml} color={colors.sky} />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <PrimaryButton title="+ 250 ml" variant="secondary" onPress={() => void handleWaterAdd(250)} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <PrimaryButton title="+ 500 ml" variant="secondary" onPress={() => void handleWaterAdd(500)} />
                  </View>
                </View>
              </Card>
            </>
          ) : (
            <EmptyState
              title="No daily nutrition log yet"
              subtitle="Scan a food plate or add a verified food item to populate today's nutrition calculations."
            />
          )}
        </>
      )}

      {tab === "micronutrients" && (
        <>
          <AlertBox
            tone="info"
            title="Reference Intake & Missing Data Policy"
            message={
              microQuery.data?.disclaimer ||
              "Missing micronutrient composition records are strictly labeled 'Unavailable', never estimated as zero. These totals do not diagnose medical deficiencies."
            }
          />
          {microQuery.data ? (
            <>
              {(
                [
                  { title: "13 Vitamins Breakdown", rows: microQuery.data.vitamins },
                  { title: "11 Essential Minerals Breakdown", rows: microQuery.data.minerals },
                ] as const
              ).map((section) => (
                <Card key={section.title} style={{ gap: 10 }}>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>{section.title}</Text>
                  {section.rows.map((row) => (
                    <View
                      key={row.code}
                      style={{
                        borderBottomWidth: 1,
                        borderBottomColor: colors.border,
                        paddingBottom: 8,
                        gap: 4,
                      }}
                    >
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                        <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>{row.name}</Text>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          {row.is_partial && <BadgePill tone="amber" label="Partial" />}
                          {row.is_unavailable ? (
                            <BadgePill tone="slate" label="Unavailable" />
                          ) : (
                            <Text style={{ fontSize: 12, fontWeight: "700", color: colors.emeraldText }}>
                              {formatNutrientValue(row.amount, row.unit)}
                              {row.pct_rda !== null ? ` (${row.pct_rda}%)` : ""}
                            </Text>
                          )}
                        </View>
                      </View>
                      {!row.is_unavailable && row.rda ? (
                        <ProgressBar value={row.amount} max={row.rda} />
                      ) : null}
                    </View>
                  ))}
                </Card>
              ))}
            </>
          ) : (
            <EmptyState
              title="Micronutrient records loading"
              subtitle="Pull down to refresh today's vitamin and mineral breakdown."
            />
          )}
        </>
      )}

      {(tab === "weekly" || tab === "monthly") && (
        <>
          {(() => {
            const report = tab === "weekly" ? weeklyQuery.data : monthlyQuery.data;
            if (!report) {
              return (
                <EmptyState
                  title={`Loading ${tab} report...`}
                  subtitle="Aggregating your confirmed meals via Pandas & NumPy analytics."
                />
              );
            }
            const trendSlice = report.daily_trends.slice(-7);
            return (
              <>
                <Card style={{ gap: 10 }}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
                      {tab === "weekly" ? "7-Day Calorie Trend" : `30-Day Trend (${report.days_logged} logged days)`}
                    </Text>
                    <BadgePill label={`${report.days_logged}/${report.window_days} days`} />
                  </View>
                  <WeeklyBarChart
                    data={trendSlice.map((d) => ({ label: d.date.slice(5), value: d.calories || 0 }))}
                    unit="kcal"
                  />
                </Card>

                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Card style={{ flex: 1 }}>
                    <Text style={{ fontSize: 11, color: colors.muted }}>Food Diversity</Text>
                    <Text style={{ fontSize: 20, fontWeight: "800", color: colors.emerald }}>
                      {report.food_diversity_score}/100
                    </Text>
                  </Card>
                  <Card style={{ flex: 1 }}>
                    <Text style={{ fontSize: 11, color: colors.muted }}>Consistency</Text>
                    <Text style={{ fontSize: 20, fontWeight: "800", color: colors.sky }}>
                      {report.meal_consistency_score}/100
                    </Text>
                  </Card>
                </View>

                {report.workout_summary ? (
                  <Card style={{ gap: 6, backgroundColor: colors.surfaceAlt }}>
                    <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>
                      Weekly Activity Expenditure (Separate Track)
                    </Text>
                    <Text style={{ fontSize: 13, fontWeight: "700", color: colors.emerald }}>
                      {report.workout_summary.workouts_completed} workouts ·{" "}
                      {report.workout_summary.total_duration_min} min · ~
                      {report.workout_summary.estimated_workout_energy_burned_kcal} kcal est. burn
                    </Text>
                    <Text style={{ fontSize: 11, color: colors.muted }}>{report.workout_summary.note}</Text>
                  </Card>
                ) : null}

                <Card style={{ gap: 8 }}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>Average Daily Intake</Text>
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    Calories:{" "}
                    {formatNutrientValue(report.avg_nutrition.macronutrients.calories, "kcal", 0)} · Protein:{" "}
                    {formatNutrientValue(report.avg_nutrition.macronutrients.protein, "g")} · Fiber:{" "}
                    {formatNutrientValue(report.avg_nutrition.macronutrients.dietary_fiber, "g")}
                  </Text>
                  {report.insights.map((msg, idx) => (
                    <Text key={idx} style={{ fontSize: 12, color: colors.text }}>
                      • {msg}
                    </Text>
                  ))}
                  <Text style={{ fontSize: 11, color: colors.muted, marginTop: 4 }}>{report.disclaimer}</Text>
                </Card>
              </>
            );
          })()}
        </>
      )}
    </ScreenContainer>
  );
}
