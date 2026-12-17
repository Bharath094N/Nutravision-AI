import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { CalendarDays, ShoppingBasket, Sparkles } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import { formatNutrientValue } from "@/utils/format";
import {
  AlertBox,
  BadgePill,
  Card,
  EmptyState,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

interface PlanMealSlot {
  recipe_id: string;
  title: string;
  cuisine?: string;
  prep_cook_time_min?: number;
  calories: number | null;
  protein: number | null;
  fiber: number | null;
}

interface MealPlanDoc {
  id: string;
  title: string;
  start_date: string;
  end_date: string;
  preferences_snapshot?: { dietary_pattern?: string; cuisine?: string };
  days: Array<{
    day_number: number;
    date: string;
    meals: Record<string, PlanMealSlot>;
    daily_totals?: Record<string, number | null>;
  }>;
  grocery_list: Array<{ food_id: string; name: string; category: string; total_grams: number; checked: boolean }>;
}

export default function MealPlannerScreen() {
  const colors = useThemeStore((s) => s.colors);
  const queryClient = useQueryClient();
  const router = useRouter();

  const [cuisine, setCuisine] = useState("All");
  const [maxTime, setMaxTime] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const plansQuery = useQuery({
    queryKey: ["meal-plans"],
    queryFn: () => apiRequest<{ items: MealPlanDoc[] }>("/meal-plans"),
  });

  const handleGenerate = async () => {
    setError(null);
    setGenerating(true);
    try {
      await apiRequest("/meal-plans/generate", {
        method: "POST",
        data: {
          cuisine: cuisine === "All" ? undefined : cuisine,
          max_cook_time_min: maxTime || undefined,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["meal-plans"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate meal plan.");
    } finally {
      setGenerating(false);
    }
  };

  const activePlan = plansQuery.data?.items?.[0] || null;

  return (
    <ScreenContainer refreshing={plansQuery.isRefetching} onRefresh={() => void plansQuery.refetch()}>
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <CalendarDays size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
            Generate Verified 7-Day Plan
          </Text>
        </View>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          Uses strictly verified MongoDB recipes and respects your dietary preference and allergen exclusions.
        </Text>

        <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>Cuisine Preference</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {["All", "Indian", "South Indian", "North Indian", "International"].map((c) => (
            <Pressable
              key={c}
              onPress={() => setCuisine(c)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: cuisine === c ? colors.emerald : colors.surfaceAlt,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: cuisine === c ? "#fff" : colors.text }}>
                {c}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>Max Cooking Time</Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          {[
            { label: "Any", val: null },
            { label: "<= 25 min", val: 25 },
            { label: "<= 45 min", val: 45 },
          ].map((t) => (
            <Pressable
              key={t.label}
              onPress={() => setMaxTime(t.val)}
              style={{
                flex: 1,
                paddingVertical: 7,
                borderRadius: 10,
                backgroundColor: maxTime === t.val ? colors.emerald : colors.surfaceAlt,
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: maxTime === t.val ? "#fff" : colors.text }}>
                {t.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {error ? <AlertBox tone="error" message={error} /> : null}
        <PrimaryButton
          title="Generate 7-Day Meal Plan"
          loading={generating}
          onPress={() => void handleGenerate()}
        />
      </Card>

      {activePlan ? (
        <>
          <Card style={{ gap: 8, backgroundColor: colors.surfaceAlt }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Sparkles size={16} color={colors.emerald} />
                <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>{activePlan.title}</Text>
              </View>
              <BadgePill label={`${activePlan.grocery_list?.length || 0} items`} />
            </View>
            <Text style={{ fontSize: 12, color: colors.muted }}>
              {activePlan.start_date} to {activePlan.end_date} · Cuisine: {activePlan.preferences_snapshot?.cuisine || "All"}
            </Text>
            <PrimaryButton
              title="Open Shopping / Grocery List"
              variant="secondary"
              onPress={() => router.push("/nutrition/grocery-list")}
            />
          </Card>

          {activePlan.days.map((d) => (
            <Card key={d.day_number} style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>
                  Day {d.day_number} · {d.date}
                </Text>
                <BadgePill label={formatNutrientValue(d.daily_totals?.calories, "kcal", 0)} />
              </View>
              {(["breakfast", "lunch", "dinner", "snacks"] as const).map((slot) => {
                const m = d.meals?.[slot];
                if (!m) return null;
                return (
                  <View
                    key={slot}
                    style={{
                      paddingTop: 6,
                      borderTopWidth: 1,
                      borderTopColor: colors.border,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "700", color: colors.emerald, textTransform: "uppercase" }}>
                      {slot}
                    </Text>
                    <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>{m.title}</Text>
                    <Text style={{ fontSize: 11, color: colors.muted }}>
                      {formatNutrientValue(m.calories, "kcal", 0)} · P {formatNutrientValue(m.protein, "g")} · Fiber{" "}
                      {formatNutrientValue(m.fiber, "g")}
                    </Text>
                  </View>
                );
              })}
            </Card>
          ))}
        </>
      ) : (
        <EmptyState
          title="No active meal plan yet"
          subtitle="Tap Generate 7-Day Meal Plan above to build a balanced week with an automatic shopping list."
        />
      )}
    </ScreenContainer>
  );
}
