"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ChefHat, Check, Clock, Plus, Search } from "lucide-react";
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

interface RecipeSummary {
  id: string;
  title: string;
  description: string;
  cuisine: string;
  diet_classification: string;
  category: string;
  prep_time_min: number;
  cook_time_min: number;
  servings: number;
  instructions: string[];
  per_serving_nutrition: {
    macronutrients: Record<string, number | null>;
    vitamins: Record<string, number | null>;
    minerals: Record<string, number | null>;
  };
}

interface RecipeIngredient {
  food_name: string;
  weight_grams: number;
  preparation_note: string;
}

export default function RecipesPage() {
  const [q, setQ] = useState("");
  const [diet, setDiet] = useState("all");
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [selected, setSelected] = useState<RecipeSummary | null>(null);
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>([]);
  const [mealSlot, setMealSlot] = useState("lunch");
  const [loggedMsg, setLoggedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRecipes = useCallback(async () => {
    try {
      const params = new URLSearchParams({ q, diet });
      const res = await apiRequest<{ items: RecipeSummary[] }>(`/recipes?${params.toString()}`);
      setRecipes(res.items || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to load recipes.");
    }
  }, [q, diet]);

  useEffect(() => {
    void loadRecipes();
  }, [loadRecipes]);

  const selectRecipe = async (rec: RecipeSummary) => {
    setSelected(rec);
    setLoggedMsg(null);
    try {
      const detail = await apiRequest<{ recipe: RecipeSummary; ingredients: RecipeIngredient[] }>(`/recipes/${rec.id}`);
      setSelected(detail.recipe);
      setIngredients(detail.ingredients || []);
    } catch {
      setIngredients([]);
    }
  };

  const handleLogServing = async () => {
    if (!selected) return;
    try {
      await apiRequest("/meals", {
        method: "POST",
        body: JSON.stringify({
          meal_type: mealSlot,
          meal_name: selected.title,
          date_str: formatDateISO(),
          items: [{ recipe_id: selected.id, servings_count: 1 }],
        }),
      });
      setLoggedMsg(`Logged 1 serving of ${selected.title} to ${mealSlot}!`);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not log recipe.");
    }
  };

  return (
    <UserShell
      title="Verified Healthy Recipes"
      subtitle="Every recipe's nutrition is calculated ingredient-by-ingredient via NutriVision's Nutrition Engine"
    >
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <Card>
            <CardContent className="pt-5 grid gap-3 sm:grid-cols-2">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-3" />
                <Input placeholder="Search recipes..." className="pl-10" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <Select value={diet} onChange={(e) => setDiet(e.target.value)}>
                <option value="all">All Dietary Types</option>
                <option value="vegetarian">Vegetarian</option>
                <option value="vegan">Vegan</option>
                <option value="non_vegetarian">Non-Vegetarian</option>
              </Select>
            </CardContent>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2">
            {recipes.map((r) => {
              const mac = r.per_serving_nutrition?.macronutrients || {};
              return (
                <Card
                  key={r.id}
                  onClick={() => void selectRecipe(r)}
                  className={`cursor-pointer transition ${
                    selected?.id === r.id ? "ring-2 ring-emerald-500" : ""
                  }`}
                >
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <Badge tone="emerald">{r.diet_classification}</Badge>
                      <span className="text-xs text-slate-500 flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" /> {r.prep_time_min + r.cook_time_min} min
                      </span>
                    </div>
                    <CardTitle className="mt-2">{r.title}</CardTitle>
                    <CardDescription>{r.cuisine} · {r.category} · {r.servings} serving(s)</CardDescription>
                  </CardHeader>
                  <CardContent className="text-xs font-semibold text-emerald-700 flex gap-3">
                    <span>{mac.calories ?? "—"} kcal</span>
                    <span>{mac.protein ?? "—"} g Protein</span>
                    <span>{mac.dietary_fiber ?? "—"} g Fiber</span>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>

        <Card className="h-fit sticky top-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ChefHat className="h-4 w-4 text-emerald-600" />
              {selected ? selected.title : "Recipe Details"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!selected ? (
              <p className="text-sm text-slate-500 py-8 text-center">Select a recipe to inspect ingredients and steps.</p>
            ) : (
              <div className="space-y-4 text-sm">
                <p className="text-slate-600 text-xs">{selected.description}</p>

                <div>
                  <h4 className="font-semibold text-slate-900 mb-1.5 text-xs uppercase tracking-wider">Ingredients</h4>
                  <ul className="space-y-1 text-xs text-slate-700">
                    {ingredients.map((ing, i) => (
                      <li key={i} className="flex justify-between">
                        <span>{ing.food_name}</span>
                        <span className="font-medium">{ing.weight_grams} g</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="font-semibold text-slate-900 mb-1.5 text-xs uppercase tracking-wider">Instructions</h4>
                  <ol className="list-decimal pl-4 space-y-1 text-xs text-slate-600">
                    {selected.instructions.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </div>

                <div className="border-t border-slate-100 pt-3 text-xs space-y-1">
                  <p className="font-semibold text-slate-900">Per Serving Nutrition:</p>
                  <p className="text-slate-600">
                    {formatNutrientValue(selected.per_serving_nutrition?.macronutrients?.calories, "kcal")} ·{" "}
                    {formatNutrientValue(selected.per_serving_nutrition?.macronutrients?.protein, "g")} protein ·{" "}
                    {formatNutrientValue(selected.per_serving_nutrition?.macronutrients?.dietary_fiber, "g")} fiber
                  </p>
                </div>

                <div className="space-y-2 pt-2">
                  <Select value={mealSlot} onChange={(e) => setMealSlot(e.target.value)}>
                    <option value="breakfast">Breakfast</option>
                    <option value="lunch">Lunch</option>
                    <option value="dinner">Dinner</option>
                    <option value="snacks">Snacks</option>
                  </Select>
                  <Button className="w-full" onClick={handleLogServing}>
                    <Plus className="h-4 w-4" />
                    Log 1 Serving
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
    </UserShell>
  );
}
