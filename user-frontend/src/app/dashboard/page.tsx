"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  Camera,
  Droplets,
  Dumbbell,
  Flame,
  Plus,
  Search,
  Sparkles,
  Utensils,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiRequest } from "@/lib/api";
import { formatDateISO, formatNutrientValue } from "@/lib/utils";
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
} from "@/components/ui/primitives";

interface DailyDashboardData {
  date_str: string;
  calories_consumed: number;
  calories_target: number;
  calories_remaining: number;
  water_ml: number;
  water_target_ml: number;
  meal_count: number;
  goal: {
    daily_calories: number;
    protein_g: number;
    carbs_g: number;
    fiber_g: number;
    fat_g: number;
    healthy_fat_g: number;
    water_ml: number;
  };
  total_nutrition: {
    macronutrients: Record<string, number | null>;
    vitamins: Record<string, number | null>;
    minerals: Record<string, number | null>;
    unavailable_nutrients: string[];
  };
  meals_by_type: Record<
    string,
    Array<{
      id: string;
      meal_name: string;
      total_nutrition: { macronutrients: Record<string, number | null> };
    }>
  >;
  gap_insights: Array<{ nutrient: string; message: string; priority: string }>;
  meal_suggestions: Array<{
    recipe_id: string;
    title: string;
    cuisine: string;
    category: string;
    calories: number | null;
    protein: number | null;
    fiber: number | null;
  }>;
  disclaimer: string;
}

interface WeeklyTrendResp {
  daily_trends: Array<{
    date: string;
    calories: number | null;
    protein: number | null;
  }>;
}

interface FitnessSummaryResp {
  has_plan: boolean;
  today_workout: {
    title: string;
    focus_area?: string;
    is_rest_day?: boolean;
    estimated_duration_min?: number;
    exercises?: Array<{ exercise_id: string }>;
  } | null;
  summary: {
    completed_workouts_week: number;
    scheduled_workouts_week: number;
    completion_percentage: number;
    streak_days: number;
    estimated_calories_burned_today: number;
    estimated_calories_burned_week: number;
    calorie_note: string;
  };
}

interface UnifiedRecsResp {
  workouts_completed_today: number;
  recommendations: Array<{
    category: string;
    title: string;
    message: string;
  }>;
}

