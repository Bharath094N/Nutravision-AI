"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Flag,
  HelpCircle,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { apiRequest, ApiError, getPrivateCropUrl, getPrivateImageUrl } from "@/lib/api";
import { formatDateISO, formatNutrientValue } from "@/lib/utils";
import { UserShell } from "@/components/UserShell";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
} from "@/components/ui/primitives";

interface AltMatch {
  food_id: string | null;
  name: string;
  category_name?: string;
  source?: string;
  calories_per_100g?: number | null;
}

interface DetectedItem {
  detected_name: string;
  confidence: number;
  estimated_grams: number;
  weight_range_g?: number[];
  serving_unit_estimate?: string;
  preparation_method: string;
  cooking_style?: string;
  visible_ingredients?: string[];
  hidden_ingredient_risks?: string[];
  sauces_toppings_garnishes?: string[];
  ingredient_candidates: string[];
  reasoning?: string;
  uncertainties: string[];
  clarification_question?: string | null;
  bbox_normalized?: number[] | null;
  match_status: string;
  food_id: string | null;
  matched_food_name: string | null;
  source: string | null;
  alternative_matches?: AltMatch[];
  nutrition_preview: {
    macronutrients: Record<string, number | null>;
    vitamins: Record<string, number | null>;
    minerals: Record<string, number | null>;
    unavailable_nutrients: string[];
  } | null;
}

interface ScanDetail {
  id: string;
  image_id: string | null;
  image_ids?: string[];
  scan_mode?: string;
  cuisine_guess?: string | null;
  plate_type?: string | null;
  quality_report?: {
    quality_score?: number;
    is_blurry?: boolean;
    is_too_dark?: boolean;
    warnings?: string[];
  };
  clarification_questions?: string[];
  ocr_label_data?: Record<string, unknown> | null;
  comparison_summary?: string | null;
  cache_hit?: boolean;
  status: string;
  meal_type_hint: string;
  meal_name_guess: string | null;
  overall_confidence: number;
  warnings: string[];
  detected_items: DetectedItem[];
}

interface FoodOption {
  id: string;
  name: string;
  category_name: string;
  source: string;
  macronutrients_per_100g: Record<string, number | null>;
}

const COOKING_STYLES = [
  "mixed_dish",
  "steamed",
  "boiled",
  "grilled",
  "baked",
  "roasted",
  "curried",
  "stir_fried",
  "pan_fried",
  "deep_fried",
  "raw",
];

