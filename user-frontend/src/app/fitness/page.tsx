"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Dumbbell,
  Flame,
  Sparkles,
  Target,
  Trophy,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiRequest, ApiError } from "@/lib/api";
import { UserShell } from "@/components/UserShell";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ProgressBar,
  Select,
} from "@/components/ui/primitives";

interface FitnessDashboardResp {
  has_plan: boolean;
  assignment_source: string;
  plan: { id: string; title: string; difficulty: string; description?: string } | null;
  today_date: string;
  today_day_of_week: string;
  today_workout: {
    day_of_week: string;
    day_label: string;
    title: string;
    focus_area?: string;
    is_rest_day?: boolean;
    estimated_duration_min?: number;
    exercises: Array<{ exercise_id: string; sets: number; reps: string; exercise?: { name: string } }>;
  } | null;
  upcoming_workout: { day_label: string; title: string; focus_area?: string } | null;
  weekly_schedule: Array<{
    day_of_week: string;
    day_label: string;
    title: string;
    focus_area?: string;
    is_today?: boolean;
    is_rest_day?: boolean;
    week_session_status?: string;
    exercises: Array<{ exercise_id: string }>;
  }>;
  summary: {
    completed_workouts_week: number;
    scheduled_workouts_week: number;
    missed_workouts_count: number;
    missed_days: string[];
    completion_percentage: number;
    streak_days: number;
    total_duration_min_week: number;
    estimated_calories_burned_week: number;
    estimated_calories_burned_today: number;
    total_lifetime_completions: number;
    calorie_note: string;
  };
  fitness_goal: {
    goal_type: string;
    experience_level: string;
    preferred_days_per_week: number;
    session_duration_min: number;
  } | null;
  recent_completions: Array<{
    id: string;
    date_str: string;
    day_title?: string;
    duration_min: number;
    estimated_calories_burned: number;
    completed_exercises_count: number;
  }>;
}

interface UnifiedRecResp {
  workouts_completed_today: number;
  recommendations: Array<{ category: string; title: string; message: string }>;
}

interface ProgressResp {
  weekly_trends: Array<{ week_start: string; completed_sessions: number; total_duration_min: number; estimated_calories_burned: number }>;
}

