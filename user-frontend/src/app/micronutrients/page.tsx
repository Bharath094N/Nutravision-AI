"use client";

import React, { useEffect, useState } from "react";
import { Pill } from "lucide-react";
import { apiRequest } from "@/lib/api";
import { formatDateISO, formatNutrientValue } from "@/lib/utils";
import { UserShell } from "@/components/UserShell";
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  ProgressBar,
} from "@/components/ui/primitives";

interface MicroRow {
  code: string;
  name: string;
  unit: string;
  amount: number | null;
  rda: number | null;
  upper_limit: number | null;
  pct_rda: number | null;
  is_unavailable: boolean;
  is_partial: boolean;
  description: string;
}

export default function MicronutrientsPage() {
  const [dateStr, setDateStr] = useState(formatDateISO());
  const [vitamins, setVitamins] = useState<MicroRow[]>([]);
  const [minerals, setMinerals] = useState<MicroRow[]>([]);
  const [disclaimer, setDisclaimer] = useState("");

  useEffect(() => {
    apiRequest<{ vitamins: MicroRow[]; minerals: MicroRow[]; disclaimer: string }>(
      `/nutrition/micronutrients?date_str=${dateStr}`
    )
      .then((res) => {
        setVitamins(res.vitamins || []);
        setMinerals(res.minerals || []);
        setDisclaimer(res.disclaimer || "");
      })
      .catch(() => {});
  }, [dateStr]);

  const renderSection = (title: string, rows: MicroRow[], barColor: string) => (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Pill className="h-4 w-4 text-emerald-600" />
          {title} ({rows.length})
        </CardTitle>
        <CardDescription>Daily intake vs adult reference dietary intake</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {rows.map((r) => (
          <div key={r.code} className="space-y-1.5 border-b border-slate-100 pb-3 last:border-none">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-sm font-semibold text-slate-900">{r.name}</span>
                {r.is_unavailable && <Badge tone="amber" className="ml-2">Unavailable</Badge>}
                {r.is_partial && <Badge tone="sky" className="ml-2">Partial</Badge>}
              </div>
              <span className="text-xs font-semibold text-slate-800">
                {r.is_unavailable
                  ? "Unavailable"
                  : `${formatNutrientValue(r.amount, r.unit, 2)} / ${r.rda ?? "—"} ${r.unit}`}
              </span>
            </div>
            <ProgressBar value={r.amount} max={r.rda || 100} colorClass={barColor} />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>{r.description}</span>
              <span>{r.pct_rda !== null ? `${r.pct_rda}% RDA` : "—"}</span>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );

  return (
    <UserShell
      title="Vitamins & Minerals Tracker"
      subtitle="All 13 essential vitamins and 11 essential minerals tracked from confirmed meals"
      actions={<Input type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} className="w-auto" />}
    >
      {disclaimer && (
        <Alert tone="info" className="mb-6">
          {disclaimer}
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        {renderSection("13 Essential Vitamins", vitamins, "bg-emerald-600")}
        {renderSection("11 Essential Minerals", minerals, "bg-teal-600")}
      </div>
    </UserShell>
  );
}
