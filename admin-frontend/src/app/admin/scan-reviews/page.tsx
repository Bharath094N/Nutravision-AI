"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, XCircle } from "lucide-react";
import { adminApiRequest } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface ReviewScanItem {
  id: string;
  scan_mode?: string;
  quality_report?: { quality_score?: number };
  status: string;
  meal_name_guess: string | null;
  overall_confidence: number;
  warnings: string[];
  user_reported_incorrect: boolean;
  report_reason: string | null;
  admin_review_status: string;
  detected_items: Array<{ detected_name: string; match_status: string; matched_food_name: string | null }>;
  ai_analysis_summary: { provider?: string; model_name?: string; status?: string; error_message?: string };
}

export default function AdminScanReviewsPage() {
  const [filterType, setFilterType] = useState("pending");
  const [scans, setScans] = useState<ReviewScanItem[]>([]);
  const [foods, setFoods] = useState<Array<{ id: string; name: string }>>([]);
  const [aliasFoodId, setAliasFoodId] = useState<Record<string, string>>({});
  const [aliasText, setAliasText] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [sRes, fRes] = await Promise.all([
      adminApiRequest<{ items: ReviewScanItem[] }>(`/admin/scans/review-queue?filter_type=${filterType}`),
      adminApiRequest<{ items: Array<{ id: string; name: string }> }>("/admin/foods?page_size=100"),
    ]);
    setScans(sRes.items || []);
    setFoods(fRes.items || []);
  }, [filterType]);

  useEffect(() => {
    void load();
  }, [load]);

  const resolveScan = async (scanId: string, reviewStatus: "resolved" | "dismissed") => {
    await adminApiRequest(`/admin/scans/${scanId}/resolve`, {
      method: "POST",
      body: JSON.stringify({
        review_status: reviewStatus,
        admin_review_notes: notes[scanId] || "",
        add_alias_to_food_id: aliasFoodId[scanId] || null,
        new_alias: aliasText[scanId] || null,
      }),
    });
    setMsg(`Scan ${scanId.slice(-6)} marked ${reviewStatus}.`);
    await load();
  };

  return (
    <AdminShell
      title="AI Food Scan Review Queue"
      subtitle="Review failed analyses, low-confidence detections, unmatched foods, and user-reported errors"
      actions={
        <Select value={filterType} onChange={(e) => setFilterType(e.target.value)} className="w-48">
          <option value="pending">Pending Review</option>
          <option value="failed">Failed Analyses</option>
          <option value="reported">User Reported</option>
          <option value="resolved">Resolved</option>
        </Select>
      }
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}

      {scans.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-slate-500">
            No scans matching this review filter.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {scans.map((s) => (
            <Card key={s.id}>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>{s.meal_name_guess || `Scan ${s.id}`}</CardTitle>
                  <CardDescription>
                    Provider: {s.ai_analysis_summary?.provider || "—"} · Confidence: {Math.round((s.overall_confidence || 0) * 100)}%
                    {s.scan_mode ? ` · Mode: ${s.scan_mode.replace(/_/g, " ")}` : ""}
                    {s.quality_report?.quality_score ? ` · Quality: ${s.quality_report.quality_score}/100` : ""}
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Badge tone={s.status === "failed" ? "rose" : "amber"}>{s.status}</Badge>
                  {s.user_reported_incorrect && <Badge tone="rose">User Reported</Badge>}
                  <Badge tone="slate">{s.admin_review_status}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {s.report_reason && (
                  <Alert tone="warning" title="User Report Reason">{s.report_reason}</Alert>
                )}
                {s.ai_analysis_summary?.error_message && (
                  <p className="text-rose-600 font-mono">Error: {s.ai_analysis_summary.error_message}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {(s.detected_items || []).map((it, idx) => (
                    <Badge key={idx} tone={it.match_status === "matched" ? "emerald" : "rose"}>
                      {it.detected_name} → {it.matched_food_name || "Unmatched"}
                    </Badge>
                  ))}
                </div>

                <div className="grid gap-2 sm:grid-cols-4 pt-2 border-t border-slate-100">
                  <Select
                    value={aliasFoodId[s.id] || ""}
                    onChange={(e) => setAliasFoodId({ ...aliasFoodId, [s.id]: e.target.value })}
                  >
                    <option value="">Optional: Add alias to food...</option>
                    {foods.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </Select>
                  <Input
                    placeholder="New alias keyword"
                    value={aliasText[s.id] || ""}
                    onChange={(e) => setAliasText({ ...aliasText, [s.id]: e.target.value })}
                  />
                  <Input
                    placeholder="Staff review notes"
                    value={notes[s.id] || ""}
                    onChange={(e) => setNotes({ ...notes, [s.id]: e.target.value })}
                  />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void resolveScan(s.id, "resolved")}>
                      <Check className="h-3.5 w-3.5" /> Resolve
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void resolveScan(s.id, "dismissed")}>
                      <XCircle className="h-3.5 w-3.5" /> Dismiss
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </AdminShell>
  );
}
