"use client";

import React, { useEffect, useState } from "react";
import { adminApiRequest } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Badge, Card, CardContent, CardHeader, CardTitle, Select } from "@/components/ui/primitives";

interface ApiLogRow {
  id: string;
  service: string;
  endpoint: string;
  status_code: number | null;
  success: boolean;
  latency_ms: number | null;
  tokens_used: number | null;
  error_detail: string | null;
  created_at: string;
}

export default function AdminApiUsagePage() {
  const [service, setService] = useState("all");
  const [logs, setLogs] = useState<ApiLogRow[]>([]);

  useEffect(() => {
    adminApiRequest<{ items: ApiLogRow[] }>(`/admin/ai-config/usage?service=${service}`)
      .then((res) => setLogs(res.items || []))
      .catch(() => {});
  }, [service]);

  return (
    <AdminShell
      title="External API Consumption Logs"
      subtitle="Telemetry for Gemini, OpenAI, USDA FDC, Edamam, and Open Food Facts calls"
      actions={
        <Select value={service} onChange={(e) => setService(e.target.value)} className="w-48">
          <option value="all">All Services</option>
          <option value="gemini">Gemini</option>
          <option value="openai">OpenAI</option>
          <option value="usda_fdc">USDA FDC</option>
          <option value="open_food_facts">Open Food Facts</option>
          <option value="edamam">Edamam</option>
        </Select>
      }
    >
      <Card>
        <CardHeader>
          <CardTitle>Recent API Requests ({logs.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-3">Timestamp</th>
                <th className="p-3">Service</th>
                <th className="p-3">Endpoint</th>
                <th className="p-3">Status</th>
                <th className="p-3">Latency / Tokens</th>
                <th className="p-3">Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="p-3 text-slate-500">{l.created_at.slice(0, 19).replace("T", " ")}</td>
                  <td className="p-3 font-semibold">{l.service}</td>
                  <td className="p-3 font-mono">{l.endpoint}</td>
                  <td className="p-3">
                    <Badge tone={l.success ? "emerald" : "rose"}>{l.success ? "OK" : "FAIL"} {l.status_code ?? ""}</Badge>
                  </td>
                  <td className="p-3">{l.latency_ms ?? "—"} ms · {l.tokens_used ?? 0} tok</td>
                  <td className="p-3 text-rose-600 max-w-xs truncate">{l.error_detail || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </AdminShell>
  );
}
