"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarDays, ShoppingCart, Sparkles } from "lucide-react";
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
  Input,
  Select,
} from "@/components/ui/primitives";

interface MealSlot {
  recipe_id: string;
  title: string;
  cuisine: string;
  diet_classification: string;
  prep_cook_time_min: number;
  calories: number | null;
  protein: number | null;
  fiber: number | null;
}

interface MealPlanDoc {
  id: string;
  title: string;
  start_date: string;
  end_date: string;
  days: Array<{
    day_number: number;
    date: string;
    meals: Record<string, MealSlot>;
    daily_totals: Record<string, number | null>;
  }>;
}

export default function MealPlannerPage() {
  const [plans, setPlans] = useState<MealPlanDoc[]>([]);
  const [cuisine, setCuisine] = useState("All");
  const [maxTime, setMaxTime] = useState<string>("60");
  const [budget, setBudget] = useState("moderate");
  const [dietOverride, setDietOverride] = useState("");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPlans = async () => {
    try {
      const res = await apiRequest<{ items: MealPlanDoc[] }>("/meal-plans");
      setPlans(res.items || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadPlans();
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    try {
      const res = await apiRequest<{ meal_plan: MealPlanDoc }>("/meal-plans/generate", {
        method: "POST",
        body: JSON.stringify({
          cuisine: cuisine === "All" ? null : cuisine,
          max_cook_time_min: maxTime ? Number(maxTime) : null,
          budget_pref: budget,
          dietary_override: dietOverride || null,
        }),
      });
      setPlans((prev) => [res.meal_plan, ...prev]);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to generate meal plan.");
    } finally {
      setGenerating(false);
    }
  };

  const activePlan = plans[0];

  return (
    <UserShell
      title="AI 7-Day Meal Planner"
      subtitle="Personalized weekly menus built strictly from verified recipes and your allergen/dietary profile"
      actions={
        <Link href="/grocery-list">
          <Button variant="secondary" size="sm">
            <ShoppingCart className="h-4 w-4" />
            Open Grocery List
          </Button>
        </Link>
      }
    >
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Generate Personalized 7-Day Plan</CardTitle>
          <CardDescription>Supports Indian vegetarian, Indian non-vegetarian, and international dishes</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleGenerate} className="grid gap-3 sm:grid-cols-5 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Cuisine</label>
              <Select value={cuisine} onChange={(e) => setCuisine(e.target.value)}>
                <option value="All">All Cuisines</option>
                <option value="Indian">Indian</option>
                <option value="South Indian">South Indian</option>
                <option value="North Indian">North Indian</option>
                <option value="Mediterranean">Mediterranean</option>
                <option value="International">International</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Max Cook Time (min)</label>
              <Input type="number" min={10} max={180} value={maxTime} onChange={(e) => setMaxTime(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Budget</label>
              <Select value={budget} onChange={(e) => setBudget(e.target.value)}>
                <option value="budget">Budget-Friendly</option>
                <option value="moderate">Moderate</option>
                <option value="premium">Flexible / Premium</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Diet Override</label>
              <Select value={dietOverride} onChange={(e) => setDietOverride(e.target.value)}>
                <option value="">Use Profile Default</option>
                <option value="vegetarian">Vegetarian</option>
                <option value="non_vegetarian">Non-Vegetarian</option>
                <option value="vegan">Vegan</option>
              </Select>
            </div>
            <Button type="submit" disabled={generating}>
              <Sparkles className="h-4 w-4" />
              {generating ? "Generating..." : "Generate Plan"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {!activePlan ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-slate-500">
            No meal plan generated yet. Choose your preferences above and click Generate Plan.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-emerald-600" />
              {activePlan.title} ({activePlan.start_date} – {activePlan.end_date})
            </h2>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {activePlan.days.map((day) => (
              <Card key={day.day_number}>
                <CardHeader className="pb-2 flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>Day {day.day_number}</CardTitle>
                    <CardDescription>{day.date}</CardDescription>
                  </div>
                  <Badge tone="emerald">
                    {Math.round(day.daily_totals?.calories || 0)} kcal
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  {(["breakfast", "lunch", "dinner", "snacks"] as const).map((slot) => {
                    const m = day.meals[slot];
                    if (!m) return null;
                    return (
                      <div key={slot} className="rounded-xl bg-emerald-50/40 p-2.5 border border-emerald-100/70">
                        <div className="flex justify-between font-semibold text-slate-800">
                          <span className="capitalize text-emerald-700">{slot}</span>
                          <span>{m.calories ?? "—"} kcal</span>
                        </div>
                        <p className="text-slate-900 font-medium mt-0.5">{m.title}</p>
                        <p className="text-slate-500 mt-0.5">
                          {m.protein ?? "—"}g P · {m.fiber ?? "—"}g Fiber · {m.prep_cook_time_min} min
                        </p>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </UserShell>
  );
}
