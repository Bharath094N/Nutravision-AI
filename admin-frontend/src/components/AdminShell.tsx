"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BarChart,
  Bell,
  Bot,
  Box,
  CalendarCog,
  ChefHat,
  ClipboardCheck,
  Database,
  Dumbbell,
  FileSpreadsheet,
  FolderTree,
  LayoutDashboard,
  LineChart,
  LogOut,
  Menu,
  Pill,
  ScrollText,
  Settings,
  ShieldCheck,
  Sprout,
  UserCheck,
  Users,
  Utensils,
  X,
} from "lucide-react";
import { useAdminAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import { Button } from "./ui/primitives";

const ADMIN_NAV = [
  { href: "/admin/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/foods", label: "Food Database", icon: Utensils },
  { href: "/admin/nutrients", label: "Nutrients & RDAs", icon: Pill },
  { href: "/admin/categories", label: "Categories & Allergens", icon: FolderTree },
  { href: "/admin/recipes", label: "Recipes", icon: ChefHat },
  { href: "/admin/ingredients", label: "Ingredients", icon: Sprout },
  { href: "/admin/users", label: "Users & Support", icon: Users },
  { href: "/admin/scan-reviews", label: "Scan Review Queue", icon: ClipboardCheck },
  { href: "/admin/ai-settings", label: "AI Configuration", icon: Bot },
  { href: "/admin/exercises", label: "Exercise Library", icon: Dumbbell },
  { href: "/admin/workout-planner", label: "Weekly Workout Planner", icon: CalendarCog },
  { href: "/admin/animations", label: "3D Animations", icon: Box },
  { href: "/admin/workout-assignments", label: "Workout Assignments", icon: UserCheck },
  { href: "/admin/fitness-analytics", label: "Fitness Analytics", icon: LineChart },
  { href: "/admin/reports", label: "Nutrition & Reports", icon: BarChart },
  { href: "/admin/database", label: "MongoDB Stats", icon: Database },
  { href: "/admin/import-export", label: "Import / Export", icon: FileSpreadsheet },
  { href: "/admin/api-usage", label: "API Usage Logs", icon: Activity },
  { href: "/admin/notifications", label: "Notifications", icon: Bell },
  { href: "/admin/audit-logs", label: "Audit Logs", icon: ScrollText },
  { href: "/admin/settings", label: "System Settings", icon: Settings },
];

export function AdminShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { admin, loading, logout } = useAdminAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!loading && !admin) {
      router.replace("/admin/login");
    }
  }, [loading, admin, router]);

  if (loading || !admin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-200">
        <div className="flex items-center gap-2.5 text-sm font-medium">
          <ShieldCheck className="h-5 w-5 text-indigo-400 animate-pulse" />
          <span>Verifying Administrator Session...</span>
        </div>
      </div>
    );
  }

  const handleLogout = async () => {
    await logout();
    router.push("/admin/login");
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col lg:flex-row">
      {/* Dark Slate Admin Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-slate-950 text-slate-200 z-30 border-r border-slate-800">
        <div className="flex h-16 items-center gap-2.5 px-5 border-b border-slate-800">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-white leading-tight">NutriVision Admin</p>
            <p className="text-[11px] font-medium text-indigo-400 uppercase tracking-wider">Control Plane</p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5">
          {ADMIN_NAV.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium transition-colors",
                  active
                    ? "bg-indigo-600 text-white"
                    : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4">
          <div className="mb-3">
            <p className="text-xs font-semibold text-white truncate">{admin.full_name}</p>
            <p className="text-[11px] text-slate-400 truncate">{admin.email} · {admin.role}</p>
          </div>
          <Button variant="secondary" size="sm" className="w-full bg-slate-800 hover:bg-slate-700" onClick={handleLogout}>
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </Button>
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="lg:hidden sticky top-0 z-40 flex h-14 items-center justify-between bg-slate-950 text-white px-4">
        <span className="font-bold text-sm flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-indigo-400" />
          NutriVision Admin
        </span>
        <button type="button" onClick={() => setMobileOpen(!mobileOpen)} aria-label="Toggle Admin Menu">
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-slate-950/60" onClick={() => setMobileOpen(false)}>
          <div className="w-72 h-full bg-slate-950 text-white p-4 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800">
              <div>
                <p className="text-sm font-bold text-white">NutriVision Admin</p>
                <p className="text-[11px] text-slate-400 truncate">{admin.email}</p>
              </div>
              <button type="button" aria-label="Close Admin Menu" onClick={() => setMobileOpen(false)}>
                <X className="h-5 w-5 text-slate-300" />
              </button>
            </div>
            <div className="space-y-1">
              {ADMIN_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium",
                      pathname === item.href ? "bg-indigo-600 text-white" : "text-slate-300"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </div>
            <Button variant="danger" size="sm" className="w-full mt-4" onClick={handleLogout}>
              Sign Out
            </Button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 lg:pl-64">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6">
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900">{title}</h1>
              {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
            </div>
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
