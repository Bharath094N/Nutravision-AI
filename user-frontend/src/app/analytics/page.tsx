"use client";

import React, { useEffect, useState } from "react";
import { BarChart3 } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiRequest, ApiError } from "@/lib/api";
import { formatNutrientValue } from "@/lib/utils";
import { UserShell } from "@/components/UserShell";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";

interface AnalyticsResp {
  window_days: number;
  start_date: string;
  end_date: string;
  days_logged: number;
  unique_foods_count: number;
  food_diversity_score: number;
  meal_consistency_score: number;
  avg_nutrition: { macronutrients: Record<string, number | null> };
  daily_trends: Array<{
    date: string;
    calories: number | null;
    protein: number | null;
    fiber: number | null;
  }>;
  nutrient_trends: Array<{
    code: string;
    name: string;
    group: string;
    unit: string;
    average_daily: number | null;
    reference_target: number | null;
    pct_of_target: number | null;
    status: string;
  }>;
  insights: string[];
  disclaimer: string;
}

export default function AnalyticsPage() {
  const [windowMode, setWindowMode] = useState<"weekly" | "monthly">("weekly");
  const [data, setData] = useState<AnalyticsResp | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    apiRequest<AnalyticsResp>(`/analytics/${windowMode}`)
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.detail : "Failed to load analytics trends."));
  }, [windowMode]);

  return (
    <UserShell
      title="Weekly & Monthly Analytics"
      subtitle="Longitudinal intake trends, food diversity, and meal consistency computed via Pandas & NumPy"
      actions={
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={windowMode === "weekly" ? "primary" : "outline"}
            onClick={() => setWindowMode("weekly")}
          >
            7-Day Weekly
          </Button>
          <Button
            size="sm"
            variant={windowMode === "monthly" ? "primary" : "outline"}
            onClick={() => setWindowMode("monthly")}
          >
            30-Day Monthly
          </Button>
        </div>
      }
    >
      {error ? (
        <Alert tone="error" title="Analytics Unavailable">{error}</Alert>
      ) : !data ? (
        <div className="h-64 rounded-2xl bg-white dark:bg-slate-900 animate-pulse" />
      ) : (
        <div className="space-y-6">
          <Alert tone="info">{data.disclaimer}</Alert>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Days Logged</CardDescription>
                <CardTitle className="text-2xl">{data.days_logged} / {data.window_days}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-500">
                {data.start_date} to {data.end_date}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Food Diversity Score</CardDescription>
                <CardTitle className="text-2xl text-emerald-700">{data.food_diversity_score} / 100</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-500">
                {data.unique_foods_count} unique foods consumed
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Meal Consistency</CardDescription>
                <CardTitle className="text-2xl text-emerald-700">{data.meal_consistency_score} / 100</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-500">Logging frequency + caloric stability</CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Avg Daily Calories</CardDescription>
                <CardTitle className="text-2xl">
                  {formatNutrientValue(data.avg_nutrition.macronutrients.calories, "kcal")}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-slate-500">
                Avg Protein: {formatNutrientValue(data.avg_nutrition.macronutrients.protein, "g")}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-emerald-600" />
                Macro Trajectory
              </CardTitle>
            </CardHeader>
            <CardContent className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.daily_trends.map((d) => ({ ...d, label: d.date.slice(5), calories: d.calories ?? 0, protein: d.protein ?? 0 }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="calories" name="Calories (kcal)" stroke="#059669" strokeWidth={2.5} />
                  <Line type="monotone" dataKey="protein" name="Protein (g)" stroke="#0284c7" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Analytical Explanations & Recommendations</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {data.insights.map((ins, i) => (
                  <div key={i} className="rounded-xl bg-emerald-50/50 border border-emerald-100 p-3 text-sm text-slate-700">
                    {ins}
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Nutrient Adequacy Snapshot</CardTitle>
              </CardHeader>
              <CardContent className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {data.nutrient_trends.slice(0, 18).map((n) => (
                  <div key={n.code} className="py-2 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800">{n.name}</span>
                    <div className="flex items-center gap-2">
                      <span>{n.average_daily !== null ? `${n.average_daily} ${n.unit}` : "Unavailable"}</span>
                      <Badge tone={n.status === "on_track" ? "emerald" : n.status === "low_intake" ? "amber" : "slate"}>
                        {n.pct_of_target !== null ? `${n.pct_of_target}%` : "N/A"}
                      </Badge>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </UserShell>
  );
}
