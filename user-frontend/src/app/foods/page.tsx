"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Barcode, Calculator, Check, Plus, Search } from "lucide-react";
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

interface FoodRecord {
  id: string;
  name: string;
  aliases: string[];
  description: string;
  category_name: string;
  cuisine: string;
  diet_classification: string;
  preparation_method: string;
  default_serving_grams: number;
  serving_sizes: Array<{ label: string; grams: number }>;
  source: string;
  verification_status: string;
  macronutrients_per_100g: Record<string, number | null>;
  vitamins_per_100g: Record<string, number | null>;
  minerals_per_100g: Record<string, number | null>;
}

export default function FoodsPage() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [diet, setDiet] = useState("all");
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [foods, setFoods] = useState<FoodRecord[]>([]);
  const [selected, setSelected] = useState<FoodRecord | null>(null);
  const [grams, setGrams] = useState(100);
  const [calcResult, setCalcResult] = useState<{
    macronutrients: Record<string, number | null>;
    vitamins: Record<string, number | null>;
    minerals: Record<string, number | null>;
    unavailable_nutrients: string[];
  } | null>(null);
  const [mealSlot, setMealSlot] = useState("lunch");
  const [loggedMsg, setLoggedMsg] = useState<string | null>(null);
  const [barcode, setBarcode] = useState("");
  const [barcodeResult, setBarcodeResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadFoods = useCallback(async () => {
    try {
      const params = new URLSearchParams({ q: query, category, diet, page_size: "30" });
      const res = await apiRequest<{ items: FoodRecord[] }>(`/foods?${params.toString()}`);
      setFoods(res.items || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to load foods.");
    }
  }, [query, category, diet]);

  useEffect(() => {
    apiRequest<{ items: Array<{ id: string; name: string }> }>("/foods/categories")
      .then((res) => setCategories(res.items || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    void loadFoods();
  }, [loadFoods]);

  const calculatePortion = async (food: FoodRecord, weight: number) => {
    setSelected(food);
    setGrams(weight);
    setLoggedMsg(null);
    try {
      const res = await apiRequest<{ nutrition: typeof calcResult }>("/foods/calculate", {
        method: "POST",
        body: JSON.stringify({ food_id: food.id, quantity_grams: weight }),
      });
      setCalcResult(res.nutrition);
    } catch {
      setCalcResult(null);
    }
  };

  const handleQuickLog = async () => {
    if (!selected) return;
    try {
      await apiRequest("/meals", {
        method: "POST",
        body: JSON.stringify({
          meal_type: mealSlot,
          meal_name: selected.name,
          date_str: formatDateISO(),
          items: [{ food_id: selected.id, quantity_grams: grams }],
        }),
      });
      setLoggedMsg(`Added ${grams}g of ${selected.name} to ${mealSlot}!`);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to log meal.");
    }
  };

  const handleBarcodeSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBarcodeResult(null);
    if (!barcode.trim()) return;
    try {
      const res = await apiRequest<{ product: Record<string, unknown> }>(`/foods/barcode/${encodeURIComponent(barcode.trim())}`);
      setBarcodeResult(res.product);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Barcode not found.");
    }
  };

  return (
    <UserShell
      title="Food Database & Calculator"
      subtitle="Explore verified Indian and international foods, calculate custom weights, or scan packaged barcodes"
    >
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-5">
          <Card>
            <CardContent className="pt-5 grid gap-3 sm:grid-cols-3">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-3" />
                <Input
                  placeholder="Search roti, dal, paneer, oats..."
                  className="pl-10"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="all">All Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>{c.name}</option>
                ))}
              </Select>
              <Select value={diet} onChange={(e) => setDiet(e.target.value)}>
                <option value="all">All Diets</option>
                <option value="vegetarian">Vegetarian</option>
                <option value="vegan">Vegan</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="non_vegetarian">Non-Vegetarian</option>
              </Select>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Verified Food Records ({foods.length})</CardTitle>
              <CardDescription>Click any food to inspect all 36 nutrients and log a portion</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {foods.length === 0 ? (
                <p className="text-sm text-slate-500 py-6 text-center">No matching foods found.</p>
              ) : (
                foods.map((food) => (
                  <div
                    key={food.id}
                    onClick={() => void calculatePortion(food, food.default_serving_grams || 100)}
                    className={`rounded-xl border p-3.5 cursor-pointer transition flex items-center justify-between gap-3 ${
                      selected?.id === food.id
                        ? "border-emerald-500 bg-emerald-50/60"
                        : "border-slate-200 hover:border-emerald-300 bg-white"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900 text-sm">{food.name}</span>
                        <Badge tone="emerald">{food.diet_classification}</Badge>
                        <Badge tone="slate">{food.source}</Badge>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {food.category_name} · {food.cuisine} · {food.preparation_method}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-bold text-emerald-700 text-sm">
                        {food.macronutrients_per_100g?.calories ?? "—"} kcal
                      </p>
                      <p className="text-[11px] text-slate-500">per 100g</p>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Barcode className="h-4 w-4 text-emerald-600" />
                Packaged Barcode Lookup (Open Food Facts)
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleBarcodeSearch} className="flex gap-2">
                <Input
                  placeholder="Enter EAN/UPC barcode (e.g. 3017620422003)"
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                />
                <Button type="submit" variant="secondary">Lookup</Button>
              </form>
              {barcodeResult && (
                <div className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm">
                  <p className="font-semibold text-slate-900">{String(barcodeResult.product_name || "Product")}</p>
                  <p className="text-xs text-slate-600">{String(barcodeResult.brand || "")}</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div>
          <Card className="sticky top-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Calculator className="h-4 w-4 text-emerald-600" />
                Portion Calculator
              </CardTitle>
              <CardDescription>
                {selected ? selected.name : "Select a food on the left to compute exact nutrition"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!selected ? (
                <p className="text-sm text-slate-500 py-8 text-center">No food selected.</p>
              ) : (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Serving Weight (grams)</label>
                    <div className="flex gap-2">
                      <Input
                        type="number"
                        min={1}
                        value={grams}
                        onChange={(e) => void calculatePortion(selected, Number(e.target.value) || 1)}
                      />
                    </div>
                    {selected.serving_sizes?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {selected.serving_sizes.map((s) => (
                          <button
                            key={s.label}
                            type="button"
                            onClick={() => void calculatePortion(selected, s.grams)}
                            className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] hover:bg-emerald-50"
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {calcResult && (
                    <div className="space-y-1.5 text-xs border-t border-slate-100 pt-3">
                      {[
                        ["Calories", calcResult.macronutrients.calories, "kcal"],
                        ["Protein", calcResult.macronutrients.protein, "g"],
                        ["Carbs", calcResult.macronutrients.total_carbohydrates, "g"],
                        ["Fiber", calcResult.macronutrients.dietary_fiber, "g"],
                        ["Total Fat", calcResult.macronutrients.total_fats, "g"],
                        ["Healthy Fats", calcResult.macronutrients.healthy_fats, "g"],
                        ["Iron", calcResult.minerals.iron, "mg"],
                        ["Calcium", calcResult.minerals.calcium, "mg"],
                        ["Vitamin C", calcResult.vitamins.vitamin_c, "mg"],
                        ["Vitamin B12", calcResult.vitamins.vitamin_b12, "mcg"],
                      ].map(([k, v, u]) => (
                        <div key={String(k)} className="flex justify-between">
                          <span className="text-slate-600">{k}</span>
                          <span className="font-semibold text-slate-900">
                            {formatNutrientValue(v as number | null, String(u))}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="border-t border-slate-100 pt-3 space-y-2">
                    <Select value={mealSlot} onChange={(e) => setMealSlot(e.target.value)}>
                      <option value="breakfast">Log to Breakfast</option>
                      <option value="lunch">Log to Lunch</option>
                      <option value="dinner">Log to Dinner</option>
                      <option value="snacks">Log to Snacks</option>
                    </Select>
                    <Button className="w-full" onClick={handleQuickLog}>
                      <Plus className="h-4 w-4" />
                      Log Meal
                    </Button>
                    {loggedMsg && (
                      <p className="text-xs text-emerald-700 font-medium flex items-center gap-1">
                        <Check className="h-3.5 w-3.5" /> {loggedMsg}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </UserShell>
  );
}
