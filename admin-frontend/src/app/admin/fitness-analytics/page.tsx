"use client";

import React, { useEffect, useState } from "react";
import { Activity, CheckCircle2, Dumbbell, Users } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { adminApiRequest } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";

interface AnalyticsResp {
  kpis: {
    active_workout_users: number;
    completed_workouts: number;
    missed_or_skipped_workouts: number;
    adherence_percentage: number;
    total_exercises: number;
    published_plans: number;
  };
  popular_exercises: Array<{ exercise_id: string; name: string; scheduled_count: number }>;
  completion_trends: Array<{ date: string; completions: number; avg_duration_min: number }>;
}

export default function AdminFitnessAnalyticsPage() {
  const [data, setData] = useState<AnalyticsResp | null>(null);

  useEffect(() => {
    void adminApiRequest<AnalyticsResp>("/admin/workout-analytics").then(setData).catch(() => {});
  }, []);

  return (
    <AdminShell
      title="Fitness & Adherence Analytics"
      subtitle="Platform workout completion trends, active workout users, popular exercises, and adherence rates"
    >
      {!data ? (
        <div className="h-64 rounded-xl bg-white animate-pulse" />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
            {[
              { label: "Active Users", val: data.kpis.active_workout_users, icon: Users },
              { label: "Completed", val: data.kpis.completed_workouts, icon: CheckCircle2 },
              { label: "Skipped", val: data.kpis.missed_or_skipped_workouts, icon: Activity },
              { label: "Adherence %", val: `${data.kpis.adherence_percentage}%`, icon: Activity },
              { label: "Exercises", val: data.kpis.total_exercises, icon: Dumbbell },
              { label: "Live Plans", val: data.kpis.published_plans, icon: CheckCircle2 },
            ].map((k) => {
              const Icon = k.icon;
              return (
                <Card key={k.label}>
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>{k.label}</span>
                      <Icon className="h-4 w-4 text-indigo-600" />
                    </div>
                    <p className="text-2xl font-bold text-slate-900 mt-1">{k.val}</p>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Popular Scheduled Exercises</CardTitle>
                <CardDescription>Frequency across weekly workout schedules</CardDescription>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.popular_exercises} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="scheduled_count" name="Scheduled Slots" fill="#4f46e5" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Daily Completion Trends</CardTitle>
                <CardDescription>Verified completed workout sessions per day</CardDescription>
              </CardHeader>
              <CardContent className="h-64">
                {data.completion_trends.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-slate-500">
                    No workout sessions completed yet across users.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.completion_trends}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="completions" name="Completions" fill="#059669" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