export default function ScanAnalysisPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const scanId = params.id;

  const [scan, setScan] = useState<ScanDetail | null>(null);
  const [totalPreview, setTotalPreview] = useState<{
    macronutrients: Record<string, number | null>;
    vitamins: Record<string, number | null>;
    minerals: Record<string, number | null>;
    unavailable_nutrients: string[];
  } | null>(null);
  const [items, setItems] = useState<DetectedItem[]>([]);
  const [mealName, setMealName] = useState("");
  const [mealType, setMealType] = useState("lunch");
  const [dateStr, setDateStr] = useState(formatDateISO());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [foodQuery, setFoodQuery] = useState("");
  const [foodResults, setFoodResults] = useState<FoodOption[]>([]);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportMessage, setReportMessage] = useState<string | null>(null);

  const encodedScanId = encodeURIComponent(scanId);
  const mealDirtyRef = React.useRef(false);

  const loadScan = useCallback(async () => {
    try {
      const res = await apiRequest<{ scan: ScanDetail; total_nutrition_preview: typeof totalPreview }>(`/scans/${encodedScanId}`);
      setScan(res.scan);
      setTotalPreview(res.total_nutrition_preview);
      setItems(res.scan.detected_items || []);
      if (!mealDirtyRef.current) {
        setMealName(res.scan.meal_name_guess || "Scanned Meal");
        setMealType(res.scan.meal_type_hint || "lunch");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not load scan analysis.");
    } finally {
      setLoading(false);
    }
  }, [encodedScanId]);

  useEffect(() => {
    void loadScan();
  }, [loadScan]);

  useEffect(() => {
    if (!scan || !["pending", "analyzing"].includes(scan.status)) return;
    let active = true;
    const timer = setInterval(() => {
      if (active) void loadScan();
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [scan, loadScan]);

  const searchFoods = async (q: string) => {
    setFoodQuery(q);
    try {
      const res = await apiRequest<{ items: FoodOption[] }>(`/foods?q=${encodeURIComponent(q)}&page_size=12`);
      setFoodResults(res.items || []);
    } catch {
      // ignore
    }
  };

  const persistItemEdits = async (nextItems: DetectedItem[]) => {
    setItems(nextItems);
    try {
      const payload = {
        meal_name_guess: mealName,
        items: nextItems.map((it) => ({
          food_id: it.food_id,
          detected_name: it.detected_name,
          estimated_grams: Math.max(1, Number(it.estimated_grams) || 100),
          preparation_method: it.preparation_method || "mixed_dish",
          cooking_style: it.cooking_style || it.preparation_method || "mixed_dish",
          confidence: it.confidence ?? 1.0,
          bbox_normalized: it.bbox_normalized ?? null,
        })),
      };
      const res = await apiRequest<{ scan: ScanDetail; total_nutrition_preview: typeof totalPreview }>(
        `/scans/${encodedScanId}/correct`,
        { method: "POST", body: JSON.stringify(payload) }
      );
      setScan(res.scan);
      setItems(res.scan.detected_items);
      setTotalPreview(res.total_nutrition_preview);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to recalculate nutrition.");
    }
  };

  const handleAssignFood = async (idx: number, food: { id: string | null; name: string; source?: string | null }) => {
    if (!food.id) return;
    const next = [...items];
    next[idx] = {
      ...next[idx],
      food_id: food.id,
      matched_food_name: food.name,
      detected_name: food.name,
      source: food.source || next[idx].source,
    };
    setEditingIndex(null);
    await persistItemEdits(next);
  };

  const handleAddBlankItem = async () => {
    try {
      const res = await apiRequest<{ items: FoodOption[] }>("/foods?page_size=1");
      const first = res.items?.[0];
      if (!first) return;
      const next: DetectedItem[] = [
        ...items,
        {
          detected_name: first.name,
          confidence: 1,
          estimated_grams: 100,
          preparation_method: "mixed_dish",
          cooking_style: "mixed_dish",
          ingredient_candidates: [],
          uncertainties: [],
          match_status: "matched",
          food_id: first.id,
          matched_food_name: first.name,
          source: first.source,
          nutrition_preview: null,
        },
      ];
      await persistItemEdits(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not add a food item.");
    }
  };

  const handleRemoveItem = async (idx: number) => {
    if (items.length <= 1) return;
    const next = items.filter((_, i) => i !== idx);
    await persistItemEdits(next);
  };

  const handleConfirmMeal = async () => {
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/scans/${encodedScanId}/confirm`, {
        method: "POST",
        body: JSON.stringify({
          meal_type: mealType,
          meal_name: mealName,
          date_str: dateStr,
          items: items.map((it) => ({
            food_id: it.food_id,
            detected_name: it.detected_name,
            estimated_grams: Math.max(1, Number(it.estimated_grams) || 100),
            preparation_method: it.preparation_method || "mixed_dish",
            cooking_style: it.cooking_style || it.preparation_method || "mixed_dish",
            confidence: it.confidence ?? 1.0,
          })),
        }),
      });
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not confirm meal.");
    } finally {
      setSaving(false);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ message: string }>(`/scans/${encodedScanId}/report`, {
        method: "POST",
        body: JSON.stringify({ reason: reportReason }),
      });
      setReportMessage(res.message);
      setReportOpen(false);
      setReportReason("");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not submit report.");
    }
  };

  const macros = totalPreview?.macronutrients || {};

  return (
    <UserShell
      title="Verify Scan & Confirm Meal"
      subtitle="Review cropped detections, adjust grams or cooking method, and confirm deterministic Python Nutrition Engine values"
      actions={
        <Button variant="outline" size="sm" onClick={() => setReportOpen(!reportOpen)}>
          <Flag className="h-4 w-4" />
          Report Incorrect Scan
        </Button>
      }
    >
      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}
      {reportMessage && (
        <Alert tone="success" className="mb-4">
          {reportMessage}
        </Alert>
      )}

      {reportOpen && (
        <Card className="mb-6 border-amber-200">
          <CardHeader>
            <CardTitle>Report Incorrect Food Detection</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleReportSubmit} className="flex flex-col sm:flex-row gap-3">
              <Input
                placeholder="Describe what food or weight was misidentified..."
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                required
              />
              <Button type="submit">Submit to Review Queue</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {loading || !scan ? (
        <div className="h-64 rounded-2xl bg-white dark:bg-slate-900 animate-pulse" />
      ) : ["pending", "analyzing"].includes(scan.status) ? (
        <Card>
          <CardContent className="py-12 text-center space-y-3">
            <Loader2 className="h-8 w-8 animate-spin text-emerald-600 mx-auto" />
            <p className="text-base font-semibold">Running Multimodal AI Scan ({scan.scan_mode?.replace(/_/g, " ")})...</p>
            <p className="text-xs text-slate-500">Identifying dishes, estimating weight ranges, and matching nutrition records.</p>
          </CardContent>
        </Card>
      ) : scan.status === "failed" && items.length === 0 ? (
        <Card className="border-amber-200 dark:border-amber-900/60">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-5 w-5" />
              Scan Recognition Incomplete
            </CardTitle>
            <CardDescription>
              Automatic AI recognition failed. Add food items manually below or return to the scanner with a clearer photo.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {scan.warnings?.length > 0 && (
              <Alert tone="warning" title="Scan Warnings">
                <ul className="list-disc pl-4 space-y-1 text-xs mt-1">
                  {scan.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={handleAddBlankItem}>
                <Plus className="h-4 w-4" /> Add Dish Manually
              </Button>
              <Button variant="outline" onClick={() => router.push("/scanner")}>
                Retake / Upload New Photo
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-5">
            {scan.warnings?.length > 0 && (
              <Alert tone="warning" title="AI Uncertainty, Quality & Portion Estimates">
                <ul className="list-disc pl-4 space-y-1 text-xs mt-1">
                  {scan.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}

            {scan.clarification_questions && scan.clarification_questions.length > 0 && (
              <Alert tone="info" title="AI Clarification Prompt">
                <ul className="list-disc pl-4 space-y-1 text-xs mt-1">
                  {scan.clarification_questions.map((q, idx) => (
                    <li key={idx}>{q}</li>
                  ))}
                </ul>
              </Alert>
            )}

            {scan.comparison_summary && (
              <Card className="border-emerald-200 dark:border-emerald-800">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-emerald-600" />
                    Meal Comparison Summary
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-slate-700 dark:text-slate-300">
                  {scan.comparison_summary}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Meal Details</CardTitle>
                  <CardDescription>
                    Confidence: {Math.round((scan.overall_confidence || 0) * 100)}%
                    {scan.scan_mode ? ` · Mode: ${scan.scan_mode.replace(/_/g, " ")}` : ""}
                    {scan.quality_report?.quality_score ? ` · Photo Quality: ${scan.quality_report.quality_score}/100` : ""}
                  </CardDescription>
                </div>
                <Badge tone={scan.status === "confirmed" ? "emerald" : "amber"}>{scan.status}</Badge>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Meal Name</label>
                  <Input value={mealName} onChange={(e) => setMealName(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Meal Slot</label>
                  <Select value={mealType} onChange={(e) => setMealType(e.target.value)}>
                    <option value="breakfast">Breakfast</option>
                    <option value="lunch">Lunch</option>
                    <option value="dinner">Dinner</option>
                    <option value="snacks">Snacks</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Date</label>
                  <Input type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Detected Food Items ({items.length})</CardTitle>
                  <CardDescription>Weight estimates from 2D images are approximate ranges; adjust before confirming.</CardDescription>
                </div>
                {scan.status !== "confirmed" && (
                  <Button size="sm" variant="secondary" onClick={handleAddBlankItem}>
                    <Plus className="h-4 w-4" />
                    Add Missing Item
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                {items.map((item, idx) => (
                  <div key={idx} className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        {scan.image_id && item.bbox_normalized && item.bbox_normalized.length === 4 && (
                          <img
                            src={getPrivateCropUrl(scan.image_id, item.bbox_normalized)}
                            alt={`Crop of ${item.detected_name}`}
                            className="h-16 w-16 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                          />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-semibold text-slate-900 dark:text-white">
                              {item.matched_food_name || item.detected_name}
                            </h4>
                            <Badge tone={item.match_status === "matched" ? "emerald" : "rose"}>
                              {item.match_status === "matched" ? "Verified DB Match" : "Unmatched"}
                            </Badge>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            Est. {item.weight_range_g?.length === 2 ? `${item.weight_range_g[0]}–${item.weight_range_g[1]} g` : `${item.estimated_grams} g`}
                            {" · "}Conf: {Math.round(item.confidence * 100)}%
                            {item.source ? ` · Source: ${item.source}` : ""}
                          </p>
                          {item.reasoning && (
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{item.reasoning}</p>
                          )}
                        </div>
                      </div>

                      {scan.status !== "confirmed" && (
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditingIndex(idx);
                              void searchFoods("");
                            }}
                          >
                            <Search className="h-3.5 w-3.5" />
                            Change Food
                          </Button>
                          {items.length > 1 && (
                            <Button size="sm" variant="ghost" onClick={() => handleRemoveItem(idx)}>
                              <Trash2 className="h-4 w-4 text-rose-500" />
                            </Button>
                          )}
                        </div>
                      )}
                    </div>

                    {((item.visible_ingredients?.length || 0) > 0 || (item.hidden_ingredient_risks?.length || 0) > 0) && (
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {(item.visible_ingredients || []).map((ing) => (
                          <span key={ing} className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-700 dark:text-slate-300">
                            {ing}
                          </span>
                        ))}
                        {(item.hidden_ingredient_risks || []).map((risk) => (
                          <span key={risk} className="rounded-md bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5 text-amber-800 dark:text-amber-300">
                            Possible: {risk}
                          </span>
                        ))}
                      </div>
                    )}

                    {scan.status !== "confirmed" && item.alternative_matches && item.alternative_matches.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-slate-500">Alternatives:</span>
                        {item.alternative_matches.slice(1, 4).map((alt) => (
                          <button
                            key={alt.food_id || alt.name}
                            type="button"
                            onClick={() => void handleAssignFood(idx, { id: alt.food_id, name: alt.name, source: alt.source })}
                            className="rounded-full border border-emerald-200 dark:border-emerald-800 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 cursor-pointer"
                          >
                            Switch to {alt.name}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-5 items-end">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Portion (g)</label>
                        <Input
                          type="number"
                          min={1}
                          step={5}
                          disabled={scan.status === "confirmed"}
                          value={item.estimated_grams || ""}
                          onChange={(e) => {
                            const val = e.target.value === "" ? 0 : parseFloat(e.target.value) || 0;
                            const next = [...items];
                            next[idx] = { ...next[idx], estimated_grams: val };
                            setItems(next);
                          }}
                          onBlur={() => {
                            const normalized = items.map((it) => ({
                              ...it,
                              estimated_grams: it.estimated_grams > 0 ? it.estimated_grams : 100,
                            }));
                            void persistItemEdits(normalized);
                          }}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Cooking Method</label>
                        <Select
                          disabled={scan.status === "confirmed"}
                          value={item.cooking_style || item.preparation_method || "mixed_dish"}
                          onChange={(e) => {
                            const next = [...items];
                            next[idx] = {
                              ...next[idx],
                              preparation_method: e.target.value,
                              cooking_style: e.target.value,
                            };
                            void persistItemEdits(next);
                          }}
                        >
                          {COOKING_STYLES.map((cs) => (
                            <option key={cs} value={cs}>{cs.replace(/_/g, " ")}</option>
                          ))}
                        </Select>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        <span className="block text-slate-400">Calories</span>
                        <strong>{formatNutrientValue(item.nutrition_preview?.macronutrients?.calories, "kcal")}</strong>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        <span className="block text-slate-400">Protein / Carbs</span>
                        <strong>
                          {item.nutrition_preview?.macronutrients?.protein ?? "—"}g /{" "}
                          {item.nutrition_preview?.macronutrients?.total_carbohydrates ?? "—"}g
                        </strong>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        <span className="block text-slate-400">Fiber / Fat</span>
                        <strong>
                          {item.nutrition_preview?.macronutrients?.dietary_fiber ?? "—"}g /{" "}
                          {item.nutrition_preview?.macronutrients?.total_fats ?? "—"}g
                        </strong>
                      </div>
                    </div>

                    {item.clarification_question && (
                      <div className="flex items-start gap-2 rounded-lg bg-sky-50 dark:bg-sky-950/40 px-3 py-2 text-xs text-sky-800 dark:text-sky-300">
                        <HelpCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{item.clarification_question}</span>
                      </div>
                    )}

                    {item.uncertainties?.length > 0 && (
                      <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{item.uncertainties.join(" ")}</span>
                      </div>
                    )}

                    {editingIndex === idx && (
                      <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-slate-900 p-3 space-y-2">
                        <Input
                          placeholder="Search verified food database..."
                          value={foodQuery}
                          onChange={(e) => void searchFoods(e.target.value)}
                        />
                        <div className="max-h-40 overflow-y-auto space-y-1">
                          {foodResults.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => void handleAssignFood(idx, f)}
                              className="w-full text-left rounded-lg bg-white dark:bg-slate-800 px-3 py-2 text-xs hover:bg-emerald-100 flex justify-between items-center border border-slate-100 dark:border-slate-700 cursor-pointer"
                            >
                              <span className="font-medium text-slate-900 dark:text-white">{f.name}</span>
                              <span className="text-slate-500">
                                {f.macronutrients_per_100g?.calories ?? "—"} kcal/100g
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          <div className="space-y-5">
            {scan.image_id && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Uploaded Meal Image(s)</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <img
                    src={getPrivateImageUrl(scan.image_id)}
                    alt="Scanned meal"
                    className="w-full max-h-56 object-cover rounded-xl border border-slate-200 dark:border-slate-700"
                  />
                  {scan.image_ids && scan.image_ids.length > 1 && (
                    <div className="grid grid-cols-3 gap-2">
                      {scan.image_ids.slice(1).map((iid) => (
                        <img
                          key={iid}
                          src={getPrivateImageUrl(iid)}
                          alt="Secondary angle"
                          className="h-16 w-full object-cover rounded-lg border border-slate-200 dark:border-slate-700"
                        />
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader>
                <CardTitle>Calculated Meal Nutrition</CardTitle>
                <CardDescription>Verified MongoDB + Python Engine totals</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {[
                  ["Calories", macros.calories, "kcal"],
                  ["Protein", macros.protein, "g"],
                  ["Carbohydrates", macros.total_carbohydrates, "g"],
                  ["Dietary Fiber", macros.dietary_fiber, "g"],
                  ["Total Fats", macros.total_fats, "g"],
                  ["Healthy Fats (MUFA+PUFA)", macros.healthy_fats, "g"],
                  ["Omega-3", macros.omega_3, "g"],
                  ["Omega-6", macros.omega_6, "g"],
                  ["Saturated Fat", macros.saturated_fats, "g"],
                  ["Total Sugar", macros.total_sugar, "g"],
                ].map(([label, val, unit]) => (
                  <div key={String(label)} className="flex justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5 last:border-none">
                    <span className="text-slate-600 dark:text-slate-300">{label}</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatNutrientValue(val as number | null | undefined, String(unit))}
                    </span>
                  </div>
                ))}

                {totalPreview && totalPreview.unavailable_nutrients.length > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 pt-1">
                    {totalPreview.unavailable_nutrients.length} nutrient(s) marked Unavailable (never coerced to zero).
                  </p>
                )}

                {scan.status !== "confirmed" ? (
                  <Button className="w-full mt-4" size="lg" disabled={saving} onClick={handleConfirmMeal}>
                    <CheckCircle2 className="h-4 w-4" />
                    {saving ? "Saving Meal..." : "Confirm & Save Meal"}
                  </Button>
                ) : (
                  <Alert tone="success" className="mt-3">
                    Meal confirmed and saved to your daily log.
                  </Alert>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </UserShell>
  );
}
