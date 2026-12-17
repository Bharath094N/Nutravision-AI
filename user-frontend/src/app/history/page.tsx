"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Calendar, Clock } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { formatNutrientValue } from "@/lib/utils";
import { UserShell } from "@/components/UserShell";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";

interface MealHistoryDoc {
  id: string;
  meal_type: string;
  meal_name: string;
  date_str: string;
  scan_id: string | null;
  items: Array<{ food_name: string; quantity_grams: number; source: string }>;
  total_nutrition: { macronutrients: Record<string, number | null> };
}

export default function HistoryPage() {
  const [meals, setMeals] = useState<MealHistoryDoc[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ items: MealHistoryDoc[] }>("/meals?limit=100")
      .then((res) => setMeals(res.items || []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <UserShell
      title="Meal & Scan History"
      subtitle="Chronological log of confirmed meals with preserved historical nutrition snapshots"
    >
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-emerald-600" />
            All Confirmed Meals ({meals.length})
          </CardTitle>
          <CardDescription>
            Historical snapshots never drift when food composition tables are updated
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="h-32 rounded-xl bg-slate-100 animate-pulse" />
          ) : meals.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No confirmed meal history yet.</p>
          ) : (
            <div className="space-y-3">
              {meals.map((m) => {
                const mac = m.total_nutrition?.macronutrients || {};
                return (
                  <div key={m.id} className="rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                          <Calendar className="h-3.5 w-3.5" /> {m.date_str}
                        </span>
                        <Badge tone="emerald" className="capitalize">{m.meal_type}</Badge>
                        {m.scan_id && <Badge tone="sky">AI Scanned</Badge>}
                      </div>
                      <h4 className="font-semibold text-slate-900 mt-1">{m.meal_name}</h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {m.items.map((it) => `${it.food_name} (${it.quantity_grams}g · ${it.source})`).join(", ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 text-xs font-semibold text-slate-800 shrink-0">
                      <span>{formatNutrientValue(mac.calories, "kcal")}</span>
                      <span>{formatNutrientValue(mac.protein, "g")} P</span>
                      {m.scan_id && (
                        <Link href={`/analysis/${m.scan_id}`} className="text-emerald-700 hover:underline">
                          View Scan
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </UserShell>
  );
}
