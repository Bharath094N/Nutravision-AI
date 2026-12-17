"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ChevronRight,
  Clock,
  Pause,
  Play,
  SkipForward,
  Square,
  Timer,
  Video,
} from "lucide-react";
import { apiRequest, ApiError, getFitnessMediaUrl } from "@/lib/api";
import { UserShell } from "@/components/UserShell";
import { HumanoidTrainer3D, type HumanoidAnimationMeta } from "@/components/HumanoidTrainer3D";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/primitives";

interface ExerciseItem {
  id: string;
  name: string;
  category: string;
  muscle_groups: string[];
  difficulty: string;
  equipment: string;
  instructions: string[];
  posture_cues: string[];
  breathing_guidance: string;
  common_mistakes: string[];
  safety_tips: string[];
  animation_clip_key: string;
  animation?: HumanoidAnimationMeta;
  media?: Array<{ id: string; media_type: string; title?: string }>;
}

interface ScheduledExercise {
  exercise_id: string;
  sets: number;
  reps: string;
  rest_seconds: number;
  order_index: number;
  section: string;
  exercise?: ExerciseItem;
}

interface DayPlan {
  day_of_week: string;
  day_label: string;
  title: string;
  focus_area?: string;
  is_rest_day?: boolean;
  is_today?: boolean;
  warmup_notes?: string;
  cooldown_notes?: string;
  estimated_duration_min?: number;
  week_session_status?: string;
  exercises: ScheduledExercise[];
}

interface WeeklyScheduleResp {
  has_plan: boolean;
  assignment_source: string;
  plan: { id: string; title: string } | null;
  today_day_of_week: string;
  days: DayPlan[];
}

interface ActiveSession {
  id: string;
  status: string;
  completed_exercise_ids: string[];
  skipped_exercise_ids: string[];
  duration_min: number;
}

