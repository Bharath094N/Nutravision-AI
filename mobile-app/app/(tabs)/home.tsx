import React, { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "expo-router";
import { Camera, Droplets, Dumbbell, MessageSquareHeart, Plus, Sparkles } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useOfflineStore } from "@/store/offlineStore";
import { useThemeStore } from "@/store/themeStore";
import type { DailyNutritionDashboard, FitnessDashboardResponse } from "@/types/api";
import { formatNutrientValue, todayISO } from "@/utils/format";
import {
  AlertBox,
  BadgePill,
  Card,
  PrimaryButton,
  ProgressBar,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";
import { CalorieRingChart, WeeklyBarChart } from "@/components/charts/NutritionCharts";

interface WeeklyTrendResp {
  daily_trends: Array<{ date: string; calories: number | null; protein: number | null }>;
}

interface UnifiedRecsResp {
  workouts_completed_today: number;
  recommendations: Array<{ category: string; title: string; message: string }>;
}

interface RecentWorkoutsResp {
  items: Array<{
    id: string;
    workout_name: string;
    exercise_name: string;
    sets: number;
    repetitions: number;
    workout_date: string;
  }>;
}

export default function HomeDashboardScreen() {
  const colors = useThemeStore((s) => s.colors);
  const { isOnline, cachedDaily, cachedFitness, saveDailyCache, saveFitnessCache, enqueueAction } =
    useOfflineStore();
  const queryClient = useQueryClient();
  const dateStr = todayISO();

  const dailyQuery = useQuery({
    queryKey: ["daily-nutrition", dateStr],
    queryFn: () => apiRequest<DailyNutritionDashboard>(`/nutrition/daily?date_str=${dateStr}`),
  });

  const weeklyQuery = useQuery({
    queryKey: ["weekly-analytics"],
    queryFn: () => apiRequest<WeeklyTrendResp>("/analytics/weekly"),
  });

  const fitnessQuery = useQuery({
    queryKey: ["fitness-dashboard"],
    queryFn: () => apiRequest<FitnessDashboardResponse>("/fitness/dashboard"),
  });

  const recsQuery = useQuery({
    queryKey: ["unified-recommendations"],
    queryFn: () => apiRequest<UnifiedRecsResp>("/nutrition/recommendations"),
  });

  const recentWorkoutsQuery = useQuery({
    queryKey: ["workout-logs", "home-preview"],
    queryFn: () => apiRequest<RecentWorkoutsResp>("/workouts?limit=3"),
  });

  useEffect(() => {
    if (dailyQuery.data) void saveDailyCache(dailyQuery.data);
  }, [dailyQuery.data, saveDailyCache]);

  useEffect(() => {
    if (fitnessQuery.data) void saveFitnessCache(fitnessQuery.data);
  }, [fitnessQuery.data, saveFitnessCache]);

  const daily = dailyQuery.data || cachedDaily;
  const fitness = fitnessQuery.data || cachedFitness;
  const macros = daily?.total_nutrition?.macronutrients || {};

  const handleLogWater = async (amount_ml: number) => {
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

  const refreshAll = () => {
    void Promise.all([
      dailyQuery.refetch(),
      weeklyQuery.refetch(),
      fitnessQuery.refetch(),
      recsQuery.refetch(),
      recentWorkoutsQuery.refetch(),
    ]);
  };

  return (
    <ScreenContainer refreshing={dailyQuery.isRefetching} onRefresh={refreshAll}>
      {/* Quick Actions Strip */}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Link href="/(tabs)/scan" asChild>
          <Pressable
            style={{
              flex: 1,
              backgroundColor: colors.emerald,
              borderRadius: 14,
              paddingVertical: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <Camera size={16} color="#ffffff" />
            <Text style={{ color: "#ffffff", fontWeight: "700", fontSize: 13 }}>Scan Meal</Text>
          </Pressable>
        </Link>
        <Link href="/nutrition/foods" asChild>
          <Pressable
            style={{
              flex: 1,
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 14,
              paddingVertical: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <Plus size={16} color={colors.emerald} />
            <Text style={{ color: colors.text, fontWeight: "700", fontSize: 13 }}>Log Food</Text>
          </Pressable>
        </Link>
        <Link href="/nutrition/assistant" asChild>
          <Pressable
            style={{
              backgroundColor: colors.surfaceAlt,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 14,
              paddingHorizontal: 14,
              paddingVertical: 12,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <MessageSquareHeart size={18} color={colors.emerald} />
          </Pressable>
        </Link>
      </View>

      {dailyQuery.error && !daily ? (
        <AlertBox
          tone="error"
          title="Could not load today's nutrition summary"
          message="Check your network connection or API URL and pull down to retry."
        />
      ) : null}

      {/* Calories & Macros */}
      {daily ? (
        <Card style={{ gap: 14 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ fontSize: 16, fontWeight: "700", color: colors.text }}>Today&apos;s Nutrition</Text>
            <BadgePill label={`${daily.meal_count} meal(s)`} />
          </View>

          <CalorieRingChart
            consumed={daily.calories_consumed}
            target={daily.calories_target}
            remaining={daily.calories_remaining}
          />

          <View style={{ gap: 10 }}>
            {[
              { label: "Protein", val: macros.protein, target: daily.goal.protein_g, color: colors.emerald },
              { label: "Carbohydrates", val: macros.total_carbohydrates, target: daily.goal.carbs_g, color: colors.sky },
              { label: "Dietary Fiber", val: macros.dietary_fiber, target: daily.goal.fiber_g, color: "#0d9488" },
              { label: "Total Fats", val: macros.total_fats, target: daily.goal.fat_g, color: colors.amber },
            ].map((row) => (
              <View key={row.label} style={{ gap: 4 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>{row.label}</Text>
                  <Text style={{ fontSize: 12, color: colors.muted }}>
                    {formatNutrientValue(row.val, "g")} / {row.target} g
                  </Text>
                </View>
                <ProgressBar value={row.val} max={row.target} color={row.color} />
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      {/* Water Intake */}
      {daily ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Droplets size={18} color={colors.sky} />
              <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Water Intake</Text>
            </View>
            <Text style={{ fontSize: 13, fontWeight: "700", color: colors.sky }}>
              {daily.water_ml} / {daily.water_target_ml} ml
            </Text>
          </View>
          <ProgressBar value={daily.water_ml} max={daily.water_target_ml} color={colors.sky} />
          <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
            <View style={{ flex: 1 }}>
              <PrimaryButton title="+250 ml" variant="secondary" onPress={() => void handleLogWater(250)} />
            </View>
            <View style={{ flex: 1 }}>
              <PrimaryButton title="+500 ml" variant="outline" onPress={() => void handleLogWater(500)} />
            </View>
          </View>
        </Card>
      ) : null}

      {/* Today's Workout Card */}
      {fitness ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Dumbbell size={18} color={colors.emerald} />
              <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Today&apos;s Workout</Text>
            </View>
            <BadgePill label={`${fitness.summary.streak_days}d Streak`} tone="emerald" />
          </View>
          <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>
            {fitness.today_workout?.title || "Rest & Recovery"}
          </Text>
          <Text style={{ fontSize: 12, color: colors.muted }}>
            Weekly completion: {fitness.summary.completion_percentage}% ({fitness.summary.completed_workouts_week}/
            {fitness.summary.scheduled_workouts_week}) · Est. Burn:{" "}
            {Math.round(fitness.summary.estimated_calories_burned_today)} kcal today
          </Text>
          {recentWorkoutsQuery.data?.items?.length ? (
            <View style={{ gap: 2 }}>
              {recentWorkoutsQuery.data.items.slice(0, 2).map((w) => (
                <Text key={w.id} style={{ fontSize: 11, color: colors.muted }}>
                  • Saved log ({w.workout_date}): {w.workout_name} — {w.exercise_name} ({w.sets}x{w.repetitions})
                </Text>
              ))}
            </View>
          ) : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Link href={`/fitness/workout/${fitness.today_day_of_week || "monday"}`} asChild>
                <Pressable
                  style={{
                    minHeight: 42,
                    borderRadius: 12,
                    backgroundColor: colors.emerald,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: "#ffffff", fontWeight: "700", fontSize: 13 }}>Open Workout</Text>
                </Pressable>
              </Link>
            </View>
            <View style={{ flex: 1 }}>
              <Link href="/fitness/trainer-3d" asChild>
                <Pressable
                  style={{
                    minHeight: 42,
                    borderRadius: 12,
                    backgroundColor: colors.surfaceAlt,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: colors.emeraldText, fontWeight: "700", fontSize: 13 }}>3D Trainer</Text>
                </Pressable>
              </Link>
            </View>
          </View>
        </Card>
      ) : null}

      {/* Daily Meals Summary */}
      {daily ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Daily Meals</Text>
            <Link href="/nutrition/history" asChild>
              <Pressable>
                <Text style={{ fontSize: 12, fontWeight: "700", color: colors.emerald }}>View All</Text>
              </Pressable>
            </Link>
          </View>
          {(["breakfast", "lunch", "dinner", "snacks"] as const).map((slot) => {
            const list = daily.meals_by_type?.[slot] || [];
            return (
              <View
                key={slot}
                style={{
                  borderTopWidth: 1,
                  borderTopColor: colors.border,
                  paddingTop: 8,
                  gap: 3,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", textTransform: "capitalize", color: colors.text }}>
                  {slot} ({list.length})
                </Text>
                {list.length === 0 ? (
                  <Text style={{ fontSize: 11, color: colors.muted }}>No meal logged</Text>
                ) : (
                  list.map((m) => (
                    <Text key={m.id} style={{ fontSize: 12, color: colors.muted }}>
                      • {m.meal_name} — {formatNutrientValue(m.total_nutrition?.macronutrients?.calories, "kcal", 0)}
                    </Text>
                  ))
                )}
              </View>
            );
          })}
        </Card>
      ) : null}

      {/* Weekly Nutrition Trend */}
      {weeklyQuery.data?.daily_trends?.length ? (
        <Card style={{ gap: 8 }}>
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>7-Day Calorie Trend</Text>
          <WeeklyBarChart
            data={weeklyQuery.data.daily_trends.map((d) => ({
              label: d.date.slice(5),
              value: d.calories ?? 0,
            }))}
            unit="kcal"
          />
        </Card>
      ) : null}

      {/* Unified AI Recommendations & Nutrient Gaps */}
      {(recsQuery.data?.recommendations?.length || daily?.gap_insights?.length) ? (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Sparkles size={16} color={colors.emerald} />
            <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>AI Nutrition & Recovery Insights</Text>
          </View>
          {(recsQuery.data?.recommendations || []).map((r, i) => (
            <AlertBox key={`rec-${i}`} tone="info" title={r.title} message={r.message} />
          ))}
          {(daily?.gap_insights || []).map((g, i) => (
            <AlertBox
              key={`gap-${i}`}
              tone={g.priority === "high" ? "warning" : "info"}
              title={g.nutrient}
              message={g.message}
            />
          ))}
        </Card>
      ) : null}
    </ScreenContainer>
  );
}
