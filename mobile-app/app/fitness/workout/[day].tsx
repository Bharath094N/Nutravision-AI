import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Check, Pause, Play, SkipForward, Timer } from "lucide-react-native";
import { Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useOfflineStore } from "@/store/offlineStore";
import { useThemeStore } from "@/store/themeStore";
import type { DayWorkoutPlan } from "@/types/api";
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
import { HumanoidTrainer3DMobile } from "@/components/HumanoidTrainer3DMobile";

interface DayWorkoutResp {
  day_of_week: string;
  workout: DayWorkoutPlan | null;
}

interface ActiveSession {
  id: string;
  status: string;
  completed_exercise_ids: string[];
  skipped_exercise_ids: string[];
}

export default function DailyWorkoutSessionScreen() {
  const { day } = useLocalSearchParams<{ day: string }>();
  const dayKey = (Array.isArray(day) ? day[0] : day || "monday").toLowerCase();
  const colors = useThemeStore((s) => s.colors);
  const { isOnline, cachedFitness, enqueueAction } = useOfflineStore();
  const router = useRouter();
  const queryClient = useQueryClient();

  const dayQuery = useQuery({
    queryKey: ["day-workout", dayKey],
    queryFn: () => apiRequest<DayWorkoutResp>(`/fitness/workout/today?day=${dayKey}`),
  });

  const fallbackDay = cachedFitness?.weekly_schedule?.find((d) => d.day_of_week === dayKey) || null;
  const workout = dayQuery.data?.workout || fallbackDay;
  const exercises = workout?.exercises || [];

  const [session, setSession] = useState<ActiveSession | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [restSec, setRestSec] = useState(0);
  const [finished, setFinished] = useState(false);
  const [feedbackNotes, setFeedbackNotes] = useState("");
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"success" | "error">("success");
  const [busy, setBusy] = useState(false);
  const startedWallMsRef = useRef<number | null>(null);
  const accumulatedElapsedRef = useRef<number>(0);

  useEffect(() => {
    if (!session || paused || finished) {
      if (startedWallMsRef.current !== null) {
        accumulatedElapsedRef.current += Math.floor((Date.now() - startedWallMsRef.current) / 1000);
        startedWallMsRef.current = null;
      }
      return;
    }
    if (startedWallMsRef.current === null) {
      startedWallMsRef.current = Date.now();
    }
    const id = setInterval(() => {
      const liveDelta = startedWallMsRef.current ? Math.floor((Date.now() - startedWallMsRef.current) / 1000) : 0;
      setElapsedSec(accumulatedElapsedRef.current + liveDelta);
      setRestSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [session, paused, finished]);

  const activeItem = exercises[activeIndex] || exercises[0];
  const activeEx = activeItem?.exercise;

  const startSession = async () => {
    setNotice(null);
    accumulatedElapsedRef.current = 0;
    startedWallMsRef.current = Date.now();
    if (!isOnline) {
      setSession({
        id: `offline_${Date.now()}`,
        status: "in_progress",
        completed_exercise_ids: [],
        skipped_exercise_ids: [],
      });
      setNoticeTone("success");
      setNotice("Offline workout timer started. Session completion will queue for sync.");
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ session: ActiveSession }>("/fitness/sessions/start", {
        method: "POST",
        data: { day_of_week: dayKey, date_str: todayISO() },
      });
      setSession(res.session);
      setElapsedSec(0);
      setFinished(false);
    } catch (err) {
      startedWallMsRef.current = null;
      setNoticeTone("error");
      setNotice(err instanceof Error ? err.message : "Could not start workout session.");
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async () => {
    if (!session) return;
    const nextPaused = !paused;
    setPaused(nextPaused);
    if (isOnline && !session.id.startsWith("offline_")) {
      await apiRequest(`/fitness/sessions/${session.id}/exercise`, {
        method: "POST",
        data: { action: nextPaused ? "pause" : "resume" },
      }).catch(() => {});
    }
  };

  const markExercise = async (action: "complete_exercise" | "skip_exercise") => {
    if (!activeItem) return;
    const exId = activeItem.exercise_id;
    if (session && isOnline && !session.id.startsWith("offline_")) {
      const res = await apiRequest<{ session: ActiveSession }>(
        `/fitness/sessions/${session.id}/exercise`,
        {
          method: "POST",
          data: {
            action,
            exercise_id: exId,
            completed_sets: action === "complete_exercise" ? activeItem.sets : 0,
          },
        }
      ).catch(() => null);
      if (res?.session) setSession(res.session);
    } else if (session) {
      setSession({
        ...session,
        completed_exercise_ids:
          action === "complete_exercise"
            ? [...new Set([...session.completed_exercise_ids, exId])]
            : session.completed_exercise_ids,
        skipped_exercise_ids:
          action === "skip_exercise"
            ? [...new Set([...session.skipped_exercise_ids, exId])]
            : session.skipped_exercise_ids,
      });
    }

    if (action === "complete_exercise" && activeItem.rest_seconds > 0) {
      setRestSec(activeItem.rest_seconds);
    }
    if (activeIndex < exercises.length - 1) {
      setActiveIndex((prev) => prev + 1);
    }
  };

  const finishWorkout = async () => {
    if (!session) return;
    const durationMin = Math.max(1, Number((elapsedSec / 60).toFixed(1)));
    setBusy(true);
    try {
      if (!isOnline || session.id.startsWith("offline_")) {
        await enqueueAction({
          type: "complete_workout_day",
          endpoint: "/fitness/sessions/start",
          payload: { day_of_week: dayKey, date_str: todayISO(), duration_min: durationMin },
          label: `Complete ${workout?.title || dayKey}`,
        });
        setFinished(true);
        setNoticeTone("success");
        setNotice("Workout completed offline and queued safely for backend sync.");
        return;
      }
      await apiRequest(`/fitness/sessions/${session.id}/complete`, {
        method: "POST",
        data: { duration_min: durationMin, status: "completed", notes: feedbackNotes },
      });
      await queryClient.invalidateQueries({ queryKey: ["fitness-dashboard"] });
      await queryClient.invalidateQueries({ queryKey: ["nutrition-weekly"] });
      setFinished(true);
      setNoticeTone("success");
      setNotice("Workout completed! Progress and streak updated in MongoDB.");
    } catch (err) {
      setNoticeTone("error");
      setNotice(err instanceof Error ? err.message : "Could not complete workout.");
    } finally {
      setBusy(false);
    }
  };

  const submitFeedback = async () => {
    if (!session || session.id.startsWith("offline_")) return;
    try {
      await apiRequest(`/fitness/sessions/${session.id}/feedback`, {
        method: "POST",
        data: { difficulty_rating: 4, energy_level: 4, comments: feedbackNotes || "Felt steady" },
      });
      setFeedbackSent(true);
      setNoticeTone("success");
      setNotice("Workout RPE feedback saved.");
    } catch (err) {
      setNoticeTone("error");
      setNotice(err instanceof Error ? err.message : "Could not save workout feedback.");
    }
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  if (!workout) {
    return (
      <ScreenContainer>
        <EmptyState
          title="No workout routine found"
          subtitle="Check your weekly schedule once an administrator publishes exercises for this day."
        />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer refreshing={dayQuery.isRefetching} onRefresh={() => void dayQuery.refetch()}>
      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ fontSize: 17, fontWeight: "800", color: colors.text, flex: 1 }}>
            {workout.day_label}: {workout.title}
          </Text>
          <BadgePill label={`${exercises.length} exercises`} />
        </View>
        {workout.warmup_notes ? (
          <Text style={{ fontSize: 12, color: colors.muted }}>Warm-up: {workout.warmup_notes}</Text>
        ) : null}
        {workout.is_rest_day ? (
          <AlertBox
            tone="info"
            title="Active Recovery Day"
            message="Take light walks, hydrate well, and focus on gentle mobility stretching today."
          />
        ) : null}
      </Card>

      {notice ? <AlertBox tone={noticeTone} message={notice} /> : null}

      {/* Session Controls & Rest Timer */}
      {exercises.length > 0 && (
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Timer size={18} color={colors.emerald} />
              <Text style={{ fontSize: 16, fontWeight: "800", color: colors.text }}>
                Elapsed: {formatTimer(elapsedSec)}
              </Text>
            </View>
            {restSec > 0 ? <BadgePill tone="amber" label={`Rest ${restSec}s`} /> : null}
          </View>

          {!session ? (
            <PrimaryButton title="Start Guided Workout" loading={busy} onPress={() => void startSession()} />
          ) : finished ? (
            <View style={{ gap: 8 }}>
              <AlertBox tone="success" title="Session Saved" message="Great job completing today's workout!" />
              {!feedbackSent && !session.id.startsWith("offline_") ? (
                <>
                  <InputField
                    label="Optional Session Notes"
                    placeholder="How did your energy and form feel?"
                    value={feedbackNotes}
                    onChangeText={setFeedbackNotes}
                  />
                  <PrimaryButton title="Save RPE Feedback" variant="secondary" onPress={() => void submitFeedback()} />
                </>
              ) : null}
            </View>
          ) : (
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <PrimaryButton
                  title={paused ? "Resume" : "Pause"}
                  variant="outline"
                  onPress={() => void togglePause()}
                />
              </View>
              <View style={{ flex: 1 }}>
                <PrimaryButton title="End Workout" loading={busy} onPress={() => void finishWorkout()} />
              </View>
            </View>
          )}
        </Card>
      )}

      {/* Active Exercise 3D Viewer & Step Instructions */}
      {activeItem && activeEx ? (
        <>
          <HumanoidTrainer3DMobile
            clipKey={activeEx.animation_clip_key}
            exerciseName={activeEx.name}
            muscleGroups={activeEx.muscle_groups}
            animation={activeEx.animation}
            height={260}
          />

          <Card style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ fontSize: 16, fontWeight: "800", color: colors.text, flex: 1 }}>
                {activeIndex + 1}/{exercises.length}: {activeEx.name}
              </Text>
              <BadgePill label={`${activeItem.sets} × ${activeItem.reps}`} />
            </View>
            <Text style={{ fontSize: 12, color: colors.muted }}>
              Muscles: {activeEx.muscle_groups.join(", ")} · Equipment: {activeEx.equipment} · Rest:{" "}
              {activeItem.rest_seconds}s
            </Text>

            {session && !finished ? (
              <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                <View style={{ flex: 1 }}>
                  <PrimaryButton
                    title="Complete Exercise"
                    onPress={() => void markExercise("complete_exercise")}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <PrimaryButton
                    title="Skip"
                    variant="outline"
                    onPress={() => void markExercise("skip_exercise")}
                  />
                </View>
              </View>
            ) : null}

            <PrimaryButton
              title="Open AI Form Coach for This Move"
              variant="secondary"
              onPress={() =>
                router.push({
                  pathname: "/fitness/form-coach",
                  params: { exercise: activeEx.animation_clip_key || activeEx.name },
                })
              }
            />

            {activeEx.instructions?.length ? (
              <View style={{ gap: 4, marginTop: 4 }}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>Step-by-Step Instructions</Text>
                {activeEx.instructions.map((step, i) => (
                  <Text key={i} style={{ fontSize: 12, color: colors.text }}>
                    {i + 1}. {step}
                  </Text>
                ))}
              </View>
            ) : null}

            {activeEx.breathing_guidance ? (
              <Text style={{ fontSize: 12, color: colors.emeraldText }}>
                Breathing: {activeEx.breathing_guidance}
              </Text>
            ) : null}
            {activeEx.common_mistakes?.length ? (
              <Text style={{ fontSize: 11, color: colors.amber }}>
                Avoid: {activeEx.common_mistakes.join(" · ")}
              </Text>
            ) : null}
          </Card>
        </>
      ) : null}

      {/* Full Exercise Queue */}
      {exercises.length > 1 && (
        <Card style={{ gap: 8 }}>
          <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>Today's Exercise List</Text>
          {exercises.map((item, idx) => {
            const done = session?.completed_exercise_ids?.includes(item.exercise_id);
            const skipped = session?.skipped_exercise_ids?.includes(item.exercise_id);
            return (
              <View
                key={`${item.exercise_id}-${idx}`}
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  paddingVertical: 8,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                }}
              >
                <Text
                  onPress={() => setActiveIndex(idx)}
                  style={{
                    fontSize: 13,
                    fontWeight: idx === activeIndex ? "800" : "600",
                    color: idx === activeIndex ? colors.emerald : colors.text,
                    flex: 1,
                  }}
                >
                  {idx + 1}. {item.exercise?.name || "Exercise"} ({item.sets}×{item.reps})
                </Text>
                {done ? (
                  <Check size={16} color={colors.emerald} />
                ) : skipped ? (
                  <SkipForward size={16} color={colors.muted} />
                ) : idx === activeIndex ? (
                  <Pause size={15} color={colors.emerald} />
                ) : (
                  <Play size={15} color={colors.muted} />
                )}
              </View>
            );
          })}
        </Card>
      )}
    </ScreenContainer>
  );
}
