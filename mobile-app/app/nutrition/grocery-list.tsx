import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckSquare, ShoppingBasket, Square } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import { AlertBox, BadgePill, Card, EmptyState, ScreenContainer } from "@/components/ui/ThemePrimitives";

interface GroceryItem {
  food_id: string;
  name: string;
  category: string;
  total_grams: number;
  checked: boolean;
}

interface MealPlanDoc {
  id: string;
  title: string;
  start_date: string;
  end_date: string;
  grocery_list: GroceryItem[];
}

export default function GroceryListScreen() {
  const colors = useThemeStore((s) => s.colors);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const plansQuery = useQuery({
    queryKey: ["meal-plans"],
    queryFn: () => apiRequest<{ items: MealPlanDoc[] }>("/meal-plans"),
  });

  const plan = plansQuery.data?.items?.[0];

  const toggleItem = async (foodId: string, nextChecked: boolean) => {
    if (!plan) return;
    setError(null);
    try {
      await apiRequest(`/meal-plans/${plan.id}/grocery`, {
        method: "PATCH",
        data: { food_id: foodId, checked: nextChecked },
      });
      await queryClient.invalidateQueries({ queryKey: ["meal-plans"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update shopping item.");
    }
  };

  const items = plan?.grocery_list || [];
  const checkedCount = items.filter((i) => i.checked).length;

  return (
    <ScreenContainer refreshing={plansQuery.isRefetching} onRefresh={() => void plansQuery.refetch()}>
      {error ? <AlertBox tone="error" message={error} /> : null}
      {plan ? (
        <>
          <Card style={{ gap: 6, backgroundColor: colors.surfaceAlt }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <ShoppingBasket size={17} color={colors.emerald} />
                <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>{plan.title}</Text>
              </View>
              <BadgePill label={`${checkedCount}/${items.length} bought`} />
            </View>
            <Text style={{ fontSize: 12, color: colors.muted }}>
              Consolidated weights computed directly from verified recipe ingredients ({plan.start_date} –{" "}
              {plan.end_date}).
            </Text>
          </Card>

          <Card style={{ gap: 4 }}>
            {items.map((item) => (
              <Pressable
                key={item.food_id}
                onPress={() => void toggleItem(item.food_id, !item.checked)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingVertical: 10,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                }}
              >
                {item.checked ? (
                  <CheckSquare size={20} color={colors.emerald} />
                ) : (
                  <Square size={20} color={colors.muted} />
                )}
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: "600",
                      color: item.checked ? colors.muted : colors.text,
                      textDecorationLine: item.checked ? "line-through" : "none",
                    }}
                  >
                    {item.name}
                  </Text>
                  <Text style={{ fontSize: 11, color: colors.muted }}>{item.category}</Text>
                </View>
                <BadgePill label={`${item.total_grams} g`} tone="slate" />
              </Pressable>
            ))}
          </Card>
        </>
      ) : (
        <EmptyState
          title="No grocery list generated yet"
          subtitle="Open the 7-Day Meal Planner and generate a plan to create an ingredient shopping list."
        />
      )}
    </ScreenContainer>
  );
}
