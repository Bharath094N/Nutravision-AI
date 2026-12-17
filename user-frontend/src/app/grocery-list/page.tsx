"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckSquare, ShoppingCart, Square } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { UserShell } from "@/components/UserShell";
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";

interface GroceryItem {
  food_id: string;
  name: string;
  category: string;
  total_grams: number;
  checked: boolean;
}

interface MealPlanWithGrocery {
  id: string;
  title: string;
  grocery_list: GroceryItem[];
}

export default function GroceryListPage() {
  const [plan, setPlan] = useState<MealPlanWithGrocery | null>(null);

  useEffect(() => {
    apiRequest<{ items: MealPlanWithGrocery[] }>("/meal-plans")
      .then((res) => {
        if (res.items?.length) setPlan(res.items[0]);
      })
      .catch(() => {});
  }, []);

  const toggleItem = async (item: GroceryItem) => {
    if (!plan) return;
    const nextChecked = !item.checked;
    setPlan({
      ...plan,
      grocery_list: plan.grocery_list.map((g) =>
        g.food_id === item.food_id ? { ...g, checked: nextChecked } : g
      ),
    });
    await apiRequest(`/meal-plans/${plan.id}/grocery`, {
      method: "PATCH",
      body: JSON.stringify({ food_id: item.food_id, checked: nextChecked }),
    }).catch(() => {});
  };

  return (
    <UserShell
      title="Smart Grocery List"
      subtitle="Aggregated ingredient weights synced directly from your 7-day meal plan"
      actions={
        <Link href="/meal-planner">
          <Button size="sm" variant="secondary">Manage Meal Plan</Button>
        </Link>
      }
    >
      {!plan ? (
        <Card>
          <CardContent className="py-12 text-center space-y-3">
            <ShoppingCart className="h-10 w-10 text-emerald-600 mx-auto" />
            <p className="text-sm text-slate-600">Generate a 7-day meal plan first to create your shopping list.</p>
            <Link href="/meal-planner">
              <Button>Go to 7-Day Meal Planner</Button>
            </Link>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{plan.title} — Shopping Checklist</CardTitle>
            <CardDescription>{plan.grocery_list.length} distinct verified ingredients</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-slate-100">
            {plan.grocery_list.map((item) => (
              <button
                key={item.food_id}
                type="button"
                onClick={() => void toggleItem(item)}
                className="w-full py-3 flex items-center justify-between text-left hover:bg-emerald-50/40 px-2 rounded-lg transition"
              >
                <div className="flex items-center gap-3">
                  {item.checked ? (
                    <CheckSquare className="h-5 w-5 text-emerald-600" />
                  ) : (
                    <Square className="h-5 w-5 text-slate-400" />
                  )}
                  <div>
                    <p className={`text-sm font-medium ${item.checked ? "line-through text-slate-400" : "text-slate-900"}`}>
                      {item.name}
                    </p>
                    <p className="text-xs text-slate-500">{item.category}</p>
                  </div>
                </div>
                <span className="text-sm font-semibold text-emerald-700">{item.total_grams} g</span>
              </button>
            ))}
          </CardContent>
        </Card>
      )}
    </UserShell>
  );
}
