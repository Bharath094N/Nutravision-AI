"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Activity } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { formatDateISO, formatNutrientValue } from "@/lib/utils";
import { UserShell } from "@/components/UserShell";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from "@/components/ui/primitives";

const MACRO_LIST = [
  { code: "calories", label: "Calories", unit: "kcal" },
  { code: "protein", label: "Protein", unit: "g" },
  { code: "total_carbohydrates", label: "Total Carbohydrates", unit: "g" },
  { code: "dietary_fiber", label: "Dietary Fiber", unit: "g" },
  { code: "total_fats", label: "Total Fats", unit: "g" },
  { code: "healthy_fats", label: "Healthy Fats (MUFA + PUFA)", unit: "g" },
  { code: "saturated_fats", label: "Saturated Fats", unit: "g" },
  { code: "monounsaturated_fats", label: "Monounsaturated Fats", unit: "g" },
  { code: "polyunsaturated_fats", label: "Polyunsaturated Fats", unit: "g" },
  { code: "trans_fats", label: "Trans Fats", unit: "g" },
  { code: "total_sugar", label: "Total Sugar", unit: "g" },
  { code: "added_sugar", label: "Added Sugar", unit: "g" },
  { code: "cholesterol", label: "Cholesterol", unit: "mg" },
];

export default function NutritionPage() {
  const [dateStr, setDateStr] = useState(formatDateISO());
  const [macros, setMacros] = useState<Record<string, number | null>>({});
  const [partial, setPartial] = useState<string[]>([]);

  useEffect(() => {
    apiRequest<{ total_nutrition: { macronutrients: Record<string, number | null>; partial_nutrients?: string[] } }>(
      `/nutrition/daily?date_str=${dateStr}`
    )
      .then((res) => {
        setMacros(res.total_nutrition?.macronutrients || {});
        setPartial(res.total_nutrition?.partial_nutrients || []);
      })
      .catch(() => {});
  }, [dateStr]);

  return (
    <UserShell
      title="Macronutrients & Lipid Profile"
      subtitle="Full breakdown of calories, fiber, sugars, cholesterol, and fatty acid subtypes"
      actions={
        <>
          <Input type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} className="w-auto" />
          <Link href="/micronutrients">
            <Button size="sm" variant="secondary">View 24 Vitamins & Minerals</Button>
          </Link>
        </>
      }
    >
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-600" />
            13 Macronutrients & Healthy Fats ({dateStr})
          </CardTitle>
          <CardDescription>
            Values missing from composition records are clearly marked Unavailable rather than coerced to zero
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="divide-y divide-slate-100">
            {MACRO_LIST.map((item) => {
              const val = macros[item.code];
              const isPartial = partial.includes(item.code);
              return (
                <div key={item.code} className="py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-slate-800">{item.label}</span>
                    {isPartial && <Badge tone="amber">Partial data</Badge>}
                  </div>
                  <span className={val === null || val === undefined ? "text-xs font-medium text-amber-700" : "text-sm font-bold text-slate-900"}>
                    {formatNutrientValue(val, item.unit)}
                  </span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </UserShell>
  );
}
