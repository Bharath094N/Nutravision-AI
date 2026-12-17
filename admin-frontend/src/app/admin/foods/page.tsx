"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Edit3, Plus, Search, Trash2, Upload } from "lucide-react";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Select,
} from "@/components/ui/primitives";

const MACRO_FIELDS = [
  "calories",
  "protein",
  "total_carbohydrates",
  "dietary_fiber",
  "total_fats",
  "saturated_fats",
  "monounsaturated_fats",
  "polyunsaturated_fats",
  "trans_fats",
  "total_sugar",
  "added_sugar",
  "cholesterol",
];
const VITAMIN_FIELDS = [
  "vitamin_a",
  "vitamin_b1",
  "vitamin_b2",
  "vitamin_b3",
  "vitamin_b5",
  "vitamin_b6",
  "vitamin_b7",
  "vitamin_b9",
  "vitamin_b12",
  "vitamin_c",
  "vitamin_d",
  "vitamin_e",
  "vitamin_k",
];
const MINERAL_FIELDS = [
  "calcium",
  "iron",
  "magnesium",
  "zinc",
  "potassium",
  "sodium",
  "phosphorus",
  "selenium",
  "iodine",
  "copper",
  "manganese",
];

interface AdminFood {
  id: string;
  name: string;
  description: string;
  aliases: string[];
  category_name: string;
  cuisine: string;
  diet_classification: string;
  preparation_method: string;
  food_state: string;
  default_serving_grams: number;
  serving_sizes: Array<{ label: string; grams: number; is_default: boolean }>;
  macronutrients_per_100g: Record<string, number | null>;
  vitamins_per_100g: Record<string, number | null>;
  minerals_per_100g: Record<string, number | null>;
  source: string;
  external_source_id: string | null;
  verification_status: string;
  is_published: boolean;
  data_version: string;
}