export default function FitnessDashboardPage() {
  const [dash, setDash] = useState<FitnessDashboardResp | null>(null);
  const [recs, setRecs] = useState<UnifiedRecResp | null>(null);
  const [progress, setProgress] = useState<ProgressResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Personalization goal builder
  const [goalType, setGoalType] = useState("general_fitness");
  const [expLevel, setExpLevel] = useState("beginner");
  const [daysPerWeek, setDaysPerWeek] = useState(5);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dRes, rRes, pRes] = await Promise.allSettled([
        apiRequest<FitnessDashboardResp>("/fitness/dashboard"),
        apiRequest<UnifiedRecResp>("/nutrition/recommendations"),
        apiRequest<ProgressResp>("/fitness/progress"),
      ]);
      if (dRes.status === "fulfilled") {
        setDash(dRes.value);
        if (dRes.value.fitness_goal) {
          setGoalType(dRes.value.fitness_goal.goal_type);
          setExpLevel(dRes.value.fitness_goal.experience_level);
          setDaysPerWeek(dRes.value.fitness_goal.preferred_days_per_week);
        }
      } else {
        throw dRes.reason;
      }
      if (rRes.status === "fulfilled") setRecs(rRes.value);
      if (pRes.status === "fulfilled") setProgress(pRes.value);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to load fitness dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveGoalAndPlan = async (activate: boolean) => {
    setPreviewing(true);
    setPreviewNotice(null);
    setError(null);
    try {
      await apiRequest("/fitness/goals", {
        method: "PUT",
        body: JSON.stringify({
          goal_type: goalType,
          experience_level: expLevel,
          preferred_days_per_week: daysPerWeek,
          session_duration_min: 35,
          available_equipment: ["bodyweight", "dumbbells"],
        }),
      });
      const planRes = await apiRequest<{ activated: boolean; replaces_admin_plan: boolean; notice: string }>(
        "/fitness/personalized-plan",
        {
          method: "POST",
          body: JSON.stringify({
            goal_type: goalType,
            experience_level: expLevel,
            days_per_week: Math.min(6, Math.max(2, daysPerWeek)),
            available_equipment: ["bodyweight", "dumbbells"],
            activate,
          }),
        }
      );
      setPreviewNotice(planRes.notice);
      if (activate) {
        await loadData();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not generate personalized plan.");
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <UserShell
      title="Fitness & Workout Dashboard"
      subtitle="Weekly admin-published training plans, streak metrics, recovery insights, and 3D guided form"
      actions={
        <>
          <Link href="/workouts">
            <Button size="sm">
              <CalendarCheck className="h-4 w-4" />
              Weekly Schedule
            </Button>
          </Link>
          <Link href="/trainer-3d">
            <Button size="sm" variant="secondary">3D Trainer</Button>
          </Link>
          <Link href="/form-coach">
            <Button size="sm" variant="outline">AI Form Coach</Button>
          </Link>
        </>
      }
    >
      {error && <Alert tone="error" className="mb-5">{error}</Alert>}
      {previewNotice && <Alert tone="info" className="mb-5">{previewNotice}</Alert>}

      {loading || !dash ? (
        <div className="grid gap-4 md:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-white dark:bg-slate-900 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {/* KPI Row */}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card className="bg-gradient-to-br from-emerald-600 to-teal-700 text-white border-none">
              <CardHeader className="pb-2">
                <CardDescription className="text-emerald-100 flex items-center gap-1.5">
                  <Trophy className="h-4 w-4" /> Weekly Adherence
                </CardDescription>
                <CardTitle className="text-3xl font-extrabold text-white">
                  {dash.summary.completion_percentage}%
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ProgressBar value={dash.summary.completion_percentage} max={100} colorClass="bg-white" className="bg-emerald-800/50" />
                <p className="mt-2 text-xs text-emerald-100">
                  {dash.summary.completed_workouts_week} of {dash.summary.scheduled_workouts_week} workout days done
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Activity className="h-4 w-4 text-emerald-600" /> Fitness Streak
                </CardDescription>
                <CardTitle className="text-2xl">{dash.summary.streak_days} day(s)</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-500 dark:text-slate-400">
                Lifetime completions: <strong>{dash.summary.total_lifetime_completions}</strong>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Flame className="h-4 w-4 text-amber-500" /> Est. Workout Energy
                </CardDescription>
                <CardTitle className="text-2xl">{Math.round(dash.summary.estimated_calories_burned_week)} kcal</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-500 dark:text-slate-400">
                {dash.summary.calorie_note}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-sky-500" /> Training Volume
                </CardDescription>
                <CardTitle className="text-2xl">{dash.summary.total_duration_min_week} min</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-500 dark:text-slate-400">
                {dash.summary.missed_workouts_count > 0
                  ? `Missed earlier this week: ${dash.summary.missed_days.join(", ")}`
                  : "No missed workouts so far this week."}
              </CardContent>
            </Card>
          </div>

          {/* Today's Workout + Upcoming */}
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Dumbbell className="h-4 w-4 text-emerald-600" />
                    Today: {dash.today_workout?.title || "Rest Day"}
                  </CardTitle>
                  <CardDescription>
                    Plan: {dash.plan?.title || "Unassigned"} · Source: {dash.assignment_source.replace(/_/g, " ")}
                  </CardDescription>
                </div>
                <Link href="/workouts">
                  <Button size="sm">Start Today&apos;s Session</Button>
                </Link>
              </CardHeader>
              <CardContent className="space-y-3">
                {dash.today_workout?.exercises?.length ? (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {dash.today_workout.exercises.map((item, i) => (
                      <div key={i} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-sm">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {item.exercise?.name || `Exercise ${i + 1}`}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {item.sets} sets · {item.reps}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">Scheduled rest & mobility recovery day.</p>
                )}

                {dash.upcoming_workout && (
                  <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs flex items-center justify-between">
                    <span>
                      Next Scheduled: <strong>{dash.upcoming_workout.day_label} — {dash.upcoming_workout.title}</strong>
                    </span>
                    <Badge tone="emerald">{dash.upcoming_workout.focus_area || "Training"}</Badge>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Unified Recovery Recommendations */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-emerald-600" />
                  Recovery Nutrition Links
                </CardTitle>
                <CardDescription>Unified nutrition & workout guidance</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {recs?.recommendations?.length ? (
                  recs.recommendations.map((r, i) => (
                    <div key={i} className="rounded-xl border border-emerald-100 dark:border-slate-700 bg-emerald-50/40 dark:bg-slate-800/50 p-3">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">{r.title}</p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{r.message}</p>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-slate-500">Complete a workout or log meals to see personalized recovery nutrition tips.</p>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Monday - Sunday Calendar Strip */}
          <Card>
            <CardHeader>
              <CardTitle>Monday – Sunday Weekly Calendar</CardTitle>
              <CardDescription>Click any day on Weekly Workouts to start or review exercises</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
              {dash.weekly_schedule.map((day) => (
                <Link
                  key={day.day_of_week}
                  href={`/workouts?day=${day.day_of_week}`}
                  className={`rounded-xl border p-3 transition hover:border-emerald-400 ${
                    day.is_today
                      ? "border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 ring-1 ring-emerald-500"
                      : "border-slate-200 dark:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span>{day.day_label}</span>
                    {day.week_session_status === "completed" ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : day.is_today ? (
                      <Badge tone="emerald">Today</Badge>
                    ) : null}
                  </div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-white mt-2 line-clamp-2">{day.title}</p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {day.is_rest_day && !day.exercises.length ? "Rest day" : `${day.exercises.length} exercise(s)`}
                  </p>
                </Link>
              ))}
            </CardContent>
          </Card>

          {/* Activity History Chart + Personal Goal / Custom Plan Generator */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Weekly Training Trends</CardTitle>
                <CardDescription>Completed sessions across recent weeks</CardDescription>
              </CardHeader>
              <CardContent className="h-56">
                {progress?.weekly_trends?.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={progress.weekly_trends}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="week_start" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="completed_sessions" name="Workouts" fill="#059669" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-slate-500">
                    Complete your first workout session to chart weekly progress!
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Target className="h-4 w-4 text-emerald-600" />
                  Personal Fitness Goal & Plan Generator
                </CardTitle>
                <CardDescription>
                  Tailors safe exercise recommendations; never replaces an admin-assigned plan unless you activate it.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Primary Goal</label>
                    <Select value={goalType} onChange={(e) => setGoalType(e.target.value)}>
                      <option value="general_fitness">General Fitness</option>
                      <option value="weight_management">Weight Management</option>
                      <option value="strength">Strength</option>
                      <option value="muscle_development">Muscle Development</option>
                      <option value="endurance">Endurance</option>
                      <option value="flexibility">Flexibility</option>
                      <option value="mobility">Mobility</option>
                    </Select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Experience</label>
                    <Select value={expLevel} onChange={(e) => setExpLevel(e.target.value)}>
                      <option value="beginner">Beginner</option>
                      <option value="intermediate">Intermediate</option>
                      <option value="advanced">Advanced</option>
                    </Select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Days / Week</label>
                    <Select value={String(daysPerWeek)} onChange={(e) => setDaysPerWeek(Number(e.target.value))}>
                      {[2, 3, 4, 5, 6].map((d) => (
                        <option key={d} value={d}>{d} days</option>
                      ))}
                    </Select>
                  </div>
                </div>

                {dash.assignment_source === "admin_assigned" && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1">
                    <AlertCircle className="h-3.5 w-3.5" />
                    You have an active coach/admin-assigned plan. Clicking &quot;Activate My Plan&quot; will replace it only with your consent.
                  </p>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button type="button" variant="outline" size="sm" disabled={previewing} onClick={() => void handleSaveGoalAndPlan(false)}>
                    Save Goal & Preview
                  </Button>
                  <Button type="button" size="sm" disabled={previewing} onClick={() => void handleSaveGoalAndPlan(true)}>
                    Save Goal & Activate Personalized Plan
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </UserShell>
  );
}
