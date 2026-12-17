"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/primitives";

interface AdminDashboardData {
  kpis: {
    total_users: number;
    active_users: number;
    total_foods: number;
    verified_foods: number;
    total_recipes: number;
    total_food_scans: number;
    pending_scan_reviews: number;
    successful_ai_analyses: number;
    failed_ai_analyses: number;
    total_api_calls: number;
    failed_api_calls: number;
  };
  user_registrations_chart: Array<{ date: string; registrations: number }>;
  most_scanned_foods: Array<{ name: string; scan_count: number; avg_confidence: number }>;
  popular_recipes: Array<{ id: string; title: string; cuisine: string; diet_classification: string }>;
  recent_activity: Array<{ id: string; admin_email: string; action: string; resource_type: string; created_at: string }>;
  database_collections: Record<string, number>;
}

export default function AdminDashboardPage() {
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApiRequest<AdminDashboardData>("/admin/dashboard")
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.detail : "Failed to load dashboard statistics."));
  }, []);

  return (
    <AdminShell title="Platform Operations Dashboard" subtitle="Real-time MongoDB metrics, AI telemetry, and catalog health">
      {error ? (
        <Alert tone="error" title="Dashboard Unavailable">{error}</Alert>
      ) : !data ? (
        <div className="grid gap-4 sm:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {/* KPIs */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "Registered / Active Users", value: `${data.kpis.total_users} / ${data.kpis.active_users}`, href: "/admin/users" },
              { label: "Food Records (Verified)", value: `${data.kpis.total_foods} (${data.kpis.verified_foods})`, href: "/admin/foods" },
              { label: "Total Recipes", value: data.kpis.total_recipes, href: "/admin/recipes" },
              { label: "Food Scans (Pending Review)", value: `${data.kpis.total_food_scans} (${data.kpis.pending_scan_reviews})`, href: "/admin/scan-reviews" },
              { label: "Successful AI Analyses", value: data.kpis.successful_ai_analyses, href: "/admin/ai-settings" },
              { label: "Failed AI Analyses", value: data.kpis.failed_ai_analyses, href: "/admin/scan-reviews" },
              { label: "Total API Calls (Errors)", value: `${data.kpis.total_api_calls} (${data.kpis.failed_api_calls})`, href: "/admin/api-usage" },
              { label: "Active Collections", value: Object.keys(data.database_collections).length, href: "/admin/database" },
            ].map((kpi) => (
              <Link key={kpi.label} href={kpi.href}>
                <Card className="hover:border-indigo-300 transition">
                  <CardContent className="p-4">
                    <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                    <p className="text-2xl font-bold text-slate-900 mt-1">{kpi.value}</p>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>

          {/* Chart + Most Scanned */}
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>User Registrations (Last 14 Days)</CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.user_registrations_chart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="registrations" fill="#4f46e5" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Most Scanned Foods</CardTitle>
                <CardDescription>Top recognized items</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {data.most_scanned_foods.length === 0 ? (
                  <p className="text-xs text-slate-500">No scans recorded yet.</p>
                ) : (
                  data.most_scanned_foods.map((item) => (
                    <div key={item.name} className="flex justify-between items-center text-xs border-b border-slate-100 pb-2">
                      <span className="font-medium text-slate-800">{item.name}</span>
                      <Badge tone="indigo">{item.scan_count} scans</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Popular Recipes + Recent Admin Activity + DB Snapshot */}
          <div className="grid gap-6 lg:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>Popular Recipes</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {data.popular_recipes.map((r) => (
                  <div key={r.id} className="text-xs flex justify-between border-b border-slate-100 pb-2">
                    <span className="font-medium text-slate-800 truncate">{r.title}</span>
                    <Badge tone="slate">{r.cuisine}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Recent Admin Activity</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 max-h-60 overflow-y-auto">
                {data.recent_activity.map((a) => (
                  <div key={a.id} className="text-xs border-b border-slate-100 pb-2">
                    <p className="font-medium text-slate-900">{a.action}</p>
                    <p className="text-slate-500">{a.admin_email} · {a.resource_type}</p>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>MongoDB Collection Counts</CardTitle>
              </CardHeader>
              <CardContent className="max-h-60 overflow-y-auto space-y-1.5 text-xs">
                {Object.entries(data.database_collections).map(([name, count]) => (
                  <div key={name} className="flex justify-between">
                    <span className="font-mono text-slate-600">{name}</span>
                    <span className="font-semibold text-slate-900">{count}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
