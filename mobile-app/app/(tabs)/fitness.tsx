import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import {
  Activity,
  Box,
  Calendar,
  Camera,
  Dumbbell,
  Flame,
  History,
  Play,
  Sparkles,
  Trophy,
} from "lucide-react-native";
import { Alert, Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { notifyWorkoutPlanUpdate } from "@/services/notifications";
import { useOfflineStore } from "@/store/offlineStore";
import { useThemeStore } from "@/store/themeStore";
import type { FitnessDashboardResponse } from "@/types/api";
import {
  AlertBox,
  BadgePill,
  Card,
  EmptyState,
  PrimaryButton,
  ProgressBar,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

const LAST_PLAN_SIG_KEY = "nv_last_fitness_plan_sig";

export default function FitnessHubScreen() {
  const colors = useThemeStore((s) => s.colors);
  const { cachedFitness, saveFitnessCache } = useOfflineStore();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [goalType, setGoalType] = useState<string>("general_fitness");
  const [expLevel, setExpLevel] = useState<string>("beginner");
  const [savingGoal, setSavingGoal] = useState(false);
  const [previewPlan, setPreviewPlan] = useState<{
    message?: string;
    days?: Array<{ day_label: string; title: string; exercise_count?: number }>;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"info" | "success" | "error">("info");

  const fitnessQuery = useQuery({
    queryKey: ["fitness-dashboard"],
    queryFn: () => apiRequest<FitnessDashboardResponse>("/fitness/dashboard"),
  });

  useEffect(() => {
    const data = fitnessQuery.data;
    if (!data) return;
    void saveFitnessCache(data);
    if (data.fitness_goal) {
      setGoalType(data.fitness_goal.goal_type);
      setExpLevel(data.fitness_goal.experience_level);
    }
    if (data.plan?.id) {
      const sig = `${data.plan.id}:${data.plan.title}`;
      void AsyncStorage.getItem(LAST_PLAN_SIG_KEY).then((prev) => {
        if (prev && prev !== sig) {
          void notifyWorkoutPlanUpdate(data.plan?.title || "Weekly Plan");
        }
        return AsyncStorage.setItem(LAST_PLAN_SIG_KEY, sig);
      });
    }
  }, [fitnessQuery.data, saveFitnessCache]);

  const data = fitnessQuery.data || cachedFitness;

  const saveGoal = async () => {
    setSavingGoal(true);
    setNotice(null);
    try {
      await apiRequest("/fitness/goals", {
        method: "PUT",
        data: {
          goal_type: goalType,
          experience_level: expLevel,
          preferred_days_per_week: 5,
          session_duration_min: 35,
          available_equipment: ["bodyweight"],
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["fitness-dashboard"] });
      setNoticeTone("success");
      setNotice("Personal fitness goal updated.");
    } catch (err) {
      setNoticeTone("error");
      setNotice(err instanceof Error ? err.message : "Could not save fitness goal.");
    } finally {
      setSavingGoal(false);
    }
  };

  const generatePersonalizedPreview = async (activate = false) => {
    setSavingGoal(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        notice?: string;
        message?: string;
        days?: Array<{
          day_label?: string;
          day_of_week?: string;
          title: string;
          exercises?: unknown[];
          exercise_count?: number;
        }>;
        plan?: {
          title: string;
          days?: Array<{
            day_label?: string;
            day_of_week?: string;
            title: string;
            exercises?: unknown[];
            exercise_count?: number;
          }>;
        } | null;
      }>("/fitness/personalized-plan", {
        method: "POST",
        data: {
          goal_type: goalType,
          experience_level: expLevel,
          days_per_week: 5,
          available_equipment: ["bodyweight"],
          activate,
        },
      });
      if (activate) {
        setPreviewPlan(null);
        await queryClient.invalidateQueries({ queryKey: ["fitness-dashboard"] });
        setNoticeTone("success");
        setNotice(res.notice || res.message || "Personalized workout schedule activated cleanly.");
      } else {
        const rawDays = res.days || res.plan?.days || [];
        setPreviewPlan({
          message: res.notice || res.message,
          days: rawDays.map((d) => ({
            day_label:
              d.day_label ||
              (d.day_of_week ? d.day_of_week.slice(0, 1).toUpperCase() + d.day_of_week.slice(1) : "Day"),
            title: d.title,
            exercise_count: Array.isArray(d.exercises) ? d.exercises.length : d.exercise_count,
          })),
        });
      }
    } catch (err) {
      setNoticeTone("error");
      setNotice(err instanceof Error ? err.message : "Could not generate personalized plan.");
    } finally {
      setSavingGoal(false);
    }
  };

  const confirmActivatePersonalized = () => {
    if (data?.assignment_source === "admin_assigned") {
      Alert.alert(
        "Replace Admin-Assigned Plan?",
        "Your coach currently assigns this schedule. Activating a personalized plan will switch your active routine while preserving past completions.",
        [
          { text: "Keep Current Plan", style: "cancel" },
          { text: "Activate Personalized", onPress: () => void generatePersonalizedPreview(true) },
        ]
      );
    } else {
      void generatePersonalizedPreview(true);
    }
  };

  return (
    <ScreenContainer refreshing={fitnessQuery.isRefetching} onRefresh={() => void fitnessQuery.refetch()}>
      {/* Feature Tools Strip */}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Pressable
          onPress={() => router.push("/fitness/trainer-3d")}
          style={{
            flex: 1,
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 14,
            padding: 12,
            alignItems: "center",
            gap: 4,
          }}
        >
          <Box size={18} color={colors.emerald} />
          <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>3D Trainer</Text>
        </Pressable>
        <Pressable
          onPress={() => router.push("/fitness/form-coach")}
          style={{
            flex: 1,
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 14,
            padding: 12,
            alignItems: "center",
            gap: 4,
          }}
        >
          <Camera size={18} color={colors.sky} />
          <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>AI Form Coach</Text>
        </Pressable>
        <Pressable
          onPress={() => router.push("/fitness/history")}
          style={{
            flex: 1,
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 14,
            padding: 12,
            alignItems: "center",
            gap: 4,
          }}
        >
          <History size={18} color={colors.amber} />
          <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>History</Text>
        </Pressable>
      </View>

      {notice ? <AlertBox tone={noticeTone} message={notice} /> : null}

      {data ? (
        <>
          {/* Summary Stats */}
          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Trophy size={17} color={colors.emerald} />
                <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
                  {data.plan?.title || "Weekly Fitness Plan"}
                </Text>
              </View>
              <BadgePill label={`${data.summary.streak_days}d streak`} />
            </View>

            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: 12, padding: 10 }}>
                <Text style={{ fontSize: 11, color: colors.muted }}>Completed</Text>
                <Text style={{ fontSize: 16, fontWeight: "800", color: colors.emerald }}>
                  {data.summary.completed_workouts_week}/{data.summary.scheduled_workouts_week}
                </Text>
              </View>
              <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: 12, padding: 10 }}>
                <Text style={{ fontSize: 11, color: colors.muted }}>Duration</Text>
                <Text style={{ fontSize: 16, fontWeight: "800", color: colors.text }}>
                  {Math.round(data.summary.total_duration_min_week)} min
                </Text>
              </View>
              <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: 12, padding: 10 }}>
                <Text style={{ fontSize: 11, color: colors.muted }}>Est. Burn</Text>
                <Text style={{ fontSize: 16, fontWeight: "800", color: colors.amber }}>
                  {Math.round(data.summary.estimated_calories_burned_week)} kcal
                </Text>
              </View>
            </View>

            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>Weekly Adherence</Text>
                <Text style={{ fontSize: 12, fontWeight: "700", color: colors.emeraldText }}>
                  {Math.round(data.summary.completion_percentage)}% · {data.summary.missed_workouts_count} missed
                </Text>
              </View>
              <ProgressBar value={data.summary.completion_percentage} max={100} />
            </View>
            <Text style={{ fontSize: 11, color: colors.muted }}>{data.summary.calorie_note}</Text>
          </Card>

          {/* Today's Workout CTA */}
          {data.today_workout ? (
            <Card style={{ gap: 10, borderColor: colors.emerald, borderWidth: 1.5 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Flame size={17} color={colors.emerald} />
                  <Text style={{ fontSize: 15, fontWeight: "800", color: colors.text }}>
                    Today: {data.today_workout.title}
                  </Text>
                </View>
                <BadgePill label={data.today_day_of_week.toUpperCase()} />
              </View>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {data.today_workout.is_rest_day
                  ? "Scheduled recovery & mobility rest day."
                  : `${data.today_workout.exercises?.length || 0} exercises · Est. ${
                      data.today_workout.estimated_duration_min || 30
                    } min · Focus: ${data.today_workout.focus_area || "Full Body"}`}
              </Text>
              <PrimaryButton
                title={data.today_workout.is_rest_day ? "Open Recovery Guide" : "Open Today's Session"}
                onPress={() => router.push(`/fitness/workout/${data.today_day_of_week}`)}
              />
            </Card>
          ) : null}

          {/* Mon-Sun Schedule */}
          <Card style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Calendar size={17} color={colors.emerald} />
                <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
                  Monday – Sunday Schedule
                </Text>
              </View>
              <Text style={{ fontSize: 11, color: colors.muted }}>{data.assignment_source.replace("_", " ")}</Text>
            </View>
            {data.weekly_schedule.map((d) => (
              <Pressable
                key={d.day_of_week}
                onPress={() => router.push(`/fitness/workout/${d.day_of_week}`)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: d.is_today ? colors.emeraldLight : colors.surfaceAlt,
                  borderWidth: d.is_today ? 1 : 0,
                  borderColor: colors.emerald,
                }}
              >
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>
                    {d.day_label}: {d.title}
                  </Text>
                  <Text style={{ fontSize: 11, color: colors.muted }}>
                    {d.is_rest_day ? "Rest & Recovery" : `${d.exercises?.length || 0} exercises`}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  {d.week_session_status ? (
                    <BadgePill
                      label={d.week_session_status}
                      tone={d.week_session_status === "completed" ? "emerald" : "amber"}
                    />
                  ) : null}
                  <Play size={15} color={colors.emerald} />
                </View>
              </Pressable>
            ))}
          </Card>

          {/* Fitness Goal & Optional Personalized Plan */}
          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Activity size={17} color={colors.emerald} />
              <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
                Fitness Preferences & AI Routine Generator
              </Text>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {["general_fitness", "weight_management", "strength", "muscle_development", "endurance", "mobility"].map(
                (g) => (
                  <Pressable
                    key={g}
                    onPress={() => setGoalType(g)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 999,
                      backgroundColor: goalType === g ? colors.emerald : colors.surfaceAlt,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "700", color: goalType === g ? "#fff" : colors.text }}>
                      {g.replace("_", " ")}
                    </Text>
                  </Pressable>
                )
              )}
            </View>

            <View style={{ flexDirection: "row", gap: 6 }}>
              {["beginner", "intermediate", "advanced"].map((lvl) => (
                <Pressable
                  key={lvl}
                  onPress={() => setExpLevel(lvl)}
                  style={{
                    flex: 1,
                    paddingVertical: 7,
                    borderRadius: 10,
                    backgroundColor: expLevel === lvl ? colors.sky : colors.surfaceAlt,
                    alignItems: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "700",
                      color: expLevel === lvl ? "#fff" : colors.text,
                      textTransform: "capitalize",
                    }}
                  >
                    {lvl}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <PrimaryButton
                  title="Save Goal"
                  variant="outline"
                  loading={savingGoal}
                  onPress={() => void saveGoal()}
                />
              </View>
              <View style={{ flex: 1 }}>
                <PrimaryButton
                  title="Preview Custom Plan"
                  variant="secondary"
                  loading={savingGoal}
                  onPress={() => void generatePersonalizedPreview(false)}
                />
              </View>
            </View>

            {previewPlan ? (
              <View style={{ backgroundColor: colors.surfaceAlt, padding: 12, borderRadius: 12, gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Sparkles size={14} color={colors.emerald} />
                  <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
                    Personalized Preview Ready
                  </Text>
                </View>
                {(previewPlan.days || []).slice(0, 7).map((pd) => (
                  <Text key={pd.day_label} style={{ fontSize: 11, color: colors.muted }}>
                    • {pd.day_label}: {pd.title}
                  </Text>
                ))}
                <PrimaryButton title="Activate Personalized Plan" onPress={confirmActivatePersonalized} />
              </View>
            ) : null}
          </Card>
        </>
      ) : (
        <EmptyState
          title="No weekly workout plan assigned yet"
          subtitle="Ask your NutriVision administrator to publish a weekly schedule or preview a personalized plan."
        />
      )}
    </ScreenContainer>
  );
}
