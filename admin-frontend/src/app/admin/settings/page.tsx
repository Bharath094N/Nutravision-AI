"use client";

import React, { useEffect, useState } from "react";
import { Save, Settings } from "lucide-react";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from "@/components/ui/primitives";

export default function AdminSettingsPage() {
  const [platformName, setPlatformName] = useState("NutriVision AI");
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [allowRegistration, setAllowRegistration] = useState(true);
  const [defaultCal, setDefaultCal] = useState(2000);
  const [disclaimer, setDisclaimer] = useState("");
  const [envInfo, setEnvInfo] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    adminApiRequest<{
      settings: {
        platform_name: string;
        maintenance_mode: boolean;
        allow_public_registration: boolean;
        default_daily_calories: number;
        disclaimer_banner: string;
      };
      environment: Record<string, string>;
    }>("/admin/settings")
      .then((res) => {
        setPlatformName(res.settings.platform_name);
        setMaintenanceMode(res.settings.maintenance_mode);
        setAllowRegistration(res.settings.allow_public_registration);
        setDefaultCal(res.settings.default_daily_calories);
        setDisclaimer(res.settings.disclaimer_banner);
        setEnvInfo(res.environment || {});
      })
      .catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await adminApiRequest("/admin/settings", {
        method: "PUT",
        body: JSON.stringify({
          platform_name: platformName,
          maintenance_mode: maintenanceMode,
          allow_public_registration: allowRegistration,
          default_daily_calories: Number(defaultCal),
          disclaimer_banner: disclaimer,
        }),
      });
      setMsg("System settings saved.");
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Failed to save settings.");
    }
  };

  return (
    <AdminShell title="Platform System Settings" subtitle="Global application configuration and runtime metadata">
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Settings className="h-4 w-4 text-indigo-600" />
              General Application Configuration
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Platform Name</label>
                  <Input value={platformName} onChange={(e) => setPlatformName(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Default Daily Calories</label>
                  <Input type="number" value={defaultCal} onChange={(e) => setDefaultCal(Number(e.target.value))} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Non-Diagnostic Disclaimer Banner</label>
                <Input value={disclaimer} onChange={(e) => setDisclaimer(e.target.value)} />
              </div>
              <div className="space-y-2 text-xs">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={allowRegistration} onChange={(e) => setAllowRegistration(e.target.checked)} />
                  Allow Public User Registration (role is always forced to &apos;user&apos;)
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={maintenanceMode} onChange={(e) => setMaintenanceMode(e.target.checked)} />
                  Maintenance Mode
                </label>
              </div>
              <Button type="submit"><Save className="h-4 w-4" /> Save Settings</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Backend Environment</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-xs">
            {Object.entries(envInfo).map(([k, v]) => (
              <div key={k} className="flex justify-between">
                <span className="text-slate-600">{k.replace(/_/g, " ")}</span>
                <Badge tone="slate">{v}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}
