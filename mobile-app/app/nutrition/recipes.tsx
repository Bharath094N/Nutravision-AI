import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Clock } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useOfflineStore } from "@/store/offlineStore";
import { useThemeStore } from "@/store/themeStore";
import type { NutritionSnapshot } from "@/types/api";
import { formatNutrientValue, todayISO } from "@/utils/format";
import {
  AlertBox,
  BadgePill,
  Card,
  EmptyState,
  InputField,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

interface RecipeSummary {
  id: string;
  title: string;
  description?: string;
  cuisine?: string;
  diet_classification?: string;
  category?: string;
  prep_time_min?: number;
  cook_time_min?: number;
  servings?: number;
  instructions?: string[];
  per_serving_nutrition?: NutritionSnapshot;
}

interface RecipeDetailResp {
  recipe: RecipeSummary;
  ingredients: Array<{ id: string; food_name?: string; weight_grams?: number; notes?: string }>;
}

export default function RecipesExplorerScreen() {
  const colors = useThemeStore((s) => s.colors);
  const { isOnline, enqueueAction } = useOfflineStore();
  const queryClient = useQueryClient();

  const [q, setQ] = useState("");
  const [diet, setDiet] = useState("all");
  const [selectedDetail, setSelectedDetail] = useState<RecipeDetailResp | null>(null);
  const [logNotice, setLogNotice] = useState<string | null>(null);

  const recipesQuery = useQuery({
    queryKey: ["recipes-list", q, diet],
    queryFn: () => {
      const p = new URLSearchParams();
      if (q.trim()) p.set("q", q.trim());
      if (diet !== "all") p.set("diet", diet);
      return apiRequest<{ items: RecipeSummary[] }>(`/recipes?${p.toString()}`);
    },
  });

  const openRecipeDetail = async (id: string) => {
    setLogNotice(null);
    try {
      const res = await apiRequest<RecipeDetailResp>(`/recipes/${id}`);
      setSelectedDetail(res);
    } catch (err) {
      setLogNotice(err instanceof Error ? err.message : "Could not load recipe details.");
    }
  };

  const logRecipeServing = async (rec: RecipeSummary) => {
    const payload = {
      meal_type: "lunch",
      meal_name: rec.title,
      date_str: todayISO(),
      items: [{ recipe_id: rec.id, servings_count: 1 }],
    };
    if (!isOnline) {
      await enqueueAction({
        type: "log_meal",
        endpoint: "/meals",
        payload,
        label: `Log ${rec.title}`,
      });
      setLogNotice("Queued offline cleanly for sync.");
      return;
    }
    try {
      await apiRequest("/meals", { method: "POST", data: payload });
      await queryClient.invalidateQueries({ queryKey: ["daily-nutrition"] });
      await queryClient.invalidateQueries({ queryKey: ["meal-history"] });
      setLogNotice(`Logged 1 serving of '${rec.title}' to today's meals.`);
    } catch {
      await enqueueAction({
        type: "log_meal",
        endpoint: "/meals",
        payload,
        label: `Log ${rec.title}`,
      });
      setLogNotice("Server busy — recipe meal queued offline cleanly.");
    }
  };

  return (
    <ScreenContainer refreshing={recipesQuery.isRefetching} onRefresh={() => void recipesQuery.refetch()}>
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <BookOpen size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Published Nutrition Recipes</Text>
        </View>
        <InputField label="Search Recipes" placeholder="e.g. moong dal, paneer, oats..." value={q} onChangeText={setQ} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {["all", "vegetarian", "vegan", "non_vegetarian"].map((d) => (
            <Pressable
              key={d}
              onPress={() => setDiet(d)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: diet === d ? colors.emerald : colors.surfaceAlt,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: diet === d ? "#fff" : colors.text }}>
                {d.replace("_", " ")}
              </Text>
            </Pressable>
          ))}
        </View>
      </Card>

      {logNotice ? <AlertBox tone="success" message={logNotice} /> : null}

      {selectedDetail ? (
        <Card style={{ gap: 8, borderColor: colors.emerald, borderWidth: 1.5 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ fontSize: 16, fontWeight: "800", color: colors.text, flex: 1 }}>
              {selectedDetail.recipe.title}
            </Text>
            <Pressable onPress={() => setSelectedDetail(null)}>
              <Text style={{ fontSize: 12, fontWeight: "700", color: colors.muted }}>Close</Text>
            </Pressable>
          </View>
          <Text style={{ fontSize: 12, color: colors.muted }}>
            {selectedDetail.recipe.cuisine} · {selectedDetail.recipe.diet_classification}
          </Text>
          {selectedDetail.ingredients.length > 0 && (
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>Ingredients</Text>
              {selectedDetail.ingredients.map((ing) => (
                <Text key={ing.id} style={{ fontSize: 12, color: colors.muted }}>
                  • {ing.food_name || "Ingredient"} — {ing.weight_grams || 0} g {ing.notes ? `(${ing.notes})` : ""}
                </Text>
              ))}
            </View>
          )}
          {selectedDetail.recipe.instructions?.length ? (
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>Preparation Steps</Text>
              {selectedDetail.recipe.instructions.map((step, idx) => (
                <Text key={idx} style={{ fontSize: 12, color: colors.text }}>
                  {idx + 1}. {step}
                </Text>
              ))}
            </View>
          ) : null}
          <PrimaryButton
            title="Log 1 Serving to Today's Meals"
            onPress={() => void logRecipeServing(selectedDetail.recipe)}
          />
        </Card>
      ) : null}

      {recipesQuery.data?.items?.length ? (
        recipesQuery.data.items.map((rec) => {
          const macros = rec.per_serving_nutrition?.macronutrients || {};
          const totalMin = (rec.prep_time_min || 0) + (rec.cook_time_min || 0);
          return (
            <Card key={rec.id} style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text, flex: 1 }}>{rec.title}</Text>
                <BadgePill label={rec.cuisine || "Chef"} />
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Clock size={13} color={colors.muted} />
                <Text style={{ fontSize: 12, color: colors.muted }}>
                  {totalMin} min · {formatNutrientValue(macros.calories, "kcal", 0)} · P{" "}
                  {formatNutrientValue(macros.protein, "g")} · Fiber {formatNutrientValue(macros.dietary_fiber, "g")}
                </Text>
              </View>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <PrimaryButton
                    title="View Recipe"
                    variant="outline"
                    onPress={() => void openRecipeDetail(rec.id)}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <PrimaryButton title="Log Serving" onPress={() => void logRecipeServing(rec)} />
                </View>
              </View>
            </Card>
          );
        })
      ) : (
        <EmptyState title="No recipes matched" subtitle="Adjust your search term or dietary filter." />
      )}
    </ScreenContainer>
  );
}
