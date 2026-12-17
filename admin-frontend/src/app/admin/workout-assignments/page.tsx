"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { UserCheck } from "lucide-react";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface UserOpt {
  id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
}

interface PlanOpt {
  id: string;
  title: string;
  is_published: boolean;
}

interface AssignmentRow {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  plan_id: string;
  plan_title: string;
  assignment_source: string;
  notes?: string;
}

export default function AdminWorkoutAssignmentsPage() {
  const [plans, setPlans] = useState<PlanOpt[]>([]);
  const [users, setUsers] = useState<UserOpt[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);

  const [planId, setPlanId] = useState("");
  const [userId, setUserId] = useState("");
  const [assignToAll, setAssignToAll] = useState(false);
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const initialLoadedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const [pRes, uRes, aRes] = await Promise.all([
        adminApiRequest<{ items: PlanOpt[] }>("/admin/workout-plans"),
        adminApiRequest<{ items: UserOpt[] }>("/admin/users?page_size=100"),
        adminApiRequest<{ items: AssignmentRow[] }>("/admin/workout-assignments"),
      ]);
      const validPlans = pRes.items || [];
      const regularUsers = (uRes.items || []).filter((u) => u.role === "user");
      setPlans(validPlans);
      setUsers(regularUsers);
      setAssignments(aRes.items || []);
      if (!initialLoadedRef.current) {
        if (validPlans.length) setPlanId(validPlans[0].id);
        if (regularUsers.length) setUserId(regularUsers[0].id);
        initialLoadedRef.current = true;
      }
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Failed to load assignments.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    try {
      const res = await adminApiRequest<{ message: string }>("/admin/workout-assignments", {
        method: "POST",
        body: JSON.stringify({
          plan_id: planId,
          user_ids: assignToAll ? [] : userId ? [userId] : [],
          assign_to_all: assignToAll,
          notes,
        }),
      });
      setMsg(res.message);
      setNotes("");
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Failed to assign workout plan.");
    }
  };

  return (
    <AdminShell
      title="User Workout Assignments"
      subtitle="Assign published weekly training routines to individual users or all active user accounts"
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-indigo-600" />
              Assign Workout Plan
            </CardTitle>
            <CardDescription>Only published plans appear on the user dashboard</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAssign} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-600 mb-1">Select Plan</label>
                <Select value={planId} onChange={(e) => setPlanId(e.target.value)} required>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} {p.is_published ? "(Published)" : "(Draft)"}
                    </option>
                  ))}
                </Select>
              </div>

              <label className="flex items-center gap-2 font-medium text-slate-700 pt-1">
                <input type="checkbox" checked={assignToAll} onChange={(e) => setAssignToAll(e.target.checked)} />
                Assign to ALL active users
              </label>

              {!assignToAll && (
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Target User</label>
                  <Select value={userId} onChange={(e) => setUserId(e.target.value)} required={!assignToAll}>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.full_name} ({u.email})
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-600 mb-1">Coach Notes</label>
                <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional focus note..." />
              </div>

              <Button type="submit" className="w-full">Save Assignment</Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>Active User Assignments ({assignments.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 max-h-[520px] overflow-y-auto text-xs">
            {assignments.length === 0 ? (
              <p className="text-slate-500 py-8 text-center">
                No per-user overrides set yet; users automatically see the active global published workout plan.
              </p>
            ) : (
              assignments.map((a) => (
                <div key={a.id} className="rounded-lg border border-slate-200 p-3 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">{a.user_name || a.user_email}</p>
                    <p className="text-slate-500">{a.user_email} · Plan: <strong>{a.plan_title}</strong></p>
                  </div>
                  <Badge tone={a.assignment_source === "admin_assigned" ? "emerald" : "slate"}>
                    {a.assignment_source.replace(/_/g, " ")}
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}
