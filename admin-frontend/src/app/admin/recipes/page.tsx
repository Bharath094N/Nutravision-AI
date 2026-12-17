"use client";

import React, { useEffect, useState } from "react";
import { Edit3, Plus, Trash2 } from "lucide-react";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface RecipeDoc {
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
  tags: string[];
  is_published: boolean;
  per_serving_nutrition: { macronutrients: Record<string, number | null> };
}

export default function AdminRecipesPage() {
  const [recipes, setRecipes] = useState<RecipeDoc[]>([]);
  const [foods, setFoods] = useState<Array<{ id: string; name: string }>>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [cuisine, setCuisine] = useState("Indian");
  const [diet, setDiet] = useState("vegetarian");
  const [category, setCategory] = useState("lunch");
  const [prepMin, setPrepMin] = useState(10);
  const [cookMin, setCookMin] = useState(20);
  const [servings, setServings] = useState(2);
  const [instructionsText, setInstructionsText] = useState("");
  const [ingredients, setIngredients] = useState<Array<{ food_id: string; weight_grams: number }>>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = async () => {
    const [rRes, fRes] = await Promise.all([
      adminApiRequest<{ items: RecipeDoc[] }>("/admin/recipes"),
      adminApiRequest<{ items: Array<{ id: string; name: string }> }>("/admin/foods?page_size=100"),
    ]);
    setRecipes(rRes.items || []);
    setFoods(fRes.items || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const openNew = () => {
    setEditingId(null);
    setTitle("");
    setDescription("");
    setCuisine("Indian");
    setDiet("vegetarian");
    setCategory("lunch");
    setPrepMin(10);
    setCookMin(20);
    setServings(2);
    setInstructionsText("Combine ingredients.\nCook until tender.");
    setIngredients(foods[0] ? [{ food_id: foods[0].id, weight_grams: 100 }] : []);
    setFormOpen(true);
  };

  const openEdit = async (r: RecipeDoc) => {
    const detail = await adminApiRequest<{
      recipe: RecipeDoc;
      ingredients: Array<{ food_id: string; weight_grams: number }>;
    }>(`/admin/recipes/${r.id}`);
    setEditingId(r.id);
    setTitle(detail.recipe.title);
    setDescription(detail.recipe.description || "");
    setCuisine(detail.recipe.cuisine);
    setDiet(detail.recipe.diet_classification);
    setCategory(detail.recipe.category);
    setPrepMin(detail.recipe.prep_time_min);
    setCookMin(detail.recipe.cook_time_min);
    setServings(detail.recipe.servings);
    setInstructionsText((detail.recipe.instructions || []).join("\n"));
    setIngredients(detail.ingredients.map((i) => ({ food_id: i.food_id, weight_grams: i.weight_grams })));
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const payload = {
      title,
      description,
      cuisine,
      diet_classification: diet,
      category,
      prep_time_min: Number(prepMin),
      cook_time_min: Number(cookMin),
      servings: Number(servings),
      instructions: instructionsText.split("\n").map((s) => s.trim()).filter(Boolean),
      ingredients,
      is_published: true,
    };
    try {
      if (editingId) {
        await adminApiRequest(`/admin/recipes/${editingId}`, { method: "PUT", body: JSON.stringify(payload) });
        setMsg(`Updated recipe '${title}' and recalculated nutrition.`);
      } else {
        await adminApiRequest("/admin/recipes", { method: "POST", body: JSON.stringify(payload) });
        setMsg(`Created recipe '${title}' via Nutrition Engine.`);
      }
      setFormOpen(false);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Failed to save recipe.");
    }
  };

  const handleDelete = async (id: string) => {
    await adminApiRequest(`/admin/recipes/${id}`, { method: "DELETE" });
    setMsg("Recipe deleted.");
    await load();
  };

  return (
    <AdminShell
      title="Recipe Management"
      subtitle="Recipes calculate total & per-serving nutrition via the same Python Nutrition Engine as food scans"
      actions={<Button onClick={openNew}><Plus className="h-4 w-4" /> Create Recipe</Button>}
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      {formOpen && (
        <Card className="mb-6 border-indigo-200">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>{editingId ? "Edit Recipe" : "New Verified Recipe"}</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => setFormOpen(false)}>Close</Button>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-4">
                <Input required placeholder="Recipe title" value={title} onChange={(e) => setTitle(e.target.value)} />
                <Input placeholder="Cuisine" value={cuisine} onChange={(e) => setCuisine(e.target.value)} />
                <Select value={diet} onChange={(e) => setDiet(e.target.value)}>
                  <option value="vegetarian">Vegetarian</option>
                  <option value="vegan">Vegan</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="non_vegetarian">Non-Vegetarian</option>
                </Select>
                <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="breakfast">Breakfast</option>
                  <option value="lunch">Lunch</option>
                  <option value="dinner">Dinner</option>
                  <option value="snacks">Snacks</option>
                </Select>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <Input placeholder="Description" className="sm:col-span-2" value={description} onChange={(e) => setDescription(e.target.value)} />
                <Input type="number" placeholder="Servings" value={servings} onChange={(e) => setServings(Number(e.target.value))} />
                <Input type="number" placeholder="Cook min" value={cookMin} onChange={(e) => setCookMin(Number(e.target.value))} />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-semibold text-slate-700">Ingredients (grams)</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => foods[0] && setIngredients([...ingredients, { food_id: foods[0].id, weight_grams: 100 }])}
                  >
                    + Add Ingredient
                  </Button>
                </div>
                {ingredients.map((ing, idx) => (
                  <div key={idx} className="flex gap-2 items-center">
                    <Select
                      value={ing.food_id}
                      onChange={(e) => {
                        const next = [...ingredients];
                        next[idx].food_id = e.target.value;
                        setIngredients(next);
                      }}
                    >
                      {foods.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </Select>
                    <Input
                      type="number"
                      className="w-32"
                      value={ing.weight_grams}
                      onChange={(e) => {
                        const next = [...ingredients];
                        next[idx].weight_grams = Number(e.target.value) || 50;
                        setIngredients(next);
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => ingredients.length > 1 && setIngredients(ingredients.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                ))}
              </div>

              <textarea
                className="w-full rounded-lg border border-slate-300 p-2.5 text-xs"
                rows={3}
                value={instructionsText}
                onChange={(e) => setInstructionsText(e.target.value)}
                placeholder="One preparation step per line"
              />
              <Button type="submit">Save & Compute Recipe Nutrition</Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-3">Recipe</th>
                <th className="p-3">Cuisine & Slot</th>
                <th className="p-3">Diet</th>
                <th className="p-3">Per Serving</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recipes.map((r) => {
                const mac = r.per_serving_nutrition?.macronutrients || {};
                return (
                  <tr key={r.id}>
                    <td className="p-3 font-semibold text-slate-900">{r.title}</td>
                    <td className="p-3">{r.cuisine} · {r.category} ({r.servings} srv)</td>
                    <td className="p-3"><Badge tone="indigo">{r.diet_classification}</Badge></td>
                    <td className="p-3">{mac.calories ?? "—"} kcal · {mac.protein ?? "—"}g P</td>
                    <td className="p-3 text-right space-x-1">
                      <Button size="sm" variant="ghost" onClick={() => void openEdit(r)}><Edit3 className="h-3.5 w-3.5" /></Button>
                      <Button size="sm" variant="ghost" onClick={() => void handleDelete(r.id)}><Trash2 className="h-3.5 w-3.5 text-rose-600" /></Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </AdminShell>
  );
}