export default function WeeklyWorkoutsPage() {
  const [weekly, setWeekly] = useState<WeeklyScheduleResp | null>(null);
  const [selectedDay, setSelectedDay] = useState<string>("monday");
  const [activeExIdx, setActiveExIdx] = useState(0);
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [restSecondsLeft, setRestSecondsLeft] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadWeekly = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<WeeklyScheduleResp>("/fitness/workout/weekly");
      setWeekly(res);
      const urlParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
      const dayParam = urlParams?.get("day");
      setSelectedDay(dayParam || res.today_day_of_week || "monday");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to load weekly workout schedule.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWeekly();
  }, [loadWeekly]);

  useEffect(() => {
    if (restSecondsLeft <= 0) return;
    const t = setInterval(() => {
      setRestSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [restSecondsLeft]);

  const currentDay: DayPlan | undefined = weekly?.days?.find((d) => d.day_of_week === selectedDay) || weekly?.days?.[0];
  const currentExercises = currentDay?.exercises || [];
  const selectedScheduled = currentExercises[activeExIdx] || currentExercises[0];
  const selectedExercise = selectedScheduled?.exercise;

  const customGlb = selectedExercise?.animation?.model_media_id
    ? getFitnessMediaUrl(selectedExercise.animation.model_media_id)
    : null;

  const handleStartSession = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ session: ActiveSession }>("/fitness/sessions/start", {
        method: "POST",
        body: JSON.stringify({ day_of_week: selectedDay }),
      });
      setSession(res.session);
      setActiveExIdx(0);
      setSuccessMsg(`Started workout session for ${currentDay?.day_label}!`);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not start workout session.");
    }
  };

  const handleSessionAction = async (action: "pause" | "resume" | "complete_exercise" | "skip_exercise") => {
    if (!session) return;
    setError(null);
    try {
      const res = await apiRequest<{ session: ActiveSession }>(`/fitness/sessions/${session.id}/exercise`, {
        method: "POST",
        body: JSON.stringify({
          action,
          exercise_id: selectedScheduled?.exercise_id,
          completed_sets: selectedScheduled?.sets || 3,
        }),
      });
      setSession(res.session);
      if (action === "complete_exercise" && selectedScheduled) {
        setRestSecondsLeft(selectedScheduled.rest_seconds || 45);
        if (activeExIdx + 1 < currentExercises.length) {
          setActiveExIdx(activeExIdx + 1);
        }
      } else if (action === "skip_exercise" && activeExIdx + 1 < currentExercises.length) {
        setActiveExIdx(activeExIdx + 1);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to update workout progress.");
    }
  };

  const handleEndWorkout = async () => {
    if (!session) return;
    setError(null);
    try {
      const res = await apiRequest<{ completion?: { estimated_calories_burned: number } }>(
        `/fitness/sessions/${session.id}/complete`,
        {
          method: "POST",
          body: JSON.stringify({ status: "completed" }),
        }
      );
      setSession(null);
      setRestSecondsLeft(0);
      const burn = res.completion?.estimated_calories_burned ?? 0;
      setSuccessMsg(`Workout completed and saved! Estimated energy expended: ~${burn} kcal.`);
      await loadWeekly();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to save completed session.");
    }
  };

  return (
    <UserShell
      title="Weekly Workouts & Interactive Trainer"
      subtitle={weekly?.plan ? `Active Plan: ${weekly.plan.title}` : "Browse Monday–Sunday training schedules"}
      actions={
        selectedExercise ? (
          <Link href={`/form-coach?exercise=${selectedExercise.animation_clip_key}&name=${encodeURIComponent(selectedExercise.name)}`}>
            <Button size="sm" variant="secondary">
              <Video className="h-4 w-4" />
              Check Form With AI Coach
            </Button>
          </Link>
        ) : undefined
      }
    >
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {successMsg && <Alert tone="success" className="mb-4">{successMsg}</Alert>}

      {loading || !weekly ? (
        <div className="h-64 rounded-2xl bg-white dark:bg-slate-900 animate-pulse" />
      ) : (
        <div className="space-y-6">
          {/* Monday to Sunday Selector Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {weekly.days.map((d) => {
              const selected = d.day_of_week === selectedDay;
              return (
                <button
                  key={d.day_of_week}
                  type="button"
                  onClick={() => {
                    setSelectedDay(d.day_of_week);
                    setActiveExIdx(0);
                  }}
                  className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                    selected
                      ? "border-emerald-600 bg-emerald-600 text-white shadow-sm"
                      : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-400"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>{d.day_label}</span>
                    {d.week_session_status === "completed" && (
                      <CheckCircle2 className={`h-3.5 w-3.5 ${selected ? "text-white" : "text-emerald-600"}`} />
                    )}
                  </div>
                  <p className={`text-xs mt-1 font-medium line-clamp-1 ${selected ? "text-emerald-50" : "text-slate-700 dark:text-slate-200"}`}>
                    {d.title}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Active Session Control Bar */}
          {currentDay && (
            <Card>
              <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      {currentDay.day_label}: {currentDay.title}
                    </h2>
                    {currentDay.is_rest_day && <Badge tone="amber">Recovery / Light Day</Badge>}
                    {currentDay.estimated_duration_min ? (
                      <Badge tone="slate">
                        <Clock className="h-3 w-3 mr-1 inline" />~{currentDay.estimated_duration_min} min
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {currentDay.warmup_notes} · {currentDay.cooldown_notes}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {restSecondsLeft > 0 && (
                    <Badge tone="emerald">
                      <Timer className="h-3.5 w-3.5 mr-1 inline" />
                      Rest Timer: {restSecondsLeft}s
                    </Badge>
                  )}

                  {!session ? (
                    <Button disabled={!currentExercises.length} onClick={handleStartSession}>
                      <Play className="h-4 w-4" />
                      Start Workout
                    </Button>
                  ) : (
                    <>
                      {session.status === "paused" ? (
                        <Button size="sm" variant="secondary" onClick={() => void handleSessionAction("resume")}>
                          <Play className="h-3.5 w-3.5" />
                          Resume
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" onClick={() => void handleSessionAction("pause")}>
                          <Pause className="h-3.5 w-3.5" />
                          Pause
                        </Button>
                      )}
                      <Button size="sm" onClick={() => void handleSessionAction("complete_exercise")}>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Complete Exercise
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void handleSessionAction("skip_exercise")}>
                        <SkipForward className="h-3.5 w-3.5" />
                        Skip
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => void handleEndWorkout()}>
                        <Square className="h-3.5 w-3.5" />
                        End Workout
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Exercise List (Left) + 3D Humanoid Viewer & Coaching Details (Right) */}
          {!currentExercises.length ? (
            <Card>
              <CardContent className="py-12 text-center text-sm text-slate-500">
                This day is scheduled as a full rest day. Focus on hydration, light walking, and restorative sleep.
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="lg:col-span-4 space-y-2.5">
                {currentExercises.map((item, idx) => {
                  const ex = item.exercise;
                  const isActive = idx === activeExIdx;
                  const isDone = session?.completed_exercise_ids?.includes(item.exercise_id);
                  const isSkipped = session?.skipped_exercise_ids?.includes(item.exercise_id);
                  return (
                    <button
                      key={`${item.exercise_id}-${idx}`}
                      type="button"
                      onClick={() => setActiveExIdx(idx)}
                      className={`w-full text-left rounded-2xl border p-4 transition flex items-center justify-between gap-3 cursor-pointer ${
                        isActive
                          ? "border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 ring-1 ring-emerald-500"
                          : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-300"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">#{idx + 1}</span>
                          <p className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                            {ex?.name || "Exercise"}
                          </p>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          {item.sets} sets × {item.reps} · Rest {item.rest_seconds}s
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isDone && <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                        {isSkipped && <Badge tone="amber">Skipped</Badge>}
                        <ChevronRight className="h-4 w-4 text-slate-400" />
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedExercise && (
                <div className="lg:col-span-8 space-y-5">
                  <HumanoidTrainer3D
                    clipKey={selectedExercise.animation_clip_key}
                    exerciseName={selectedExercise.name}
                    muscleGroups={selectedExercise.muscle_groups}
                    animation={selectedExercise.animation}
                    customGlbUrl={customGlb}
                  />

                  <Card>
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <CardTitle>{selectedExercise.name}</CardTitle>
                          <CardDescription>
                            Equipment: {selectedExercise.equipment} · Difficulty: {selectedExercise.difficulty} ·{" "}
                            {selectedScheduled.sets} sets × {selectedScheduled.reps}
                          </CardDescription>
                        </div>
                        <div className="flex gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setActiveExIdx((i) => (i + 1) % currentExercises.length)}
                          >
                            Next Exercise
                          </Button>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="grid gap-4 sm:grid-cols-2 text-xs">
                      <div className="space-y-1.5">
                        <p className="font-bold text-slate-900 dark:text-white">Step-by-Step Instructions</p>
                        <ol className="list-decimal pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                          {selectedExercise.instructions.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ol>
                        <p className="font-bold text-slate-900 dark:text-white pt-2">Breathing Guidance</p>
                        <p className="text-slate-600 dark:text-slate-300">{selectedExercise.breathing_guidance || "Breathe steadily through each repetition."}</p>
                      </div>
                      <div className="space-y-1.5">
                        <p className="font-bold text-slate-900 dark:text-white">Correct Posture Cues</p>
                        <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                          {selectedExercise.posture_cues.map((p, i) => (
                            <li key={i}>{p}</li>
                          ))}
                        </ul>
                        <p className="font-bold text-rose-700 dark:text-rose-400 pt-2">Common Mistakes & Safety</p>
                        <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                          {selectedExercise.common_mistakes.map((m, i) => (
                            <li key={`m-${i}`}>{m}</li>
                          ))}
                          {selectedExercise.safety_tips.map((t, i) => (
                            <li key={`t-${i}`}>{t}</li>
                          ))}
                        </ul>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </UserShell>
  );
}
