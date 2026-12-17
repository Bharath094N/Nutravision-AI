"use client";

import React, { useEffect, useState } from "react";
import { Bell, Send } from "lucide-react";
import { adminApiRequest } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface NotificationDoc {
  id: string;
  title: string;
  message: string;
  target_role: string;
  category: string;
  created_at: string;
}

export default function AdminNotificationsPage() {
  const [items, setItems] = useState<NotificationDoc[]>([]);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [targetRole, setTargetRole] = useState("user");
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const res = await adminApiRequest<{ items: NotificationDoc[] }>("/admin/notifications");
    setItems(res.items || []);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    await adminApiRequest("/admin/notifications", {
      method: "POST",
      body: JSON.stringify({ title, message, target_role: targetRole }),
    });
    setTitle("");
    setMessage("");
    setMsg("Notification broadcast saved.");
    await load();
  };

  return (
    <AdminShell title="Platform Notifications" subtitle="Send portal announcements to users or staff">
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-indigo-600" />
              Broadcast Message
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSend} className="space-y-3">
              <Input placeholder="Announcement title" value={title} onChange={(e) => setTitle(e.target.value)} required />
              <Select value={targetRole} onChange={(e) => setTargetRole(e.target.value)}>
                <option value="user">All User Portal Accounts</option>
                <option value="admin">Admin Staff Only</option>
              </Select>
              <textarea
                className="w-full rounded-lg border border-slate-300 p-2.5 text-xs"
                rows={4}
                placeholder="Notification body..."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
              />
              <Button type="submit" className="w-full"><Send className="h-4 w-4" /> Send Broadcast</Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Sent Announcements ({items.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2.5">
            {items.map((n) => (
              <div key={n.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-slate-900">{n.title}</span>
                  <Badge tone="indigo">{n.target_role}</Badge>
                </div>
                <p className="text-slate-600 mt-1">{n.message}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}
