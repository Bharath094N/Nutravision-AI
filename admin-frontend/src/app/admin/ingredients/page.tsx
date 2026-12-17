"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { adminApiRequest } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Badge, Button, Card, CardContent, Input } from "@/components/ui/primitives";

interface IngredientFood {
  id: string;
  name: string;
  category_name: string;
  food_state: string;
  preparation_method: string;
  source: string;
  macronutrients_per_100g: Record<string, number | null>;
}

export default function AdminIngredientsPage() {
  const [items, setItems] = useState<IngredientFood[]>([]);
  const [q, setQ] = useState("");

  useEffect(() => {
    adminApiRequest<{ items: IngredientFood[] }>(`/admin/foods?q=${encodeURIComponent(q)}&page_size=80`)
      .then((res) => setItems(res.items || []))
      .catch(() => {});
  }, [q]);

  const rawOrIng = items.filter((f) => f.food_state === "raw" || f.food_state === "ingredient" || f.preparation_method === "raw");

  return (
    <AdminShell
      title="Ingredients & Base Composition Reference"
      subtitle="Base raw ingredients powering recipe calculation and mixed-dish decomposition"
      actions={
        <Link href="/admin/foods">
          <Button size="sm">Manage All Foods</Button>
        </Link>
      }
    >
      <Card className="mb-4">
        <CardContent className="p-4">
          <Input placeholder="Filter base ingredients..." value={q} onChange={(e) => setQ(e.target.value)} />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-3">Ingredient</th>
                <th className="p-3">Category</th>
                <th className="p-3">State</th>
                <th className="p-3">Source</th>
                <th className="p-3">Calories / 100g</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rawOrIng.map((f) => (
                <tr key={f.id}>
                  <td className="p-3 font-semibold text-slate-900">{f.name}</td>
                  <td className="p-3">{f.category_name}</td>
                  <td className="p-3"><Badge tone="slate">{f.food_state}</Badge></td>
                  <td className="p-3">{f.source}</td>
                  <td className="p-3">{f.macronutrients_per_100g?.calories ?? "—"} kcal</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </AdminShell>
  );
}