export default function DashboardPage() {
  const [dateStr, setDateStr] = useState<string>(formatDateISO());
  const [data, setData] = useState<DailyDashboardData | null>(null);
  const [weekly, setWeekly] = useState<WeeklyTrendResp | null>(null);
  const [fitness, setFitness] = useState<FitnessSummaryResp | null>(null);
  const [unifiedRecs, setUnifiedRecs] = useState<UnifiedRecsResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [waterLoading, setWaterLoading] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dailyRes, weeklyRes, fitRes, recRes] = await Promise.allSettled([
        apiRequest<DailyDashboardData>(`/nutrition/daily?date_str=${dateStr}`),
        apiRequest<WeeklyTrendResp>("/analytics/weekly"),
        apiRequest<FitnessSummaryResp>("/fitness/dashboard"),
        apiRequest<UnifiedRecsResp>("/nutrition/recommendations"),
      ]);
      if (dailyRes.status === "fulfilled") setData(dailyRes.value);
      else throw dailyRes.reason;
      if (weeklyRes.status === "fulfilled") setWeekly(weeklyRes.value);
      if (fitRes.status === "fulfilled") setFitness(fitRes.value);
      if (recRes.status === "fulfilled") setUnifiedRecs(recRes.value);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  }, [dateStr]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleLogWater = async (amount_ml: number) => {
    setWaterLoading(true);
    try {
      await apiRequest("/water", {
        method: "POST",
        body: JSON.stringify({ amount_ml, date_str: dateStr }),
      });
      await loadDashboard();
    } finally {
      setWaterLoading(false);
    }
  };

  const macros = data?.total_nutrition?.macronutrients || {};
  const vitamins = data?.total_nutrition?.vitamins || {};
  const minerals = data?.total_nutrition?.minerals || {};

  return (
    <UserShell
      title="Nutrition Dashboard"
      subtitle={`Daily summary for ${dateStr}`}
      actions={
        <>
          <input
            type="date"
            value={dateStr}
            onChange={(e) => setDateStr(e.target.value)}
            className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700"
          />
          <Link href="/scanner">
            <Button size="sm">
              <Camera className="h-4 w-4" />
              Scan Food
            </Button>
          </Link>
          <Link href="/foods">
            <Button size="sm" variant="secondary">
              <Search className="h-4 w-4" />
              Search Food
            </Button>
          </Link>
          <Link href="/meals">
            <Button size="sm" variant="outline">
              <Plus className="h-4 w-4" />
              Add Meal
            </Button>
          </Link>
        </>
      }
    >
      {error && (
        <Alert tone="error" className="mb-6">
          {error}
        </Alert>
      )}

      {loading || !data ? (
        <div className="grid gap-4 md:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-white border border-emerald-100 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Top Calories + Water + Healthy Fats */}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
              <Card className="bg-gradient-to-br from-emerald-600 to-emerald-700 text-white border-none">
                <CardHeader className="pb-2">
                  <CardDescription className="text-emerald-100 flex items-center gap-1.5">
                    <Flame className="h-4 w-4" /> Daily Calories
                  </CardDescription>
                  <CardTitle className="text-3xl font-extrabold text-white">
                    {Math.round(data.calories_consumed)} <span className="text-base font-normal text-emerald-100">/ {Math.round(data.calories_target)} kcal</span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ProgressBar value={data.calories_consumed} max={data.calories_target} colorClass="bg-white" className="bg-emerald-800/60" />
                  <p className="mt-2.5 text-xs font-medium text-emerald-100">
                    {data.calories_remaining >= 0
                      ? `${Math.round(data.calories_remaining)} kcal remaining today`
                      : `${Math.abs(Math.round(data.calories_remaining))} kcal over target`}
                  </p>
                </CardContent>
              </Card>
            </motion.div>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Protein & Carbs</CardDescription>
                <CardTitle className="text-xl">
                  {formatNutrientValue(macros.protein, "g")} <span className="text-xs font-normal text-slate-400">Protein</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <div className="flex justify-between text-xs text-slate-600 mb-1">
                    <span>Protein</span>
                    <span>{macros.protein ?? "—"} / {data.goal.protein_g} g</span>
                  </div>
                  <ProgressBar value={macros.protein} max={data.goal.protein_g} />
                </div>
                <div>
                  <div className="flex justify-between text-xs text-slate-600 mb-1">
                    <span>Carbohydrates</span>
                    <span>{macros.total_carbohydrates ?? "—"} / {data.goal.carbs_g} g</span>
                  </div>
                  <ProgressBar value={macros.total_carbohydrates} max={data.goal.carbs_g} colorClass="bg-sky-500" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Fiber, Total Fat & Healthy Fats</CardDescription>
                <CardTitle className="text-xl">
                  {formatNutrientValue(macros.dietary_fiber, "g")} <span className="text-xs font-normal text-slate-400">Fiber</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                <div>
                  <div className="flex justify-between text-xs text-slate-600 mb-1">
                    <span>Dietary Fiber</span>
                    <span>{macros.dietary_fiber ?? "—"} / {data.goal.fiber_g} g</span>
                  </div>
                  <ProgressBar value={macros.dietary_fiber} max={data.goal.fiber_g} colorClass="bg-teal-600" />
                </div>
                <div className="flex justify-between text-xs text-slate-600 pt-1">
                  <span>Total Fat: <strong>{formatNutrientValue(macros.total_fats, "g")}</strong></span>
                  <span className="text-emerald-700">Healthy Fats: <strong>{formatNutrientValue(macros.healthy_fats, "g")}</strong></span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Droplets className="h-4 w-4 text-sky-500" /> Water Intake
                </CardDescription>
                <CardTitle className="text-xl">
                  {data.water_ml} <span className="text-xs font-normal text-slate-400">/ {data.water_target_ml} ml</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ProgressBar value={data.water_ml} max={data.water_target_ml} colorClass="bg-sky-500" />
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="secondary" disabled={waterLoading} onClick={() => handleLogWater(250)}>
                    +250 ml
                  </Button>
                  <Button size="sm" variant="outline" disabled={waterLoading} onClick={() => handleLogWater(500)}>
                    +500 ml
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Today's Workout & Unified Nutrition + Fitness Card */}
          {fitness && (
            <Card className="border-emerald-200/90 dark:border-slate-800 bg-gradient-to-r from-emerald-50/70 via-white to-sky-50/60 dark:from-slate-900 dark:via-slate-900 dark:to-slate-900">
              <CardContent className="p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-semibold text-white">
                      <Dumbbell className="h-3.5 w-3.5" />
                      Today&apos;s Workout
                    </span>
                    <Badge tone="emerald">Streak: {fitness.summary.streak_days}d</Badge>
                    <Badge tone="slate">
                      Week: {fitness.summary.completed_workouts_week}/{fitness.summary.scheduled_workouts_week} ({fitness.summary.completion_percentage}%)
                    </Badge>
                    <Badge tone="amber">
                      Est. Burn: {Math.round(fitness.summary.estimated_calories_burned_today)} kcal today
                    </Badge>
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white pt-1">
                    {fitness.today_workout?.title || "Rest & Recovery"}
                    {fitness.today_workout?.focus_area ? ` · ${fitness.today_workout.focus_area}` : ""}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {fitness.today_workout?.exercises?.length || 0} exercise(s) scheduled ·{" "}
                    {fitness.today_workout?.estimated_duration_min || 0} min · {fitness.summary.calorie_note}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Link href="/workouts">
                    <Button size="sm">Open Weekly Workout</Button>
                  </Link>
                  <Link href="/trainer-3d">
                    <Button size="sm" variant="secondary">3D Trainer</Button>
                  </Link>
                  <Link href="/fitness">
                    <Button size="sm" variant="outline">Fitness Dashboard</Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Meals Grid (Breakfast, Lunch, Dinner, Snacks) */}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {(["breakfast", "lunch", "dinner", "snacks"] as const).map((slot) => {
              const items = data.meals_by_type[slot] || [];
              const slotCal = items.reduce(
                (acc, m) => acc + (m.total_nutrition?.macronutrients?.calories || 0),
                0
              );
              return (
                <Card key={slot}>
                  <CardHeader className="pb-2 flex flex-row items-center justify-between">
                    <div>
                      <CardTitle className="capitalize">{slot}</CardTitle>
                      <CardDescription>{Math.round(slotCal)} kcal logged</CardDescription>
                    </div>
                    <Link href={`/meals?slot=${slot}&date=${dateStr}`}>
                      <Button size="sm" variant="ghost">
                        <Plus className="h-4 w-4" />
                      </Button>
                    </Link>
                  </CardHeader>
                  <CardContent>
                    {items.length === 0 ? (
                      <p className="text-xs text-slate-400 py-3">No meals logged for {slot} yet.</p>
                    ) : (
                      <ul className="space-y-2">
                        {items.map((m) => (
                          <li key={m.id} className="rounded-xl bg-emerald-50/50 px-3 py-2 text-xs">
                            <p className="font-semibold text-slate-800 truncate">{m.meal_name}</p>
                            <p className="text-slate-500">
                              {m.total_nutrition?.macronutrients?.calories ?? "—"} kcal ·{" "}
                              {m.total_nutrition?.macronutrients?.protein ?? "—"} g protein
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Vitamins & Minerals Snapshot + Weekly Trend Chart */}
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Weekly Calorie & Protein Trend</CardTitle>
                  <CardDescription>Confirmed meals over the past 7 days</CardDescription>
                </div>
                <Link href="/analytics">
                  <Button size="sm" variant="outline">Full Analytics</Button>
                </Link>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={(weekly?.daily_trends || []).map((d) => ({ ...d, label: d.date.slice(5), calories: d.calories ?? 0 }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="calories" name="Calories (kcal)" fill="#059669" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Vitamins & Minerals</CardTitle>
                  <CardDescription>Key micronutrients today</CardDescription>
                </div>
                <Link href="/micronutrients">
                  <Button size="sm" variant="secondary">All 24</Button>
                </Link>
              </CardHeader>
              <CardContent className="space-y-2.5 text-sm">
                {[
                  { label: "Vitamin C", val: vitamins.vitamin_c, unit: "mg" },
                  { label: "Vitamin D", val: vitamins.vitamin_d, unit: "mcg" },
                  { label: "Vitamin B12", val: vitamins.vitamin_b12, unit: "mcg" },
                  { label: "Iron", val: minerals.iron, unit: "mg" },
                  { label: "Calcium", val: minerals.calcium, unit: "mg" },
                  { label: "Magnesium", val: minerals.magnesium, unit: "mg" },
                  { label: "Potassium", val: minerals.potassium, unit: "mg" },
                ].map((m) => (
                  <div key={m.label} className="flex items-center justify-between border-b border-slate-100 pb-1.5 last:border-none">
                    <span className="text-slate-600">{m.label}</span>
                    <span className={m.val === null || m.val === undefined ? "text-xs text-amber-700 font-medium" : "font-semibold text-slate-900"}>
                      {formatNutrientValue(m.val, m.unit)}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Nutrient Gap Insights & AI Meal Suggestions */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-emerald-600" />
                  Nutrient Gap Insights
                </CardTitle>
                <CardDescription>Actionable intake observations (non-diagnostic)</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {unifiedRecs?.recommendations?.map((rec, ri) => (
                  <div key={`u-${ri}`} className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/30 p-3 text-sm">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-slate-900 dark:text-white">{rec.title}</span>
                      <Badge tone="emerald">Nutrition + Fitness</Badge>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 text-xs">{rec.message}</p>
                  </div>
                ))}
                {data.gap_insights.map((ins, i) => (
                  <div key={i} className="rounded-xl border border-emerald-100 dark:border-slate-700 bg-emerald-50/40 dark:bg-slate-800/60 p-3 text-sm">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-slate-900 dark:text-white">{ins.nutrient}</span>
                      <Badge tone={ins.priority === "high" ? "amber" : "emerald"}>{ins.priority}</Badge>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 text-xs">{ins.message}</p>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Utensils className="h-4 w-4 text-emerald-600" />
                    Recommended Verified Meals
                  </CardTitle>
                  <CardDescription>Matched to your dietary profile</CardDescription>
                </div>
                <Link href="/meal-planner">
                  <Button size="sm" variant="outline">7-Day Plan</Button>
                </Link>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                {data.meal_suggestions.map((rec) => (
                  <Link
                    key={rec.recipe_id}
                    href={`/recipes?highlight=${rec.recipe_id}`}
                    className="rounded-xl border border-slate-200 p-3 hover:border-emerald-300 hover:bg-emerald-50/30 transition"
                  >
                    <p className="font-semibold text-sm text-slate-900 line-clamp-1">{rec.title}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{rec.cuisine} · {rec.category}</p>
                    <p className="text-xs font-medium text-emerald-700 mt-2">
                      {rec.calories ?? "—"} kcal · {rec.protein ?? "—"} g protein
                    </p>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </div>

          <p className="text-xs text-slate-400 text-center">{data.disclaimer}</p>
        </div>
      )}
    </UserShell>
  );
}
