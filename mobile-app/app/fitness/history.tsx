import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dumbbell, History, Pencil, PlusCircle, Trash2, Trophy } from "lucide-react-native";
import { Alert, Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import { todayISO } from "@/utils/format";
import {
  AlertBox,
  BadgePill,
  Card,
  EmptyState,
  InputField,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";
import { WeeklyBarChart } from "@/components/charts/NutritionCharts";

interface WorkoutLogDoc {
  id: string;
  workout_name: string;
  exercise_name: string;
  sets: number;
  repetitions: number;
  weight: number;
  volume_kg?: number;
  duration: number;
  workout_date: string;
  notes?: string | null;
}

interface WorkoutStats {
  total_workouts: number;
  total_volume_kg: number;
  total_duration_min: number;
  personal_records: Array<{
    exercise_name: string;
    max_weight_kg: number;
    best_volume_kg: number;
    max_reps: number;
    best_date?: string;
  }>;
}

interface FitnessProgressResp {
  summary: {
    completed_workouts_week: number;
    streak_days: number;
    completion_percentage: number;
    total_duration_min_week: number;
    estimated_calories_burned_week: number;
    total_lifetime_completions: number;
  };
  recent_completions: Array<{
    id: string;
    date_str: string;
    day_title?: string;
    duration_min: number;
    estimated_calories_burned: number;
    completed_exercises_count: number;
  }>;
  weekly_trends: Array<{
    week_start: string;
    completed_sessions: number;
    total_duration_min: number;
    estimated_calories_burned: number;
  }>;
}

export default function WorkoutHistoryScreen() {
  const colors = useThemeStore((s) => s.colors);
  const queryClient = useQueryClient();

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [workoutName, setWorkoutName] = useState("");
  const [exerciseName, setExerciseName] = useState("");
  const [sets, setSets] = useState("3");
  const [reps, setReps] = useState("10");
  const [weight, setWeight] = useState("20");
  const [duration, setDuration] = useState("35");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [workoutLimit, setWorkoutLimit] = useState(25);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);

  const progressQuery = useQuery({
    queryKey: ["fitness-progress"],
    queryFn: () => apiRequest<FitnessProgressResp>("/fitness/progress"),
  });

  const workoutsQuery = useQuery({
    queryKey: ["workout-logs", workoutLimit],
    queryFn: () =>
      apiRequest<{
        items: WorkoutLogDoc[];
        has_more?: boolean;
        total?: number;
        stats?: WorkoutStats;
      }>(`/workouts?limit=${workoutLimit}&skip=0`),
  });

  const resetForm = () => {
    setEditingId(null);
    setWorkoutName("");
    setExerciseName("");
    setSets("3");
    setReps("10");
    setWeight("20");
    setDuration("35");
    setNotes("");
    setShowForm(false);
  };

  const openEdit = (w: WorkoutLogDoc) => {
    setEditingId(w.id);
    setWorkoutName(w.workout_name);
    setExerciseName(w.exercise_name);
    setSets(String(w.sets));
    setReps(String(w.repetitions));
    setWeight(String(w.weight));
    setDuration(String(w.duration));
    setNotes(w.notes || "");
    setShowForm(true);
    setFeedback(null);
  };

  const handleSaveWorkout = async () => {
    const wn = workoutName.trim();
    const en = exerciseName.trim();
    const setsNum = Math.max(1, parseInt(sets, 10) || 0);
    const repsNum = Math.max(1, parseInt(reps, 10) || 0);
    const weightNum = Math.max(0, Number(weight) || 0);
    const durNum = Math.max(1, Number(duration) || 30);

    if (!wn || !en) {
      setFeedback({ tone: "error", text: "Enter both workout name and exercise name." });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const payload = {
        workout_name: wn,
        exercise_name: en,
        sets: setsNum,
        repetitions: repsNum,
        weight: weightNum,
        duration: durNum,
        workout_date: todayISO(),
        notes: notes.trim() || undefined,
      };
      if (editingId) {
        await apiRequest(`/workouts/${editingId}`, { method: "PUT", data: payload });
        setFeedback({ tone: "success", text: `Updated '${wn}'.` });
      } else {
        await apiRequest("/workouts", { method: "POST", data: payload });
        setFeedback({ tone: "success", text: `Saved workout '${wn}'.` });
      }
      resetForm();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workout-logs"] }),
        queryClient.invalidateQueries({ queryKey: ["fitness-progress"] }),
      ]);
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Could not save workout log.",
      });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = (id: string, name: string) => {
    Alert.alert("Delete Workout Log", `Remove '${name}' from your workout history?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void (async () => {
            try {
              await apiRequest(`/workouts/${id}`, { method: "DELETE" });
              await queryClient.invalidateQueries({ queryKey: ["workout-logs"] });
              setFeedback({ tone: "info", text: `Deleted '${name}'.` });
            } catch (err) {
              setFeedback({
                tone: "error",
                text: err instanceof Error ? err.message : "Failed to delete workout.",
              });
            }
          })();
        },
      },
    ]);
  };

  const data = progressQuery.data;
  const savedWorkouts = workoutsQuery.data?.items || [];

  return (
    <ScreenContainer
      refreshing={progressQuery.isRefetching || workoutsQuery.isRefetching}
      onRefresh={() => {
        void progressQuery.refetch();
        void workoutsQuery.refetch();
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: colors.text }}>Workout History & Logbook</Text>
        <Pressable
          testID="workout-toggle-form-btn"
          onPress={() => {
            if (showForm && !editingId) {
              resetForm();
            } else {
              setEditingId(null);
              setShowForm(true);
            }
          }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            backgroundColor: colors.emerald,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 10,
          }}
        >
          <PlusCircle size={15} color="#ffffff" />
          <Text style={{ fontSize: 12, fontWeight: "700", color: "#ffffff" }}>
            {showForm ? "Close" : "Log Workout"}
          </Text>
        </Pressable>
      </View>

      {feedback ? <AlertBox tone={feedback.tone} message={feedback.text} /> : null}

      {showForm ? (
        <Card style={{ gap: 10, borderColor: colors.emerald, borderWidth: 1.5 }}>
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
            {editingId ? "Edit Workout Entry" : "Add Workout Entry"}
          </Text>
          <InputField
            label="Workout Name"
            placeholder="e.g. Push Strength"
            value={workoutName}
            onChangeText={setWorkoutName}
          />
          <InputField
            label="Exercise Name"
            placeholder="e.g. Dumbbell Bench Press"
            value={exerciseName}
            onChangeText={setExerciseName}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <InputField label="Sets" keyboardType="numeric" value={sets} onChangeText={setSets} />
            </View>
            <View style={{ flex: 1 }}>
              <InputField label="Reps" keyboardType="numeric" value={reps} onChangeText={setReps} />
            </View>
            <View style={{ flex: 1 }}>
              <InputField label="Weight (kg)" keyboardType="decimal-pad" value={weight} onChangeText={setWeight} />
            </View>
            <View style={{ flex: 1 }}>
              <InputField label="Min" keyboardType="decimal-pad" value={duration} onChangeText={setDuration} />
            </View>
          </View>
          <InputField label="Notes (optional)" placeholder="Felt strong, clean form" value={notes} onChangeText={setNotes} />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <PrimaryButton title="Cancel" variant="outline" onPress={resetForm} />
            </View>
            <View style={{ flex: 1 }}>
              <PrimaryButton
                testID="workout-save-btn"
                title={editingId ? "Update Workout" : "Save Workout"}
                loading={saving}
                onPress={() => void handleSaveWorkout()}
              />
            </View>
          </View>
        </Card>
      ) : null}

      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Dumbbell size={17} color={colors.emerald} />
            <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
              Saved Personal Workouts ({savedWorkouts.length})
            </Text>
          </View>
          {workoutsQuery.data?.stats ? (
            <BadgePill label={`${Math.round(workoutsQuery.data.stats.total_volume_kg)} kg vol`} tone="sky" />
          ) : null}
        </View>
        {workoutsQuery.data?.stats?.personal_records?.length ? (
          <View style={{ backgroundColor: colors.surfaceAlt, borderRadius: 12, padding: 10, gap: 4 }}>
            <Text style={{ fontSize: 12, fontWeight: "700", color: colors.emeraldText }}>
              Personal Records (PRs)
            </Text>
            {workoutsQuery.data.stats.personal_records.slice(0, 4).map((pr) => (
              <Text key={pr.exercise_name} style={{ fontSize: 11, color: colors.text }}>
                • {pr.exercise_name}: {pr.max_weight_kg} kg max · {pr.best_volume_kg} kg best vol ({pr.max_reps} reps)
              </Text>
            ))}
          </View>
        ) : null}
        {savedWorkouts.length ? (
          savedWorkouts.map((w) => (
            <View
              key={w.id}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                paddingVertical: 8,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
              }}
            >
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>
                  {w.workout_name} · {w.exercise_name}
                </Text>
                <Text style={{ fontSize: 11, color: colors.muted }}>
                  {w.workout_date} · {w.sets}x{w.repetitions} @ {w.weight} kg · {w.duration} min
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Pressable
                  accessibilityLabel={`Edit ${w.workout_name}`}
                  onPress={() => openEdit(w)}
                  style={{ padding: 4 }}
                >
                  <Pencil size={15} color={colors.emerald} />
                </Pressable>
                <Pressable
                  accessibilityLabel={`Delete ${w.workout_name}`}
                  onPress={() => confirmDelete(w.id, w.workout_name)}
                  style={{ padding: 4 }}
                >
                  <Trash2 size={15} color={colors.rose} />
                </Pressable>
              </View>
            </View>
          ))
        ) : (
          <Text style={{ fontSize: 12, color: colors.muted }}>
            No custom workouts logged yet. Tap Log Workout above to save an exercise session.
          </Text>
        )}
        {workoutsQuery.data?.has_more ? (
          <PrimaryButton
            title={`Load More Workouts (${savedWorkouts.length} / ${workoutsQuery.data.total ?? "..."})`}
            variant="outline"
            onPress={() => setWorkoutLimit((p) => p + 25)}
          />
        ) : null}
      </Card>

      {data ? (
        <>
          <Card style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Trophy size={17} color={colors.emerald} />
              <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Lifetime & Weekly Progress</Text>
            </View>
            <Text style={{ fontSize: 13, color: colors.text }}>
              Total completed guided sessions: {data.summary.total_lifetime_completions} · Current streak:{" "}
              {data.summary.streak_days} day(s)
            </Text>
          </Card>

          {data.weekly_trends?.length ? (
            <Card style={{ gap: 8 }}>
              <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>Weekly Workout Minutes</Text>
              <WeeklyBarChart
                data={data.weekly_trends.map((w) => ({
                  label: w.week_start.slice(5),
                  value: w.total_duration_min || 0,
                }))}
                unit="min"
              />
            </Card>
          ) : null}

          <Card style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <History size={17} color={colors.emerald} />
              <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>Completed Guided Sessions</Text>
            </View>
            {data.recent_completions.length ? (
              data.recent_completions.map((c) => (
                <View
                  key={c.id}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    paddingVertical: 8,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>
                      {c.day_title || "Workout Session"}
                    </Text>
                    <Text style={{ fontSize: 11, color: colors.muted }}>
                      {c.date_str} · {c.completed_exercises_count} exercises · {c.duration_min} min
                    </Text>
                  </View>
                  <BadgePill label={`~${Math.round(c.estimated_calories_burned)} kcal`} tone="amber" />
                </View>
              ))
            ) : (
              <Text style={{ fontSize: 12, color: colors.muted }}>No guided sessions completed yet.</Text>
            )}
          </Card>
        </>
      ) : (
        <EmptyState
          title="No guided sessions recorded yet"
          subtitle="Complete your first guided daily workout from the Fitness tab to populate your streak and logs."
        />
      )}
    </ScreenContainer>
  );
}
