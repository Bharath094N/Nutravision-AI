"use client";

import React, { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from "@/components/ui/primitives";

interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  display_order: number;
  is_active: boolean;
}

interface AllergenItem {
  id: string;
  code: string;
  name: string;
  description: string;
}

export default function AdminCategoriesPage() {
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [allergens, setAllergens] = useState<AllergenItem[]>([]);
  const [catName, setCatName] = useState("");
  const [catDesc, setCatDesc] = useState("");
  const [algCode, setAlgCode] = useState("");
  const [algName, setAlgName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = async () => {
    const res = await adminApiRequest<{ items: CategoryItem[]; allergens: AllergenItem[] }>("/admin/categories");
    setCategories(res.items || []);
    setAllergens(res.allergens || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await adminApiRequest("/admin/categories", {
        method: "POST",
        body: JSON.stringify({ name: catName, description: catDesc }),
      });
      setCatName("");
      setCatDesc("");
      setMsg("Category created.");
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Failed to create category.");
    }
  };

  const deleteCategory = async (id: string) => {
    await adminApiRequest(`/admin/categories/${id}`, { method: "DELETE" });
    setMsg("Category deleted.");
    await load();
  };

  const addAllergen = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await adminApiRequest("/admin/categories/allergens", {
        method: "POST",
        body: JSON.stringify({ code: algCode, name: algName }),
      });
      setAlgCode("");
      setAlgName("");
      setMsg("Allergen created.");
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Failed to create allergen.");
    }
  };

  return (
    <AdminShell title="Food Categories & Allergens" subtitle="Organize food taxonomy and allergy exclusion codes">
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Food Categories ({categories.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={addCategory} className="flex gap-2">
              <Input placeholder="Category name" value={catName} onChange={(e) => setCatName(e.target.value)} required />
              <Input placeholder="Description" value={catDesc} onChange={(e) => setCatDesc(e.target.value)} />
              <Button type="submit"><Plus className="h-4 w-4" /></Button>
            </form>
            <div className="divide-y divide-slate-100">
              {categories.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-semibold text-slate-900">{c.name}</span>
                    <span className="text-slate-400 ml-2">({c.slug})</span>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => void deleteCategory(c.id)}>
                    <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Allergens ({allergens.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={addAllergen} className="flex gap-2">
              <Input placeholder="code (e.g. mustard)" value={algCode} onChange={(e) => setAlgCode(e.target.value)} required />
              <Input placeholder="Display Name" value={algName} onChange={(e) => setAlgName(e.target.value)} required />
              <Button type="submit"><Plus className="h-4 w-4" /></Button>
            </form>
            <div className="flex flex-wrap gap-2">
              {allergens.map((a) => (
                <Badge key={a.id} tone="amber">{a.name} ({a.code})</Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}
