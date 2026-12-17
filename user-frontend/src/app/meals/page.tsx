"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Trash2, UtensilsCrossed } from "lucide-react";
import { apiRequest, ApiError } from "@/lib/api";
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
  Input,
  Select,
} from "@/components/ui/primitives";

interface MealDoc {
  id: string;
  meal_type: string;
  meal_name: string;
  date_str: string;
  items: Array<{ food_name: string; quantity_grams: number; source: string }>;
  total_nutrition: { macronutrients: Record<string, number | null> };
}

interface FoodOption {
  id: string;
  name: string;
  default_serving_grams: number;
}

export default function MealsPage() {
  const [dateStr, setDateStr] = useState(formatDateISO());
  const [meals, setMeals] = useState<MealDoc[]>([]);
  const [foods, setFoods] = useState<FoodOption[]>([]);
  const [mealName, setMealName] = useState("");
  const [mealType, setMealType] = useState("lunch");
  const [draftItems, setDraftItems] = useState<Array<{ food_id: string; quantity_grams: number }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadMeals = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: MealDoc[] }>(`/meals?date_str=${dateStr}`);
      setMeals(res.items || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to fetch meals.");
    }
  }, [dateStr]);

  useEffect(() => {
    void loadMeals();
    apiRequest<{ items: FoodOption[] }>("/foods?page_size=50")
      .then((res) => {
        const list = res.items || [];
        setFoods(list);
        if (list.length > 0 && draftItems.length === 0) {
          setDraftItems([{ food_id: list[0].id, quantity_grams: list[0].default_serving_grams || 100 }]);
        }
      })
      .catch(() => {});
  }, [loadMeals]);

  const handleCreateMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftItems.length) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest("/meals", {
        method: "POST",
        body: JSON.stringify({
          meal_type: mealType,
          meal_name: mealName.trim() || `${mealType} meal`,
          date_str: dateStr,
          items: draftItems,
        }),
      });
      setMealName("");
      await loadMeals();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to save meal.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMeal = async (id: string) => {
    try {
      await apiRequest(`/meals/${id}`, { method: "DELETE" });
      await loadMeals();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not delete meal.");
    }
  };

  return (
    <UserShell
      title="Daily Meals"
      subtitle="Log multi-food meals or manage confirmed meal snapshots"
      actions={
        <Input
          type="date"
          value={dateStr}
          onChange={(e) => setDateStr(e.target.value)}
          className="w-auto"
        />
      }
    >
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UtensilsCrossed className="h-4 w-4 text-emerald-600" />
              Log New Meal
            </CardTitle>
            <CardDescription>Nutrition snapshot calculated automatically</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateMeal} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Meal Name</label>
                <Input
                  placeholder="e.g., Dal Tadka & Roti Lunch"
                  value={mealName}
                  onChange={(e) => setMealName(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Meal Slot</label>
                <Select value={mealType} onChange={(e) => setMealType(e.target.value)}>
                  <option value="breakfast">Breakfast</option>
                  <option value="lunch">Lunch</option>
                  <option value="dinner">Dinner</option>
                  <option value="snacks">Snacks</option>
                </Select>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-600">Items</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (foods[0]) {
                        setDraftItems([...draftItems, { food_id: foods[0].id, quantity_grams: 100 }]);
                      }
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Row
                  </Button>
                </div>

                {draftItems.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <Select
                      className="col-span-7"
                      value={row.food_id}
                      onChange={(e) => {
                        const next = [...draftItems];
                        next[idx].food_id = e.target.value;
                        setDraftItems(next);
                      }}
                    >
                      {foods.map((f) => (
                        <option key={f.id} value={f.id}>{f.name}</option>
                      ))}
                    </Select>
                    <Input
                      type="number"
                      min={1}
                      className="col-span-3"
                      value={row.quantity_grams}
                      onChange={(e) => {
                        const next = [...draftItems];
                        next[idx].quantity_grams = Number(e.target.value) || 50;
                        setDraftItems(next);
                      }}
                    />
                    <button
                      type="button"
                      className="col-span-2 text-rose-500 hover:text-rose-700 flex justify-center"
                      onClick={() => {
                        if (draftItems.length > 1) {
                          setDraftItems(draftItems.filter((_, i) => i !== idx));
                        }
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>

              <Button type="submit" className="w-full" disabled={saving || foods.length === 0}>
                {saving ? "Saving Meal..." : "Confirm & Log Meal"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Confirmed Meals ({meals.length})</CardTitle>
            <CardDescription>Immutable snapshots logged for {dateStr}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {meals.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">No meals logged on {dateStr}.</p>
            ) : (
              meals.map((m) => {
                const mac = m.total_nutrition?.macronutrients || {};
                return (
                  <div key={m.id} className="rounded-xl border border-slate-200 p-4 flex items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <Badge tone="emerald" className="capitalize">{m.meal_type}</Badge>
                        <h4 className="font-semibold text-slate-900">{m.meal_name}</h4>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {m.items.map((it) => `${it.food_name} (${it.quantity_grams}g)`).join(" · ")}
                      </p>
                      <div className="flex flex-wrap gap-3 mt-2 text-xs font-medium text-slate-700">
                        <span>{formatNutrientValue(mac.calories, "kcal")}</span>
                        <span>P: {formatNutrientValue(mac.protein, "g")}</span>
                        <span>C: {formatNutrientValue(mac.total_carbohydrates, "g")}</span>
                        <span>F: {formatNutrientValue(mac.total_fats, "g")}</span>
                        <span>Fiber: {formatNutrientValue(mac.dietary_fiber, "g")}</span>
                      </div>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => void handleDeleteMeal(m.id)}>
                      <Trash2 className="h-4 w-4 text-rose-500" />
                    </Button>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>
    </UserShell>
  );
}
