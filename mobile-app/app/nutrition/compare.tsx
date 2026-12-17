import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { GitCompare } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import type { FoodRecord, NutritionSnapshot } from "@/types/api";
import { formatNutrientValue } from "@/utils/format";
import {
  AlertBox,
  BadgePill,
  Card,
  InputField,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

export default function FoodCompareScreen() {
  const colors = useThemeStore((s) => s.colors);
  const [search, setSearch] = useState("");
  const [foodA, setFoodA] = useState<FoodRecord | null>(null);
  const [foodB, setFoodB] = useState<FoodRecord | null>(null);
  const [gramsA, setGramsA] = useState("100");
  const [gramsB, setGramsB] = useState("100");
  const [snapA, setSnapA] = useState<NutritionSnapshot | null>(null);
  const [snapB, setSnapB] = useState<NutritionSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const foodsQuery = useQuery({
    queryKey: ["compare-foods-list", search],
    queryFn: () =>
      apiRequest<{ items: FoodRecord[] }>(
        `/foods?q=${encodeURIComponent(search.trim())}&page_size=15`
      ),
  });

  const runComparison = async () => {
    setError(null);
    if (!foodA || !foodB) {
      setError("Select both Food A and Food B first.");
      return;
    }
    const gA = Math.max(1, Number(gramsA) || 100);
    const gB = Math.max(1, Number(gramsB) || 100);
    setLoading(true);
    try {
      const [resA, resB] = await Promise.all([
        apiRequest<{ nutrition: NutritionSnapshot }>("/foods/calculate", {
          method: "POST",
          data: { food_id: foodA.id, quantity_grams: gA },
        }),
        apiRequest<{ nutrition: NutritionSnapshot }>("/foods/calculate", {
          method: "POST",
          data: { food_id: foodB.id, quantity_grams: gB },
        }),
      ]);
      setSnapA(resA.nutrition);
      setSnapB(resB.nutrition);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to calculate food comparison.");
    } finally {
      setLoading(false);
    }
  };

  const rows: Array<{
    label: string;
    group: "macronutrients" | "minerals" | "vitamins";
    key: string;
    unit: string;
  }> = [
    { label: "Calories", group: "macronutrients", key: "calories", unit: "kcal" },
    { label: "Protein", group: "macronutrients", key: "protein", unit: "g" },
    { label: "Carbohydrates", group: "macronutrients", key: "total_carbohydrates", unit: "g" },
    { label: "Dietary Fiber", group: "macronutrients", key: "dietary_fiber", unit: "g" },
    { label: "Total Fat", group: "macronutrients", key: "total_fats", unit: "g" },
    { label: "Saturated Fat", group: "macronutrients", key: "saturated_fats", unit: "g" },
    { label: "Omega-3", group: "macronutrients", key: "omega_3", unit: "g" },
    { label: "Iron", group: "minerals", key: "iron", unit: "mg" },
    { label: "Calcium", group: "minerals", key: "calcium", unit: "mg" },
    { label: "Potassium", group: "minerals", key: "potassium", unit: "mg" },
    { label: "Vitamin C", group: "vitamins", key: "vitamin_c", unit: "mg" },
    { label: "Vitamin B12", group: "vitamins", key: "vitamin_b12", unit: "mcg" },
  ];

  return (
    <ScreenContainer>
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <GitCompare size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Side-by-Side Nutrient Compare</Text>
        </View>
        <InputField
          label="Filter Foods"
          placeholder="Search paneer, chicken, dal, oats..."
          value={search}
          onChangeText={setSearch}
        />

        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, padding: 10, borderRadius: 12 }}>
            <Text style={{ fontSize: 11, color: colors.muted }}>Food A</Text>
            <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>
              {foodA?.name || "Not selected"}
            </Text>
          </View>
          <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, padding: 10, borderRadius: 12 }}>
            <Text style={{ fontSize: 11, color: colors.muted }}>Food B</Text>
            <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>
              {foodB?.name || "Not selected"}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <InputField label="Food A Grams" keyboardType="numeric" value={gramsA} onChangeText={setGramsA} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Food B Grams" keyboardType="numeric" value={gramsB} onChangeText={setGramsB} />
          </View>
        </View>

        {error ? <AlertBox tone="error" message={error} /> : null}
        <PrimaryButton title="Compare Selected Foods" loading={loading} onPress={() => void runComparison()} />
      </Card>

      {snapA && snapB && foodA && foodB ? (
        <Card style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <Text style={{ flex: 1, fontSize: 12, fontWeight: "700", color: colors.muted }}>Nutrient</Text>
            <Text style={{ flex: 1, fontSize: 12, fontWeight: "700", color: colors.emeraldText, textAlign: "right" }}>
              {foodA.name}
            </Text>
            <Text style={{ flex: 1, fontSize: 12, fontWeight: "700", color: colors.sky, textAlign: "right" }}>
              {foodB.name}
            </Text>
          </View>
          {rows.map((r) => (
            <View key={r.label} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 }}>
              <Text style={{ flex: 1, fontSize: 12, color: colors.text }}>{r.label}</Text>
              <Text style={{ flex: 1, fontSize: 12, fontWeight: "600", color: colors.text, textAlign: "right" }}>
                {formatNutrientValue(snapA[r.group]?.[r.key], r.unit)}
              </Text>
              <Text style={{ flex: 1, fontSize: 12, fontWeight: "600", color: colors.text, textAlign: "right" }}>
                {formatNutrientValue(snapB[r.group]?.[r.key], r.unit)}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}

      <Card style={{ gap: 8 }}>
        <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>Pick Foods to Assign</Text>
        {(foodsQuery.data?.items || []).map((f) => (
          <View
            key={f.id}
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              paddingVertical: 8,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
            }}
          >
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={{ fontSize: 13, fontWeight: "600", color: colors.text }}>{f.name}</Text>
              <Text style={{ fontSize: 11, color: colors.muted }}>
                {formatNutrientValue(f.macronutrients_per_100g?.calories, "kcal/100g", 0)}
              </Text>
            </View>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable onPress={() => setFoodA(f)}>
                <BadgePill label="Set A" tone={foodA?.id === f.id ? "emerald" : "slate"} />
              </Pressable>
              <Pressable onPress={() => setFoodB(f)}>
                <BadgePill label="Set B" tone={foodB?.id === f.id ? "sky" : "slate"} />
              </Pressable>
            </View>
          </View>
        ))}
      </Card>
    </ScreenContainer>
  );
}
