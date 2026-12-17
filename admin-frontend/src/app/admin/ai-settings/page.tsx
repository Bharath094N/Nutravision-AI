"use client";

import React, { useEffect, useState } from "react";
import { Bot, KeyRound, Save } from "lucide-react";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface AIConfigPayload {
  primary_provider: "gemini" | "openai";
  model_name: string;
  fallback_provider: "gemini" | "openai" | "none";
  fallback_model_name: string;
  confidence_threshold: number;
  low_confidence_review_threshold: number;
  max_tokens: number;
  temperature: number;
  timeout_seconds: number;
  rate_limit_per_minute: number;
  daily_user_scan_limit: number;
  default_scan_mode?: string;
  max_image_size_mb?: number;
  cost_per_1k_tokens_usd?: number;
  daily_cost_budget_usd?: number;
  enable_external_nutrition_apis: boolean;
}

export default function AdminAISettingsPage() {
  const [config, setConfig] = useState<AIConfigPayload>({
    primary_provider: "gemini",
    model_name: "gemini-2.5-flash",
    fallback_provider: "openai",
    fallback_model_name: "gpt-4o-mini",
    confidence_threshold: 0.65,
    low_confidence_review_threshold: 0.75,
    max_tokens: 1200,
    temperature: 0.2,
    timeout_seconds: 25,
    rate_limit_per_minute: 30,
    daily_user_scan_limit: 50,
    default_scan_mode: "smart_plate",
    max_image_size_mb: 10,
    cost_per_1k_tokens_usd: 0.0008,
    daily_cost_budget_usd: 25,
    enable_external_nutrition_apis: false,
  });
  const [secretsStatus, setSecretsStatus] = useState<Record<string, boolean>>({});
  const [health, setHealth] = useState<Array<{ service: string; total_calls: number; success_calls: number; failed_calls: number; avg_latency_ms: number; total_tokens: number }>>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    adminApiRequest<{
      config: AIConfigPayload;
      secrets_status: Record<string, boolean>;
      provider_health: typeof health;
    }>("/admin/ai-config")
      .then((res) => {
        if (res.config) setConfig((prev) => ({ ...prev, ...res.config }));
        setSecretsStatus(res.secrets_status || {});
        setHealth(res.provider_health || []);
      })
      .catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await adminApiRequest("/admin/ai-config", {
        method: "PUT",
        body: JSON.stringify(config),
      });
      setMsg("AI configuration saved to MongoDB.");
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Could not save AI settings.");
    }
  };

  return (
    <AdminShell
      title="AI Provider & Model Configuration"
      subtitle="Configure vision models, thresholds, rate limits, and provider health. API secrets remain strictly in backend environment variables."
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-indigo-600" />
              Vision & Enrichment Pipeline
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Primary Provider</label>
                  <Select
                    value={config.primary_provider}
                    onChange={(e) => setConfig({ ...config, primary_provider: e.target.value as "gemini" | "openai" })}
                  >
                    <option value="gemini">Google Gemini (Primary)</option>
                    <option value="openai">OpenAI Vision</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Primary Model Name</label>
                  <Input
                    value={config.model_name}
                    onChange={(e) => setConfig({ ...config, model_name: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Fallback Provider</label>
                  <Select
                    value={config.fallback_provider}
                    onChange={(e) => setConfig({ ...config, fallback_provider: e.target.value as "gemini" | "openai" | "none" })}
                  >
                    <option value="openai">OpenAI Vision</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="none">Disabled</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Fallback Model Name</label>
                  <Input
                    value={config.fallback_model_name}
                    onChange={(e) => setConfig({ ...config, fallback_model_name: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Confidence Threshold</label>
                  <Input
                    type="number"
                    step="0.05"
                    value={config.confidence_threshold}
                    onChange={(e) => setConfig({ ...config, confidence_threshold: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Review Queue Threshold</label>
                  <Input
                    type="number"
                    step="0.05"
                    value={config.low_confidence_review_threshold}
                    onChange={(e) => setConfig({ ...config, low_confidence_review_threshold: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Timeout (seconds)</label>
                  <Input
                    type="number"
                    value={config.timeout_seconds}
                    onChange={(e) => setConfig({ ...config, timeout_seconds: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Rate Limit / min</label>
                  <Input
                    type="number"
                    value={config.rate_limit_per_minute}
                    onChange={(e) => setConfig({ ...config, rate_limit_per_minute: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Daily User Scan Limit</label>
                  <Input
                    type="number"
                    value={config.daily_user_scan_limit}
                    onChange={(e) => setConfig({ ...config, daily_user_scan_limit: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Temperature</label>
                  <Input
                    type="number"
                    step="0.1"
                    value={config.temperature}
                    onChange={(e) => setConfig({ ...config, temperature: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Default Scan Mode</label>
                  <Select
                    value={config.default_scan_mode || "smart_plate"}
                    onChange={(e) => setConfig({ ...config, default_scan_mode: e.target.value })}
                  >
                    <option value="quick">Quick Scan</option>
                    <option value="smart_plate">Smart Plate Scan</option>
                    <option value="deep_nutrition">Deep Nutrition Scan</option>
                    <option value="restaurant">Restaurant Meal</option>
                    <option value="packaged">Packaged Food</option>
                    <option value="multi_angle">Multi-Angle</option>
                    <option value="comparison">Meal Comparison</option>
                    <option value="food_label">Food Label OCR</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Max Image Size (MB)</label>
                  <Input
                    type="number"
                    value={config.max_image_size_mb ?? 10}
                    onChange={(e) => setConfig({ ...config, max_image_size_mb: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Cost / 1k Tokens (USD)</label>
                  <Input
                    type="number"
                    step="0.0001"
                    value={config.cost_per_1k_tokens_usd ?? 0.0008}
                    onChange={(e) => setConfig({ ...config, cost_per_1k_tokens_usd: Number(e.target.value) })}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={config.enable_external_nutrition_apis}
                  onChange={(e) => setConfig({ ...config, enable_external_nutrition_apis: e.target.checked })}
                />
                Enable external USDA / Edamam fallback lookups when local MongoDB lacks a match
              </label>

              <Button type="submit"><Save className="h-4 w-4" /> Save AI Settings</Button>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-indigo-600" />
                Backend Secret Key Status
              </CardTitle>
              <CardDescription>Keys are never returned to the browser</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {Object.entries(secretsStatus).map(([k, configured]) => (
                <div key={k} className="flex justify-between items-center">
                  <span className="text-slate-600">{k.replace(/_/g, " ")}</span>
                  <Badge tone={configured ? "emerald" : "slate"}>{configured ? "Configured" : "Not Set"}</Badge>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Provider Health & Latency</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {health.length === 0 ? (
                <p className="text-slate-500">No external API calls recorded yet.</p>
              ) : (
                health.map((h) => (
                  <div key={h.service} className="rounded-lg border border-slate-200 p-2.5">
                    <div className="flex justify-between font-semibold">
                      <span>{h.service}</span>
                      <span>{h.avg_latency_ms} ms avg</span>
                    </div>
                    <p className="text-slate-500 mt-0.5">
                      {h.success_calls} ok · {h.failed_calls} failed · {h.total_tokens} tokens
                    </p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}
