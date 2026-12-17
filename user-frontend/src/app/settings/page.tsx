"use client";

import React, { useEffect, useState } from "react";
import { Bell, HelpCircle, Shield, Sliders } from "lucide-react";
import { apiRequest, ApiError } from "@/lib/api";
import { UserShell } from "@/components/UserShell";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
} from "@/components/ui/primitives";

export default function SettingsPage() {
  const [fullName, setFullName] = useState("");
  const [dietaryPattern, setDietaryPattern] = useState("vegetarian");
  const [dailyCalories, setDailyCalories] = useState(2000);
  const [proteinG, setProteinG] = useState(75);
  const [carbsG, setCarbsG] = useState(240);
  const [fiberG, setFiberG] = useState(30);
  const [fatG, setFatG] = useState(65);
  const [healthyFatG, setHealthyFatG] = useState(40);
  const [waterMl, setWaterMl] = useState(2500);

  const [notifications, setNotifications] = useState<Array<{ id: string; title: string; message: string }>>([]);
  const [tickets, setTickets] = useState<Array<{ id: string; subject: string; status: string; admin_response?: string }>>([]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [allowInspection, setAllowInspection] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      apiRequest<{
        user: { full_name: string };
        profile: { dietary_pattern: string };
        goal: {
          daily_calories: number;
          protein_g: number;
          carbs_g: number;
          fiber_g: number;
          fat_g: number;
          healthy_fat_g: number;
          water_ml: number;
        };
      }>("/users/profile"),
      apiRequest<{ items: Array<{ id: string; title: string; message: string }> }>("/users/notifications"),
      apiRequest<{ items: Array<{ id: string; subject: string; status: string; admin_response?: string }> }>("/users/support"),
    ])
      .then(([prof, notif, sup]) => {
        setFullName(prof.user?.full_name || "");
        setDietaryPattern(prof.profile?.dietary_pattern || "vegetarian");
        if (prof.goal) {
          setDailyCalories(prof.goal.daily_calories);
          setProteinG(prof.goal.protein_g);
          setCarbsG(prof.goal.carbs_g);
          setFiberG(prof.goal.fiber_g);
          setFatG(prof.goal.fat_g);
          setHealthyFatG(prof.goal.healthy_fat_g);
          setWaterMl(prof.goal.water_ml);
        }
        setNotifications(notif.items || []);
        setTickets(sup.items || []);
      })
      .catch(() => {});
  }, []);

  const saveGoalsAndProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    try {
      await apiRequest("/users/profile", {
        method: "PUT",
        body: JSON.stringify({ full_name: fullName, dietary_pattern: dietaryPattern }),
      });
      await apiRequest("/users/goals", {
        method: "PUT",
        body: JSON.stringify({
          daily_calories: Number(dailyCalories),
          protein_g: Number(proteinG),
          carbs_g: Number(carbsG),
          fiber_g: Number(fiberG),
          fat_g: Number(fatG),
          healthy_fat_g: Number(healthyFatG),
          water_ml: Number(waterMl),
        }),
      });
      setStatusMsg("Profile and nutrition targets updated.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to save settings.");
    }
  };

  const submitSupport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ ticket: { id: string; subject: string; status: string } }>("/users/support", {
        method: "POST",
        body: JSON.stringify({ subject, message, allow_data_inspection: allowInspection }),
      });
      setTickets((prev) => [res.ticket, ...prev]);
      setSubject("");
      setMessage("");
      setAllowInspection(false);
      setStatusMsg("Support request submitted.");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not submit support ticket.");
    }
  };

  return (
    <UserShell title="Account & Nutrition Settings" subtitle="Customize nutrition goals, dietary preferences, notifications, and support">
      {statusMsg && <Alert tone="success" className="mb-4">{statusMsg}</Alert>}
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-emerald-600" />
              Profile & Daily Targets
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveGoalsAndProfile} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Full Name</label>
                  <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Diet Classification</label>
                  <Select value={dietaryPattern} onChange={(e) => setDietaryPattern(e.target.value)}>
                    <option value="vegetarian">Vegetarian</option>
                    <option value="non_vegetarian">Non-Vegetarian</option>
                    <option value="vegan">Vegan</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="pescatarian">Pescatarian</option>
                  </Select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Calories (kcal)</label>
                  <Input type="number" value={dailyCalories} onChange={(e) => setDailyCalories(Number(e.target.value))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Protein (g)</label>
                  <Input type="number" value={proteinG} onChange={(e) => setProteinG(Number(e.target.value))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Carbs (g)</label>
                  <Input type="number" value={carbsG} onChange={(e) => setCarbsG(Number(e.target.value))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Fiber (g)</label>
                  <Input type="number" value={fiberG} onChange={(e) => setFiberG(Number(e.target.value))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Total Fat (g)</label>
                  <Input type="number" value={fatG} onChange={(e) => setFatG(Number(e.target.value))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Water (ml)</label>
                  <Input type="number" value={waterMl} onChange={(e) => setWaterMl(Number(e.target.value))} />
                </div>
              </div>
              <Button type="submit">Save Profile & Targets</Button>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-emerald-600" />
                Platform Notifications
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {notifications.length === 0 ? (
                <p className="text-xs text-slate-500">No announcements.</p>
              ) : (
                notifications.map((n) => (
                  <div key={n.id} className="rounded-xl bg-emerald-50/50 p-3 text-xs">
                    <p className="font-semibold text-slate-900">{n.title}</p>
                    <p className="text-slate-600 mt-0.5">{n.message}</p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <HelpCircle className="h-4 w-4 text-emerald-600" />
                Support & Privacy Consent
              </CardTitle>
              <CardDescription>
                Your meal logs stay private from admins unless you opt in on a specific support ticket
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={submitSupport} className="space-y-3">
                <Input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} required />
                <textarea
                  className="w-full rounded-xl border border-slate-200 p-3 text-sm"
                  rows={3}
                  placeholder="Describe your question or issue..."
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  required
                />
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={allowInspection}
                    onChange={(e) => setAllowInspection(e.target.checked)}
                  />
                  <Shield className="h-3.5 w-3.5 text-emerald-600" />
                  Allow support staff to inspect my recent scan diagnostics (logged in audit trail)
                </label>
                <Button type="submit" size="sm">Submit Support Ticket</Button>
              </form>

              {tickets.length > 0 && (
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  {tickets.map((t) => (
                    <div key={t.id} className="rounded-xl border border-slate-200 p-2.5 text-xs">
                      <div className="flex justify-between">
                        <span className="font-semibold">{t.subject}</span>
                        <Badge tone="slate">{t.status}</Badge>
                      </div>
                      {t.admin_response && <p className="text-emerald-700 mt-1">Staff: {t.admin_response}</p>}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </UserShell>
  );
}
