"use client";

import React, { useState } from "react";
import { Download, Upload } from "lucide-react";
import { adminApiRequest, adminFetchBlob, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";

export default function AdminImportExportPage() {
  const [jsonInput, setJsonInput] = useState(
    JSON.stringify(
      {
        foods: [
          {
            name: "Ragi Finger Millet Porridge",
            category_name: "Grains & Staples",
            cuisine: "South Indian",
            diet_classification: "vegan",
            preparation_method: "boiled",
            default_serving_grams: 150,
            aliases: ["ragi malt", "finger millet"],
            macronutrients_per_100g: { calories: 112, protein: 2.5, total_carbohydrates: 22.8, dietary_fiber: 3.1, total_fats: 0.9 },
            minerals_per_100g: { calcium: 115, iron: 1.4 },
            source: "IFCT_INDIAN",
          },
        ],
        verify_on_import: true,
      },
      null,
      2
    )
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleExport = async (fmt: "json" | "csv") => {
    setErr(null);
    try {
      const blob = await adminFetchBlob(`/admin/import-export/foods?format=${fmt}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `nutrivision_foods.${fmt}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Could not export foods dataset.");
    }
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const parsed = JSON.parse(jsonInput);
      const res = await adminApiRequest<{ message: string }>("/admin/import-export/foods", {
        method: "POST",
        body: JSON.stringify(parsed),
      });
      setMsg(res.message);
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Invalid JSON or import validation failed.");
    }
  };

  return (
    <AdminShell title="Dataset Import & Export" subtitle="Bulk import permitted food composition datasets or export verified records">
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Export Food Catalog</CardTitle>
            <CardDescription>Download all MongoDB food records</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button className="w-full" onClick={() => void handleExport("json")}>
              <Download className="h-4 w-4" /> Export JSON
            </Button>
            <Button className="w-full" variant="outline" onClick={() => void handleExport("csv")}>
              <Download className="h-4 w-4" /> Export CSV
            </Button>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Import Permitted Food Dataset (JSON)</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleImport} className="space-y-3">
              <textarea
                className="w-full rounded-lg border border-slate-300 font-mono text-xs p-3"
                rows={12}
                value={jsonInput}
                onChange={(e) => setJsonInput(e.target.value)}
              />
              <Button type="submit"><Upload className="h-4 w-4" /> Validate & Import to MongoDB</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}
