"use client";

import React, { useEffect, useState } from "react";
import { ScrollText } from "lucide-react";
import { adminApiRequest } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Badge, Card, CardContent, CardHeader, CardTitle, Select } from "@/components/ui/primitives";

interface AuditLogDoc {
  id: string;
  admin_email: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export default function AdminAuditLogsPage() {
  const [resource, setResource] = useState("all");
  const [logs, setLogs] = useState<AuditLogDoc[]>([]);

  useEffect(() => {
    adminApiRequest<{ items: AuditLogDoc[] }>(`/admin/audit-logs?resource_type=${resource}`)
      .then((res) => setLogs(res.items || []))
      .catch(() => {});
  }, [resource]);

  return (
    <AdminShell
      title="Administrator Audit Logs"
      subtitle="Immutable trail of logins, food/recipe changes, user suspensions, and support diagnostics"
      actions={
        <Select value={resource} onChange={(e) => setResource(e.target.value)} className="w-48">
          <option value="all">All Resources</option>
          <option value="auth">Auth</option>
          <option value="foods">Foods</option>
          <option value="recipes">Recipes</option>
          <option value="users">Users</option>
          <option value="food_scans">Food Scans</option>
          <option value="ai_configurations">AI Config</option>
        </Select>
      }
    >
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ScrollText className="h-4 w-4 text-indigo-600" />
            Audit Events ({logs.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-3">Time (UTC)</th>
                <th className="p-3">Admin</th>
                <th className="p-3">Action</th>
                <th className="p-3">Resource</th>
                <th className="p-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="p-3 text-slate-500">{l.created_at.slice(0, 19).replace("T", " ")}</td>
                  <td className="p-3 font-medium">{l.admin_email}</td>
                  <td className="p-3"><Badge tone="indigo">{l.action}</Badge></td>
                  <td className="p-3 font-mono">{l.resource_type} {l.resource_id ? `(${l.resource_id.slice(-6)})` : ""}</td>
                  <td className="p-3 font-mono text-[11px] text-slate-500 max-w-md truncate">
                    {JSON.stringify(l.details)}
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
