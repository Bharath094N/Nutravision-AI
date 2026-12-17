import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, PlusCircle, Trash2 } from "lucide-react-native";
import { Alert, Pressable, Text, View } from "react-native";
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

interface MealDoc {
  id: string;
  meal_name: string;
  meal_type: "breakfast" | "lunch" | "dinner" | "snacks";
  date_str: string;
  notes?: string | null;
  total_nutrition?: NutritionSnapshot;
  items?: Array<{ food_name: string; quantity_grams: number }>;
}

const SLOTS = ["breakfast", "lunch", "dinner", "snacks"] as const;

export default function MealHistoryScreen() {
  const colors = useThemeStore((s) => s.colors);
  const { isOnline, cachedMeals, saveMealsCache, enqueueAction } = useOfflineStore();
  const queryClient = useQueryClient();
  const [slotFilter, setSlotFilter] = useState<string>("all");

  // Add / Edit form state
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [mealName, setMealName] = useState("");
  const [mealType, setMealType] = useState<(typeof SLOTS)[number]>("lunch");
  const [calories, setCalories] = useState("");
  const [protein, setProtein] = useState("");
  const [carbs, setCarbs] = useState("");
  const [fats, setFats] = useState("");
  const [fiber, setFiber] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [pageLimit, setPageLimit] = useState(25);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);

  const mealsQuery = useQuery({
    queryKey: ["meal-history", pageLimit],
    queryFn: () => apiRequest<{ items: MealDoc[]; has_more?: boolean; total?: number }>(`/meals?limit=${pageLimit}&skip=0`),
  });

  useEffect(() => {
    if (mealsQuery.data?.items) {
      void saveMealsCache(
        mealsQuery.data.items.slice(0, 40).map((m) => ({
          id: m.id,
          meal_name: m.meal_name,
          date_str: m.date_str,
          meal_type: m.meal_type,
          calories: m.total_nutrition?.macronutrients?.calories ?? null,
        }))
      );
    }
  }, [mealsQuery.data, saveMealsCache]);

  const resetForm = () => {
    setEditingId(null);
    setMealName("");
    setMealType("lunch");
    setCalories("");
    setProtein("");
    setCarbs("");
    setFats("");
    setFiber("");
    setNotes("");
    setShowForm(false);
  };

  const openEdit = (m: MealDoc) => {
    const mac = m.total_nutrition?.macronutrients || {};
    setEditingId(m.id);
    setMealName(m.meal_name);
    setMealType(SLOTS.includes(m.meal_type) ? m.meal_type : "lunch");
    setCalories(mac.calories != null ? String(mac.calories) : "");
    setProtein(mac.protein != null ? String(mac.protein) : "");
    setCarbs(mac.total_carbohydrates != null ? String(mac.total_carbohydrates) : "");
    setFats(mac.total_fats != null ? String(mac.total_fats) : "");
    setFiber(mac.dietary_fiber != null ? String(mac.dietary_fiber) : "");
    setNotes(m.notes || "");
    setShowForm(true);
    setFeedback(null);
  };

  const parseOptNum = (raw: string): number | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const num = Number(trimmed);
    return Number.isNaN(num) || num < 0 ? undefined : num;
  };

  const handleSaveMeal = async () => {
    const trimmedName = mealName.trim();
    const calVal = parseOptNum(calories);
    if (!trimmedName) {
      setFeedback({ tone: "error", text: "Enter a meal name before saving." });
      return;
    }
    if (!editingId && calVal === undefined) {
      setFeedback({ tone: "error", text: "Enter estimated calories (>= 0)." });
      return;
    }

    const itemPayload =
      calVal !== undefined
        ? [
            {
              food_name: trimmedName,
              calories: calVal,
              protein: parseOptNum(protein),
              carbohydrates: parseOptNum(carbs),
              fats: parseOptNum(fats),
              fiber: parseOptNum(fiber),
              quantity_grams: 100,
            },
          ]
        : undefined;

    if (!editingId && !isOnline) {
      await enqueueAction({
        type: "log_meal",
        endpoint: "/meals",
        payload: {
          meal_type: mealType,
          meal_name: trimmedName,
          date_str: todayISO(),
          notes: notes.trim() || undefined,
          items: itemPayload,
        },
        label: `Log ${trimmedName}`,
      });
      resetForm();
      setFeedback({ tone: "info", text: "Meal queued offline and will sync automatically when connected." });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      if (editingId) {
        await apiRequest(`/meals/${editingId}`, {
          method: "PUT",
          data: {
            meal_name: trimmedName,
            meal_type: mealType,
            notes: notes.trim() || null,
            ...(itemPayload ? { items: itemPayload } : {}),
          },
        });
        setFeedback({ tone: "success", text: `Updated '${trimmedName}'.` });
      } else {
        await apiRequest("/meals", {
          method: "POST",
          data: {
            meal_type: mealType,
            meal_name: trimmedName,
            date_str: todayISO(),
            notes: notes.trim() || undefined,
            items: itemPayload,
          },
        });
        setFeedback({ tone: "success", text: `Saved '${trimmedName}' to your nutrition log.` });
      }
      resetForm();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["meal-history"] }),
        queryClient.invalidateQueries({ queryKey: ["daily-nutrition"] }),
        queryClient.invalidateQueries({ queryKey: ["weekly-analytics"] }),
      ]);
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : "Could not save meal changes.",
      });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = (mealId: string, name: string) => {
    Alert.alert("Delete Meal Log", `Remove '${name}' from your history?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void (async () => {
            try {
              await apiRequest(`/meals/${mealId}`, { method: "DELETE" });
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: ["meal-history"] }),
                queryClient.invalidateQueries({ queryKey: ["daily-nutrition"] }),
                queryClient.invalidateQueries({ queryKey: ["weekly-analytics"] }),
              ]);
              setFeedback({ tone: "info", text: `Deleted '${name}'.` });
            } catch (err) {
              setFeedback({
                tone: "error",
                text: err instanceof Error ? err.message : "Failed to delete meal.",
              });
            }
          })();
        },
      },
    ]);
  };

  const liveItems = mealsQuery.data?.items;
  const rows: Array<{
    id: string;
    meal_name: string;
    meal_type: string;
    date_str: string;
    calories: number | null;
    protein?: number | null;
    itemsCount?: number;
    raw?: MealDoc;
  }> = liveItems
    ? liveItems.map((m) => ({
        id: m.id,
        meal_name: m.meal_name,
        meal_type: m.meal_type,
        date_str: m.date_str,
        calories: m.total_nutrition?.macronutrients?.calories ?? null,
        protein: m.total_nutrition?.macronutrients?.protein ?? null,
        itemsCount: m.items?.length ?? 0,
        raw: m,
      }))
    : cachedMeals;

  const filtered = slotFilter === "all" ? rows : rows.filter((r) => r.meal_type === slotFilter);

  return (
    <ScreenContainer refreshing={mealsQuery.isRefetching} onRefresh={() => void mealsQuery.refetch()}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: colors.text }}>Meals & Nutrition Logs</Text>
        <Pressable
          testID="meal-toggle-form-btn"
          onPress={() => {
            if (showForm && !editingId) {
              resetForm();
            } else {
              setEditingId(null);
              setMealName("");
              setCalories("");
              setProtein("");
              setCarbs("");
              setFats("");
              setFiber("");
              setNotes("");
              setShowForm(true);
            }
          }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            backgroundColor: colors.emerald,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 10,
          }}
        >
          <PlusCircle size={15} color="#ffffff" />
          <Text style={{ fontSize: 12, fontWeight: "700", color: "#ffffff" }}>
            {showForm ? "Close Form" : "Add Meal"}
          </Text>
        </Pressable>
      </View>

      {feedback ? <AlertBox tone={feedback.tone} message={feedback.text} /> : null}

      {showForm ? (
        <Card style={{ gap: 10, borderColor: colors.emerald, borderWidth: 1.5 }}>
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
            {editingId ? "Edit Saved Meal" : "Log New Meal"}
          </Text>
          <InputField
            label="Meal Name"
            placeholder="e.g. Grilled Paneer Salad"
            value={mealName}
            onChangeText={setMealName}
          />
          <View style={{ flexDirection: "row", gap: 6 }}>
            {SLOTS.map((slot) => (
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
                    color: mealType === slot ? "#ffffff" : colors.text,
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
              <InputField
                label="Calories (kcal)"
                placeholder="420"
                keyboardType="decimal-pad"
                value={calories}
                onChangeText={setCalories}
              />
            </View>
            <View style={{ flex: 1 }}>
              <InputField
                label="Protein (g)"
                placeholder="25"
                keyboardType="decimal-pad"
                value={protein}
                onChangeText={setProtein}
              />
            </View>
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <InputField
                label="Carbs (g)"
                placeholder="45"
                keyboardType="decimal-pad"
                value={carbs}
                onChangeText={setCarbs}
              />
            </View>
            <View style={{ flex: 1 }}>
              <InputField
                label="Fats (g)"
                placeholder="14"
                keyboardType="decimal-pad"
                value={fats}
                onChangeText={setFats}
              />
            </View>
            <View style={{ flex: 1 }}>
              <InputField
                label="Fiber (g)"
                placeholder="6"
                keyboardType="decimal-pad"
                value={fiber}
                onChangeText={setFiber}
              />
            </View>
          </View>
          <InputField
            label="Notes (optional)"
            placeholder="Homemade, low oil"
            value={notes}
            onChangeText={setNotes}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <PrimaryButton title="Cancel" variant="outline" onPress={resetForm} />
            </View>
            <View style={{ flex: 1 }}>
              <PrimaryButton
                testID="meal-save-btn"
                title={editingId ? "Update Meal" : "Save Meal"}
                loading={saving}
                onPress={() => void handleSaveMeal()}
              />
            </View>
          </View>
        </Card>
      ) : null}

      <View style={{ flexDirection: "row", gap: 6 }}>
        {["all", ...SLOTS].map((s) => (
          <Pressable
            key={s}
            onPress={() => setSlotFilter(s)}
            style={{
              flex: 1,
              paddingVertical: 8,
              borderRadius: 10,
              backgroundColor: slotFilter === s ? colors.emerald : colors.surface,
              borderWidth: 1,
              borderColor: slotFilter === s ? colors.emerald : colors.border,
              alignItems: "center",
            }}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: "700",
                color: slotFilter === s ? "#fff" : colors.text,
                textTransform: "capitalize",
              }}
            >
              {s}
            </Text>
          </Pressable>
        ))}
      </View>

      {filtered.length ? (
        filtered.map((meal) => (
          <Card key={meal.id} style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>{meal.meal_name}</Text>
                <Text style={{ fontSize: 11, color: colors.muted }}>
                  {meal.date_str} · {meal.meal_type}
                </Text>
              </View>
              <BadgePill label={formatNutrientValue(meal.calories, "kcal", 0)} />
            </View>

            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {meal.protein !== undefined ? `Protein: ${formatNutrientValue(meal.protein, "g")}` : "Cached meal summary"}
                {meal.itemsCount ? ` · ${meal.itemsCount} item(s)` : ""}
              </Text>
              {isOnline && liveItems && meal.raw ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Pressable
                    accessibilityLabel={`Edit ${meal.meal_name}`}
                    onPress={() => openEdit(meal.raw!)}
                    style={{ padding: 4 }}
                  >
                    <Pencil size={15} color={colors.emerald} />
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Delete ${meal.meal_name}`}
                    onPress={() => confirmDelete(meal.id, meal.meal_name)}
                    style={{ padding: 4 }}
                  >
                    <Trash2 size={16} color={colors.rose} />
                  </Pressable>
                </View>
              ) : null}
            </View>
          </Card>
        ))
      ) : (
        <EmptyState
          title="No logged meals match"
          subtitle="Tap Add Meal above, scan a dish, or search verified foods to log nutrition."
        />
      )}
      {mealsQuery.data?.has_more ? (
        <PrimaryButton
          title={`Load More Meals (${filtered.length} / ${mealsQuery.data.total ?? "..."})`}
          variant="outline"
          onPress={() => setPageLimit((p) => p + 25)}
        />
      ) : null}
    </ScreenContainer>
  );
}
