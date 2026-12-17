"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Plus, Save } from "lucide-react";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface NutrientDef {
  id: string;
  code: string;
  name: string;
  group: string;
  unit: string;
  rda_adult_male: number | null;
  rda_adult_female: number | null;
  upper_limit: number | null;
  description: string;
}

interface MissingAuditRow {
  food_id: string;
  name: string;
  source: string;
  missing_count: number;
  missing_macros: string[];
  missing_vitamins_count: number;
  missing_minerals_count: number;
}

export default function AdminNutrientsPage() {
  const [nutrients, setNutrients] = useState<NutrientDef[]>([]);
  const [missingRows, setMissingRows] = useState<MissingAuditRow[]>([]);
  const [selectedFoodId, setSelectedFoodId] = useState<string | null>(null);
  const [foodValues, setFoodValues] = useState<Record<string, string>>({});
  const [selectedFoodName, setSelectedFoodName] = useState("");

  // Add nutrient form
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [group, setGroup] = useState("vitamin");
  const [unit, setUnit] = useState("mg");
  const [rdaM, setRdaM] = useState("");
  const [rdaF, setRdaF] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadData = async () => {
    const [nRes, mRes] = await Promise.all([
      adminApiRequest<{ items: NutrientDef[] }>("/admin/nutrients"),
      adminApiRequest<{ items: MissingAuditRow[] }>("/admin/nutrients/missing-review"),
    ]);
    setNutrients(nRes.items || []);
    setMissingRows(mRes.items || []);
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleAddNutrient = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await adminApiRequest("/admin/nutrients", {
        method: "POST",
        body: JSON.stringify({
          code,
          name,
          group,
          unit,
          rda_adult_male: rdaM ? Number(rdaM) : null,
          rda_adult_female: rdaF ? Number(rdaF) : null,
        }),
      });
      setCode("");
      setName("");
      setMsg("Nutrient reference definition created.");
      await loadData();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Failed to create nutrient.");
    }
  };

  const inspectFoodNutrients = async (foodId: string) => {
    const res = await adminApiRequest<{
      food: {
        name: string;
        macronutrients_per_100g: Record<string, number | null>;
        vitamins_per_100g: Record<string, number | null>;
        minerals_per_100g: Record<string, number | null>;
      };
    }>(`/admin/nutrients/food/${foodId}`);
    setSelectedFoodId(foodId);
    setSelectedFoodName(res.food.name);
    const merged = {
      ...res.food.macronutrients_per_100g,
      ...res.food.vitamins_per_100g,
      ...res.food.minerals_per_100g,
    };
    setFoodValues(
      Object.fromEntries(
        Object.entries(merged).map(([k, v]) => [k, v !== null && v !== undefined ? String(v) : ""])
      )
    );
  };

  const saveFoodNutrients = async () => {
    if (!selectedFoodId) return;
    const payload = {
      values: Object.fromEntries(
        Object.entries(foodValues).map(([k, v]) => [k, v.trim() !== "" ? Number(v) : null])
      ),
    };
    await adminApiRequest(`/admin/nutrients/food/${selectedFoodId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    setMsg(`Updated composition values for '${selectedFoodName}' (historical meal snapshots preserved).`);
    await loadData();
  };

  return (
    <AdminShell
      title="Nutrients & Food Composition Governance"
      subtitle="Distinguishes human dietary reference values (RDAs) from per-100g food composition values"
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Human Dietary Reference Definitions ({nutrients.length})</CardTitle>
              <CardDescription>Reference units, adult male/female RDAs, and tolerable upper limits</CardDescription>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                  <tr>
                    <th className="p-2.5">Nutrient</th>
                    <th className="p-2.5">Group</th>
                    <th className="p-2.5">Unit</th>
                    <th className="p-2.5">RDA (M / F)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {nutrients.map((n) => (
                    <tr key={n.id}>
                      <td className="p-2.5 font-medium">{n.name} <span className="text-slate-400 font-mono">({n.code})</span></td>
                      <td className="p-2.5"><Badge tone="slate">{n.group}</Badge></td>
                      <td className="p-2.5">{n.unit}</td>
                      <td className="p-2.5">{n.rda_adult_male ?? "—"} / {n.rda_adult_female ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Add Custom Nutrient Reference</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleAddNutrient} className="grid gap-3 sm:grid-cols-6 items-end">
                <Input placeholder="code" value={code} onChange={(e) => setCode(e.target.value)} required />
                <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
                <Select value={group} onChange={(e) => setGroup(e.target.value)}>
                  <option value="macronutrient">Macronutrient</option>
                  <option value="vitamin">Vitamin</option>
                  <option value="mineral">Mineral</option>
                </Select>
                <Input placeholder="Unit" value={unit} onChange={(e) => setUnit(e.target.value)} required />
                <Input placeholder="RDA Male" type="number" step="0.1" value={rdaM} onChange={(e) => setRdaM(e.target.value)} />
                <Button type="submit"><Plus className="h-4 w-4" /> Add</Button>
              </form>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                Missing Nutrient Audit ({missingRows.length})
              </CardTitle>
              <CardDescription>Click a food to inspect or populate missing composition values</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 max-h-72 overflow-y-auto">
              {missingRows.map((row) => (
                <button
                  key={row.food_id}
                  type="button"
                  onClick={() => void inspectFoodNutrients(row.food_id)}
                  className="w-full text-left rounded-lg border border-slate-200 p-2.5 text-xs hover:border-indigo-300"
                >
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>{row.name}</span>
                    <Badge tone="amber">{row.missing_count} missing</Badge>
                  </div>
                  <p className="text-slate-500 mt-0.5">{row.source}</p>
                </button>
              ))}
            </CardContent>
          </Card>

          {selectedFoodId && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Edit: {selectedFoodName}</CardTitle>
                <Button size="sm" onClick={saveFoodNutrients}><Save className="h-3.5 w-3.5" /> Save</Button>
              </CardHeader>
              <CardContent className="max-h-72 overflow-y-auto space-y-2">
                {Object.keys(foodValues).map((k) => (
                  <div key={k} className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-slate-600">{k}</span>
                    <Input
                      type="number"
                      step="0.001"
                      className="w-28 h-8"
                      value={foodValues[k]}
                      onChange={(e) => setFoodValues({ ...foodValues, [k]: e.target.value })}
                    />
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
