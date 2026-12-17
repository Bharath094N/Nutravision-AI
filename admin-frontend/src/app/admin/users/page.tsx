"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldAlert, UserCheck, UserX } from "lucide-react";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface AdminUserRow {
  id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
  meal_count: number;
  scan_count: number;
  created_at: string;
}

interface SupportTicketRow {
  id: string;
  user_email: string;
  user_name: string;
  subject: string;
  message: string;
  status: string;
  allow_data_inspection: boolean;
  admin_response: string | null;
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [inspectedData, setInspectedData] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ q, status: statusFilter });
    const [uRes, tRes] = await Promise.all([
      adminApiRequest<{ items: AdminUserRow[] }>(`/admin/users?${params.toString()}`),
      adminApiRequest<{ items: SupportTicketRow[] }>("/admin/users/support-requests"),
    ]);
    setUsers(uRes.items || []);
    setTickets(tRes.items || []);
  }, [q, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const suspendUser = async (id: string) => {
    setErr(null);
    await adminApiRequest(`/admin/users/${id}/suspend`, { method: "POST", body: JSON.stringify({ reason: "Admin action" }) });
    setMsg("User account suspended.");
    await load();
  };

  const reactivateUser = async (id: string) => {
    setErr(null);
    await adminApiRequest(`/admin/users/${id}/reactivate`, { method: "POST" });
    setMsg("User account reactivated.");
    await load();
  };

  const deleteUser = async (id: string) => {
    setErr(null);
    await adminApiRequest(`/admin/users/${id}`, { method: "DELETE" });
    setMsg("User account anonymized and marked deleted.");
    await load();
  };

  const respondTicket = async (id: string) => {
    try {
      await adminApiRequest(`/admin/users/support-requests/${id}/respond`, {
        method: "POST",
        body: JSON.stringify({ status: "resolved", admin_response: replyText[id] || "Issue reviewed." }),
      });
      setMsg("Support response saved.");
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Could not reply.");
    }
  };

  const inspectConsented = async (id: string) => {
    try {
      const res = await adminApiRequest<{ recent_scan_diagnostics: unknown[] }>(
        `/admin/users/support-requests/${id}/inspect-user-summary`
      );
      setInspectedData(JSON.stringify(res.recent_scan_diagnostics, null, 2));
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Inspection not authorized.");
    }
  };

  return (
    <AdminShell
      title="User Accounts & Support Operations"
      subtitle="Personal user food histories remain private by default; only aggregate counts and consented support diagnostics are accessible"
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      <Alert tone="info" className="mb-6">
        Privacy Enforcement: Administrators cannot browse users&apos; personal meal histories from this console. All account and consented support actions are logged to the immutable audit trail.
      </Alert>

      <Card className="mb-6">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <CardTitle>Registered Accounts ({users.length})</CardTitle>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
            <Input placeholder="Search name or email..." value={q} onChange={(e) => setQ(e.target.value)} className="w-full sm:w-56" />
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-full sm:w-36">
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="deleted">Deleted</option>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="p-3">Account</th>
                <th className="p-3">Role</th>
                <th className="p-3">Status</th>
                <th className="p-3">Aggregate Counts</th>
                <th className="p-3 text-right">Governance Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="p-3">
                    <p className="font-semibold text-slate-900">{u.full_name}</p>
                    <p className="text-slate-500">{u.email}</p>
                  </td>
                  <td className="p-3"><Badge tone="indigo">{u.role}</Badge></td>
                  <td className="p-3">
                    <Badge tone={u.status === "active" ? "emerald" : u.status === "suspended" ? "amber" : "rose"}>
                      {u.status}
                    </Badge>
                  </td>
                  <td className="p-3 text-slate-600">{u.meal_count} meals · {u.scan_count} scans</td>
                  <td className="p-3 text-right space-x-1">
                    {u.role === "user" && u.status === "active" && (
                      <Button size="sm" variant="outline" onClick={() => void suspendUser(u.id)}>
                        <UserX className="h-3.5 w-3.5" /> Suspend
                      </Button>
                    )}
                    {u.role === "user" && u.status === "suspended" && (
                      <Button size="sm" variant="outline" onClick={() => void reactivateUser(u.id)}>
                        <UserCheck className="h-3.5 w-3.5" /> Reactivate
                      </Button>
                    )}
                    {u.role === "user" && u.status !== "deleted" && (
                      <Button size="sm" variant="danger" onClick={() => void deleteUser(u.id)}>Delete</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Support Requests ({tickets.length})</CardTitle>
          <CardDescription>Diagnostic inspection requires explicit user consent flag</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {tickets.length === 0 ? (
            <p className="text-xs text-slate-500">No support requests.</p>
          ) : (
            tickets.map((t) => (
              <div key={t.id} className="rounded-lg border border-slate-200 p-4 space-y-2 text-xs">
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-slate-900">{t.subject} — {t.user_email}</span>
                  <div className="flex gap-2">
                    {t.allow_data_inspection && <Badge tone="amber">User Consented Diagnostics</Badge>}
                    <Badge tone="slate">{t.status}</Badge>
                  </div>
                </div>
                <p className="text-slate-600">{t.message}</p>
                <div className="flex gap-2 pt-1">
                  <Input
                    placeholder="Admin response..."
                    value={replyText[t.id] ?? ""}
                    onChange={(e) => setReplyText({ ...replyText, [t.id]: e.target.value })}
                  />
                  <Button size="sm" onClick={() => void respondTicket(t.id)}>Resolve & Reply</Button>
                  {t.allow_data_inspection && (
                    <Button size="sm" variant="outline" onClick={() => void inspectConsented(t.id)}>
                      <ShieldAlert className="h-3.5 w-3.5" /> Inspect Diagnostics
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
          {inspectedData && (
            <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 text-xs overflow-x-auto">
              {inspectedData}
            </pre>
          )}
        </CardContent>
      </Card>
    </AdminShell>
  );
}
