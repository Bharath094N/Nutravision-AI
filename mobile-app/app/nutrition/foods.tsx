import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Barcode, Calculator, PlusCircle, Search } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useOfflineStore } from "@/store/offlineStore";
import { useThemeStore } from "@/store/themeStore";
import type { FoodRecord, NutritionSnapshot } from "@/types/api";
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

interface FoodSearchResp {
  items: FoodRecord[];
  external_items: Array<{ name: string; source: string; calories_per_100g?: number | null }>;
  total: number;
}

interface PortionCalcResp {
  food_id: string;
  food_name: string;
  quantity_grams: number;
  nutrition: NutritionSnapshot;
}

export default function FoodSearchAndLogScreen() {
  const colors = useThemeStore((s) => s.colors);
  const { isOnline, enqueueAction } = useOfflineStore();
  const queryClient = useQueryClient();

  const [queryText, setQueryText] = useState("");
  const [submittedQ, setSubmittedQ] = useState("");
  const [dietFilter, setDietFilter] = useState("all");

  const [barcode, setBarcode] = useState("");
  const [barcodeResult, setBarcodeResult] = useState<{
    source: string;
    product: Record<string, unknown>;
  } | null>(null);
  const [barcodeError, setBarcodeError] = useState<string | null>(null);

  const [selectedFood, setSelectedFood] = useState<FoodRecord | null>(null);
  const [portionGrams, setPortionGrams] = useState("150");
  const [mealType, setMealType] = useState<"breakfast" | "lunch" | "dinner" | "snacks">("lunch");
  const [calcResult, setCalcResult] = useState<PortionCalcResp | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusTone, setStatusTone] = useState<"success" | "warning" | "error">("success");
  const [busyAction, setBusyAction] = useState(false);

  const foodsQuery = useQuery({
    queryKey: ["foods-search", submittedQ, dietFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (submittedQ.trim()) params.set("q", submittedQ.trim());
      if (dietFilter !== "all") params.set("diet", dietFilter);
      params.set("include_external", submittedQ.trim() ? "true" : "false");
      params.set("page_size", "25");
      return apiRequest<FoodSearchResp>(`/foods?${params.toString()}`);
    },
  });

  const handleBarcodeLookup = async () => {
    setBarcodeError(null);
    setBarcodeResult(null);
    if (!barcode.trim()) {
      setBarcodeError("Enter a packaged food barcode number first.");
      return;
    }
    try {
      const res = await apiRequest<{ source: string; product: Record<string, unknown> }>(
        `/foods/barcode/${encodeURIComponent(barcode.trim())}`
      );
      setBarcodeResult(res);
    } catch (err) {
      setBarcodeError(err instanceof Error ? err.message : "Barcode product not found.");
    }
  };

  const handleCalculatePortion = async () => {
    if (!selectedFood) return;
    const grams = Number(portionGrams);
    if (Number.isNaN(grams) || grams <= 0) {
      setStatusTone("error");
      setStatusMsg("Enter a valid portion weight in grams (> 0).");
      return;
    }
    setBusyAction(true);
    setStatusMsg(null);
    try {
      const res = await apiRequest<PortionCalcResp>("/foods/calculate", {
        method: "POST",
        data: { food_id: selectedFood.id, quantity_grams: grams },
      });
      setCalcResult(res);
    } catch (err) {
      setStatusTone("error");
      setStatusMsg(err instanceof Error ? err.message : "Could not calculate portion nutrition.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleLogMeal = async () => {
    if (!selectedFood) return;
    const grams = Number(portionGrams);
    if (Number.isNaN(grams) || grams <= 0) {
      setStatusTone("error");
      setStatusMsg("Enter valid portion grams before logging.");
      return;
    }
    const payload = {
      meal_type: mealType,
      meal_name: selectedFood.name,
      date_str: todayISO(),
      items: [{ food_id: selectedFood.id, quantity_grams: grams }],
    };

    if (!isOnline) {
      await enqueueAction({
        type: "log_meal",
        endpoint: "/meals",
        payload,
        label: `Log ${selectedFood.name} (${grams}g)`,
      });
      setStatusTone("warning");
      setStatusMsg("Queued offline. Your meal will be confirmed cleanly once connectivity returns.");
      return;
    }

    setBusyAction(true);
    setStatusMsg(null);
    try {
      await apiRequest("/meals", { method: "POST", data: payload });
      await queryClient.invalidateQueries({ queryKey: ["daily-nutrition"] });
      await queryClient.invalidateQueries({ queryKey: ["meal-history"] });
      setStatusTone("success");
      setStatusMsg(`Logged '${selectedFood.name}' (${grams} g) to ${mealType}.`);
    } catch {
      await enqueueAction({
        type: "log_meal",
        endpoint: "/meals",
        payload,
        label: `Log ${selectedFood.name} (${grams}g)`,
      });
      setStatusTone("warning");
      setStatusMsg("Server unreachable — meal queued safely offline for automatic sync.");
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <ScreenContainer>
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Search size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Verified Food Catalog Search</Text>
        </View>
        <InputField
          label="Search Indian & International Foods"
          placeholder="e.g. idli, paneer, dal, oats, chicken..."
          value={queryText}
          onChangeText={setQueryText}
          returnKeyType="search"
          onSubmitEditing={() => setSubmittedQ(queryText)}
        />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {["all", "vegetarian", "vegan", "non_vegetarian"].map((d) => (
            <Pressable
              key={d}
              onPress={() => setDietFilter(d)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 999,
                backgroundColor: dietFilter === d ? colors.emerald : colors.surfaceAlt,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: dietFilter === d ? "#fff" : colors.text }}>
                {d.replace("_", " ")}
              </Text>
            </Pressable>
          ))}
        </View>
        <PrimaryButton title="Search Database" onPress={() => setSubmittedQ(queryText)} />
      </Card>

      {/* Barcode Lookup */}
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Barcode size={17} color={colors.sky} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Packaged Barcode Lookup</Text>
        </View>
        <InputField
          label="Barcode Digits"
          placeholder="e.g. 8901063092616 or 737628064502"
          keyboardType="numeric"
          value={barcode}
          onChangeText={setBarcode}
        />
        <PrimaryButton title="Lookup Barcode" variant="secondary" onPress={() => void handleBarcodeLookup()} />
        {barcodeError ? <AlertBox tone="warning" message={barcodeError} /> : null}
        {barcodeResult ? (
          <View style={{ backgroundColor: colors.surfaceAlt, padding: 12, borderRadius: 12, gap: 4 }}>
            <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>
              {String(barcodeResult.product.product_name || barcodeResult.product.name || "Packaged Product")}
            </Text>
            <Text style={{ fontSize: 11, color: colors.muted }}>Source: {barcodeResult.source}</Text>
            {barcodeResult.product.brands ? (
              <Text style={{ fontSize: 11, color: colors.muted }}>
                Brand: {String(barcodeResult.product.brands)}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Card>

      {/* Active Selected Food Calculator & Logger */}
      {selectedFood ? (
        <Card style={{ gap: 10, borderColor: colors.emerald, borderWidth: 1.5 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text, flex: 1 }}>
              {selectedFood.name}
            </Text>
            <BadgePill label={selectedFood.source || "VERIFIED"} />
          </View>

          <InputField
            label="Portion Weight (grams)"
            keyboardType="decimal-pad"
            value={portionGrams}
            onChangeText={setPortionGrams}
          />

          <View style={{ flexDirection: "row", gap: 6 }}>
            {(["breakfast", "lunch", "dinner", "snacks"] as const).map((slot) => (
              <Pressable
                key={slot}
                onPress={() => setMealType(slot)}
                style={{
                  flex: 1,
                  paddingVertical: 7,
                  borderRadius: 10,
                  backgroundColor: mealType === slot ? colors.emerald : colors.surfaceAlt,
                  alignItems: "center",
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "700",
                    color: mealType === slot ? "#fff" : colors.text,
                    textTransform: "capitalize",
                  }}
                >
                  {slot}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <PrimaryButton
                title="Calculate"
                variant="outline"
                loading={busyAction}
                onPress={() => void handleCalculatePortion()}
              />
            </View>
            <View style={{ flex: 1 }}>
              <PrimaryButton title="Log Meal" loading={busyAction} onPress={() => void handleLogMeal()} />
            </View>
          </View>

          {calcResult ? (
            <View style={{ backgroundColor: colors.surfaceAlt, padding: 12, borderRadius: 12, gap: 4 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Calculator size={14} color={colors.emerald} />
                <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
                  Nutrition for {calcResult.quantity_grams} g
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: colors.text }}>
                Calories: {formatNutrientValue(calcResult.nutrition.macronutrients.calories, "kcal", 0)} · Protein:{" "}
                {formatNutrientValue(calcResult.nutrition.macronutrients.protein, "g")} · Carbs:{" "}
                {formatNutrientValue(calcResult.nutrition.macronutrients.total_carbohydrates, "g")} · Fiber:{" "}
                {formatNutrientValue(calcResult.nutrition.macronutrients.dietary_fiber, "g")} · Fat:{" "}
                {formatNutrientValue(calcResult.nutrition.macronutrients.total_fats, "g")}
              </Text>
            </View>
          ) : null}

          {statusMsg ? <AlertBox tone={statusTone} message={statusMsg} /> : null}
        </Card>
      ) : null}

      {/* Search Results List */}
      <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>
        Matching Foods ({foodsQuery.data?.total ?? 0})
      </Text>
      {foodsQuery.data?.items?.length ? (
        foodsQuery.data.items.map((item) => (
          <Card key={item.id} style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text, flex: 1 }}>{item.name}</Text>
              <BadgePill label={item.category_name || "Food"} tone="slate" />
            </View>
            <Text style={{ fontSize: 12, color: colors.muted }}>
              Per 100g: {formatNutrientValue(item.macronutrients_per_100g?.calories, "kcal", 0)} · P{" "}
              {formatNutrientValue(item.macronutrients_per_100g?.protein, "g")} · C{" "}
              {formatNutrientValue(item.macronutrients_per_100g?.total_carbohydrates, "g")} · F{" "}
              {formatNutrientValue(item.macronutrients_per_100g?.total_fats, "g")}
            </Text>
            <Pressable
              onPress={() => {
                setSelectedFood(item);
                setPortionGrams(String(item.default_serving_grams || 100));
                setCalcResult(null);
                setStatusMsg(null);
              }}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}
            >
              <PlusCircle size={15} color={colors.emerald} />
              <Text style={{ fontSize: 12, fontWeight: "700", color: colors.emeraldText }}>
                Select for Portion Calc & Meal Logging
              </Text>
            </Pressable>
          </Card>
        ))
      ) : (
        <EmptyState title="No matching foods" subtitle="Try another search keyword or dietary filter." />
      )}
    </ScreenContainer>
  );
}
