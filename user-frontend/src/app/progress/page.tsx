"use client";

import React, { useEffect, useState } from "react";
import { Trash2, TrendingUp } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiRequest, ApiError } from "@/lib/api";
import { UserShell } from "@/components/UserShell";
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from "@/components/ui/primitives";

interface WeightLog {
  id: string;
  weight_kg: number;
  body_fat_pct: number | null;
  notes: string | null;
  logged_at: string;
}

export default function ProgressPage() {
  const [logs, setLogs] = useState<WeightLog[]>([]);
  const [currentWeight, setCurrentWeight] = useState<number | null>(null);
  const [targetWeight, setTargetWeight] = useState<number | null>(null);
  const [bmi, setBmi] = useState<number | null>(null);
  const [newWeight, setNewWeight] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadProgress = async () => {
    try {
      const res = await apiRequest<{
        items: WeightLog[];
        current_weight_kg: number | null;
        target_weight_kg: number | null;
        bmi: number | null;
      }>("/progress/weight");
      setLogs(res.items || []);
      setCurrentWeight(res.current_weight_kg);
      setTargetWeight(res.target_weight_kg);
      setBmi(res.bmi);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadProgress();
  }, []);

  const handleLogWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest("/progress/weight", {
        method: "POST",
        body: JSON.stringify({ weight_kg: Number(newWeight), notes: notes.trim() || null }),
      });
      setNewWeight("");
      setNotes("");
      await loadProgress();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not log weight.");
    }
  };

  const handleDelete = async (id: string) => {
    await apiRequest(`/progress/weight/${id}`, { method: "DELETE" });
    await loadProgress();
  };

  const chartData = [...logs].reverse().map((l) => ({
    date: l.logged_at.slice(0, 10),
    weight: l.weight_kg,
  }));

  return (
    <UserShell title="Progress & Weight Tracking" subtitle="Monitor body weight trajectory and BMI">
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      <div className="grid gap-4 sm:grid-cols-3 mb-6">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Current Weight</CardDescription>
            <CardTitle className="text-2xl">{currentWeight ? `${currentWeight} kg` : "—"}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Target Weight</CardDescription>
            <CardTitle className="text-2xl text-emerald-700">{targetWeight ? `${targetWeight} kg` : "—"}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Current BMI</CardDescription>
            <CardTitle className="text-2xl">{bmi ?? "—"}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-600" />
              Log Weight Check-In
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleLogWeight} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Weight (kg)</label>
                <Input type="number" step="0.1" required value={newWeight} onChange={(e) => setNewWeight(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Notes</label>
                <Input placeholder="Morning fasted check-in" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
              <Button type="submit" className="w-full">Save Check-In</Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Weight Trend</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-56 mb-4">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="weight" stroke="#059669" strokeWidth={2.5} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
              {logs.map((l) => (
                <div key={l.id} className="py-2 flex items-center justify-between text-xs">
                  <span>
                    <strong>{l.weight_kg} kg</strong> · {l.logged_at.slice(0, 10)}
                    {l.notes ? ` — ${l.notes}` : ""}
                  </span>
                  <button onClick={() => void handleDelete(l.id)} className="text-rose-500 hover:text-rose-700">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </UserShell>
  );
}