export default function AdminFoodsPage() {
  const [foods, setFoods] = useState<AdminFood[]>([]);
  const [q, setQ] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  // Form fields
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [aliasesStr, setAliasesStr] = useState("");
  const [categoryName, setCategoryName] = useState("Grains & Staples");
  const [cuisine, setCuisine] = useState("Indian");
  const [diet, setDiet] = useState("vegetarian");
  const [prepMethod, setPrepMethod] = useState("mixed_dish");
  const [defaultGrams, setDefaultGrams] = useState(100);
  const [source, setSource] = useState("ADMIN_CURATED");
  const [extId, setExtId] = useState("");
  const [dataVersion, setDataVersion] = useState("1.0");
  const [verStatus, setVerStatus] = useState("verified");
  const [isPublished, setIsPublished] = useState(true);
  const [macros, setMacros] = useState<Record<string, string>>({});
  const [vits, setVits] = useState<Record<string, string>>({});
  const [mins, setMins] = useState<Record<string, string>>({});

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadFoods = useCallback(async () => {
    const params = new URLSearchParams({ q, category: categoryFilter, page_size: "60" });
    const res = await adminApiRequest<{ items: AdminFood[] }>(`/admin/foods?${params.toString()}`);
    setFoods(res.items || []);
  }, [q, categoryFilter]);

  useEffect(() => {
    void loadFoods();
    adminApiRequest<{ items: Array<{ id: string; name: string }> }>("/admin/categories")
      .then((res) => setCategories(res.items || []))
      .catch(() => {});
  }, [loadFoods]);

  const openNewForm = () => {
    setEditingId(null);
    setName("");
    setDescription("");
    setAliasesStr("");
    setCategoryName(categories[0]?.name || "Grains & Staples");
    setCuisine("Indian");
    setDiet("vegetarian");
    setPrepMethod("mixed_dish");
    setDefaultGrams(100);
    setSource("ADMIN_CURATED");
    setExtId("");
    setDataVersion("1.0");
    setVerStatus("verified");
    setIsPublished(true);
    setMacros({});
    setVits({});
    setMins({});
    setFormOpen(true);
  };

  const openEditForm = (f: AdminFood) => {
    setEditingId(f.id);
    setName(f.name);
    setDescription(f.description || "");
    setAliasesStr((f.aliases || []).join(", "));
    setCategoryName(f.category_name);
    setCuisine(f.cuisine);
    setDiet(f.diet_classification);
    setPrepMethod(f.preparation_method);
    setDefaultGrams(f.default_serving_grams || 100);
    setSource(f.source);
    setExtId(f.external_source_id || "");
    setDataVersion(f.data_version || "1.0");
    setVerStatus(f.verification_status);
    setIsPublished(f.is_published);
    const toStrMap = (m: Record<string, number | null>) =>
      Object.fromEntries(Object.entries(m || {}).map(([k, v]) => [k, v !== null && v !== undefined ? String(v) : ""]));
    setMacros(toStrMap(f.macronutrients_per_100g));
    setVits(toStrMap(f.vitamins_per_100g));
    setMins(toStrMap(f.minerals_per_100g));
    setFormOpen(true);
  };

  const toNullableMap = (src: Record<string, string>, keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, src[k] !== undefined && src[k].trim() !== "" ? Number(src[k]) : null]));

  const handleSaveFood = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const payload = {
      name,
      description,
      aliases: aliasesStr.split(",").map((s) => s.trim()).filter(Boolean),
      category_name: categoryName,
      cuisine,
      diet_classification: diet,
      preparation_method: prepMethod,
      food_state: prepMethod === "raw" ? "raw" : "mixed_dish",
      default_serving_grams: Number(defaultGrams) || 100,
      serving_sizes: [{ label: `${defaultGrams} g`, grams: Number(defaultGrams) || 100, is_default: true }],
      macronutrients_per_100g: toNullableMap(macros, MACRO_FIELDS),
      vitamins_per_100g: toNullableMap(vits, VITAMIN_FIELDS),
      minerals_per_100g: toNullableMap(mins, MINERAL_FIELDS),
      source,
      external_source_id: extId || null,
      verification_status: verStatus,
      is_published: isPublished,
      data_version: dataVersion,
    };

    try {
      if (editingId) {
        await adminApiRequest(`/admin/foods/${editingId}`, { method: "PUT", body: JSON.stringify(payload) });
        setMsg(`Updated '${name}'.`);
      } else {
        await adminApiRequest("/admin/foods", { method: "POST", body: JSON.stringify(payload) });
        setMsg(`Created '${name}' in MongoDB.`);
      }
      setFormOpen(false);
      await loadFoods();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Failed to save food record.");
    }
  };

  const handleVerify = async (id: string) => {
    await adminApiRequest(`/admin/foods/${id}/verify`, { method: "POST" });
    setMsg("Food record verified and published.");
    await loadFoods();
  };

  const handleTogglePublish = async (f: AdminFood) => {
    await adminApiRequest(`/admin/foods/${f.id}/publish?is_published=${!f.is_published}`, { method: "POST" });
    await loadFoods();
  };

  const handleDelete = async (id: string) => {
    await adminApiRequest(`/admin/foods/${id}`, { method: "DELETE" });
    setConfirmDeleteId(null);
    setMsg("Food record deleted.");
    await loadFoods();
  };

  const handleUploadImage = async (id: string, file: File | null) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    await adminApiRequest(`/admin/foods/${id}/image`, { method: "POST", body: fd });
    setMsg("Food image uploaded.");
  };

  return (
    <AdminShell
      title="Food Database Management"
      subtitle="Manage verified Indian & international food composition records (per 100g). Historical meals remain snapshot-immutable."
      actions={
        <Button onClick={openNewForm}>
          <Plus className="h-4 w-4" />
          Add Food Record
        </Button>
      }
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      {formOpen && (
        <Card className="mb-6 border-indigo-200">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>{editingId ? "Edit Food Record" : "Create New Food Record"}</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => setFormOpen(false)}>Close</Button>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveFood} className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Food Name *</label>
                  <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ragi Mudde" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
                  <Select value={categoryName} onChange={(e) => setCategoryName(e.target.value)}>
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                    <option value="General">General</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Cuisine</label>
                  <Input value={cuisine} onChange={(e) => setCuisine(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Diet Classification</label>
                  <Select value={diet} onChange={(e) => setDiet(e.target.value)}>
                    <option value="vegetarian">Vegetarian</option>
                    <option value="vegan">Vegan</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="non_vegetarian">Non-Vegetarian</option>
                  </Select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Prep Method</label>
                  <Select value={prepMethod} onChange={(e) => setPrepMethod(e.target.value)}>
                    {["raw", "boiled", "steamed", "grilled", "roasted", "fried", "sauteed", "curried", "baked", "mixed_dish"].map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Serving (g)</label>
                  <Input type="number" value={defaultGrams} onChange={(e) => setDefaultGrams(Number(e.target.value))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Source</label>
                  <Input value={source} onChange={(e) => setSource(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">External ID</label>
                  <Input value={extId} onChange={(e) => setExtId(e.target.value)} placeholder="IFCT/USDA ID" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Verification</label>
                  <Select value={verStatus} onChange={(e) => setVerStatus(e.target.value)}>
                    <option value="verified">Verified</option>
                    <option value="pending_review">Pending Review</option>
                    <option value="draft">Draft</option>
                  </Select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Aliases (comma separated)</label>
                  <Input value={aliasesStr} onChange={(e) => setAliasesStr(e.target.value)} placeholder="finger millet ball, ragi" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Description</label>
                  <Input value={description} onChange={(e) => setDescription(e.target.value)} />
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-700 uppercase mb-2">Macronutrients per 100g (leave blank if unavailable)</h4>
                <div className="grid gap-2 sm:grid-cols-4 lg:grid-cols-6">
                  {MACRO_FIELDS.map((k) => (
                    <div key={k}>
                      <label className="block text-[11px] text-slate-500 mb-0.5">{k}</label>
                      <Input
                        type="number"
                        step="0.01"
                        value={macros[k] ?? ""}
                        onChange={(e) => setMacros({ ...macros, [k]: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-700 uppercase mb-2">Vitamins per 100g</h4>
                <div className="grid gap-2 sm:grid-cols-5 lg:grid-cols-7">
                  {VITAMIN_FIELDS.map((k) => (
                    <div key={k}>
                      <label className="block text-[11px] text-slate-500 mb-0.5">{k}</label>
                      <Input
                        type="number"
                        step="0.001"
                        value={vits[k] ?? ""}
                        onChange={(e) => setVits({ ...vits, [k]: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-bold text-slate-700 uppercase mb-2">Minerals per 100g</h4>
                <div className="grid gap-2 sm:grid-cols-4 lg:grid-cols-6">
                  {MINERAL_FIELDS.map((k) => (
                    <div key={k}>
                      <label className="block text-[11px] text-slate-500 mb-0.5">{k}</label>
                      <Input
                        type="number"
                        step="0.001"
                        value={mins[k] ?? ""}
                        onChange={(e) => setMins({ ...mins, [k]: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input type="checkbox" checked={isPublished} onChange={(e) => setIsPublished(e.target.checked)} />
                  Published to User Portal
                </label>
                <Button type="submit">{editingId ? "Save Changes" : "Create Food Record"}</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card className="mb-4">
        <CardContent className="p-4 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
            <Input className="pl-9" placeholder="Search food name, alias, or external ID..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select className="w-56" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.name}>{c.name}</option>
            ))}
          </Select>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-3">Food Name</th>
                <th className="p-3">Category & Cuisine</th>
                <th className="p-3">Diet</th>
                <th className="p-3">Kcal / 100g</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {foods.map((f) => (
                <tr key={f.id} className="hover:bg-slate-50">
                  <td className="p-3">
                    <p className="font-semibold text-slate-900">{f.name}</p>
                    <p className="text-[11px] text-slate-500">{f.source} · v{f.data_version}</p>
                  </td>
                  <td className="p-3">{f.category_name} · {f.cuisine}</td>
                  <td className="p-3"><Badge tone="slate">{f.diet_classification}</Badge></td>
                  <td className="p-3 font-semibold">{f.macronutrients_per_100g?.calories ?? "—"}</td>
                  <td className="p-3 space-x-1">
                    <Badge tone={f.verification_status === "verified" ? "emerald" : "amber"}>{f.verification_status}</Badge>
                    <Badge tone={f.is_published ? "indigo" : "slate"}>{f.is_published ? "Published" : "Hidden"}</Badge>
                  </td>
                  <td className="p-3 text-right space-x-1">
                    <Button size="sm" variant="ghost" onClick={() => openEditForm(f)} title="Edit">
                      <Edit3 className="h-3.5 w-3.5" />
                    </Button>
                    {f.verification_status !== "verified" && (
                      <Button size="sm" variant="ghost" onClick={() => void handleVerify(f.id)} title="Verify">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => void handleTogglePublish(f)}>
                      {f.is_published ? "Unpublish" : "Publish"}
                    </Button>
                    <label className="inline-flex items-center px-2 h-8 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-100" title="Upload image">
                      <Upload className="h-3.5 w-3.5" />
                      <input type="file" accept="image/*" className="sr-only" onChange={(e) => void handleUploadImage(f.id, e.target.files?.[0] || null)} />
                    </label>
                    {confirmDeleteId === f.id ? (
                      <Button size="sm" variant="danger" onClick={() => void handleDelete(f.id)}>Confirm</Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteId(f.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </AdminShell>
  );
}
