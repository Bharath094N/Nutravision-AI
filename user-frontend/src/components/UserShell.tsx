"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BarChart3,
  BookOpen,
  Box,
  CalendarCheck,
  CalendarDays,
  Camera,
  ChefHat,
  Clock,
  Droplets,
  Dumbbell,
  LayoutDashboard,
  Leaf,
  LogOut,
  Menu,
  MessageSquareHeart,
  Moon,
  Pill,
  Search,
  Settings,
  ShoppingCart,
  Sun,
  TrendingUp,
  UtensilsCrossed,
  Video,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";
import { useTheme } from "./ThemeProvider";
import { Button } from "./ui/primitives";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/scanner", label: "AI Food Scanner", icon: Camera },
  { href: "/foods", label: "Food Search", icon: Search },
  { href: "/meals", label: "Meals", icon: UtensilsCrossed },
  { href: "/history", label: "Meal History", icon: Clock },
  { href: "/nutrition", label: "Nutrition", icon: Activity },
  { href: "/micronutrients", label: "Micronutrients", icon: Pill },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/meal-planner", label: "Meal Planner", icon: CalendarDays },
  { href: "/recipes", label: "Recipes", icon: ChefHat },
  { href: "/grocery-list", label: "Grocery List", icon: ShoppingCart },
  { href: "/assistant", label: "AI Nutrition Coach", icon: MessageSquareHeart },
  { href: "/fitness", label: "Fitness Dashboard", icon: Dumbbell },
  { href: "/workouts", label: "Weekly Workouts", icon: CalendarCheck },
  { href: "/trainer-3d", label: "3D Exercise Trainer", icon: Box },
  { href: "/form-coach", label: "AI Form Coach", icon: Video },
  { href: "/progress", label: "Progress Tracking", icon: TrendingUp },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function UserShell({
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
  const { user, loading, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    } else if (!loading && user && !user.onboarding_completed && pathname !== "/onboarding") {
      router.replace("/onboarding");
    }
  }, [loading, user, pathname, router]);

  if (loading || !user || (!user.onboarding_completed && pathname !== "/onboarding")) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f8faf9] dark:bg-slate-950">
        <div className="flex items-center gap-3 text-emerald-700 dark:text-emerald-400 font-medium">
          <Leaf className="h-6 w-6 animate-pulse" />
          <span>Loading NutriVision AI...</span>
        </div>
      </div>
    );
  }

  const handleLogout = async () => {
    await logout();
    router.push("/login");
  };

  return (
    <div className="min-h-screen bg-[#f8faf9] dark:bg-slate-950 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-emerald-100 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="flex h-16 items-center justify-between px-5 border-b border-emerald-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
              <Leaf className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white leading-tight">NutriVision AI</p>
              <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">Nutrition + Fitness</p>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            {theme === "dark" ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-slate-800 hover:text-emerald-800 dark:hover:text-emerald-300"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-emerald-100 dark:border-slate-800 p-4">
          <div className="mb-3">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{user.full_name}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{user.email}</p>
          </div>
          <Button variant="outline" size="sm" className="w-full" onClick={handleLogout}>
            <LogOut className="h-4 w-4" />
            Sign Out
          </Button>
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="lg:hidden sticky top-0 z-40 flex h-14 items-center justify-between border-b border-emerald-100 dark:border-slate-800 bg-white dark:bg-slate-900 px-4">
        <Link href="/dashboard" className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
            <Leaf className="h-4 w-4" />
          </div>
          <span className="font-bold text-slate-900 dark:text-white text-sm">NutriVision AI</span>
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="rounded-lg p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {theme === "dark" ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
          </button>
          <Link href="/scanner">
            <Button size="sm" variant="secondary">
              <Camera className="h-4 w-4" />
              Scan
            </Button>
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle Menu"
            className="rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-slate-900/40" onClick={() => setMobileOpen(false)}>
          <div
            className="w-72 h-full bg-white dark:bg-slate-900 p-4 overflow-y-auto shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-emerald-100 dark:border-slate-800">
              <span className="font-bold text-emerald-700 dark:text-emerald-400">Menu</span>
              <button type="button" aria-label="Close Menu" onClick={() => setMobileOpen(false)}>
                <X className="h-5 w-5 text-slate-500 dark:text-slate-300" />
              </button>
            </div>
            <div className="mt-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={cn(
                      "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium",
                      active
                        ? "bg-emerald-600 text-white"
                        : "text-slate-700 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-slate-800"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </div>
            <div className="mt-6 pt-4 border-t border-slate-100">
              <Button variant="outline" size="sm" className="w-full" onClick={handleLogout}>
                <LogOut className="h-4 w-4" />
                Sign Out
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 lg:pl-64 pb-20 lg:pb-10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6">
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{title}</h1>
              {subtitle && <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{subtitle}</p>}
            </div>
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
          </div>
          {children}
        </div>
      </main>

      {/* Mobile Quick Bottom Nav */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-emerald-100 dark:border-slate-800 bg-white dark:bg-slate-900 flex justify-around py-2">
        <Link href="/dashboard" className={cn("flex flex-col items-center text-[11px]", pathname === "/dashboard" ? "text-emerald-600 font-semibold" : "text-slate-500")}>
          <LayoutDashboard className="h-5 w-5" />
          Home
        </Link>
        <Link href="/scanner" className={cn("flex flex-col items-center text-[11px]", pathname === "/scanner" ? "text-emerald-600 font-semibold" : "text-slate-500")}>
          <Camera className="h-5 w-5" />
          Scan
        </Link>
        <Link href="/meals" className={cn("flex flex-col items-center text-[11px]", pathname === "/meals" ? "text-emerald-600 font-semibold" : "text-slate-500")}>
          <BookOpen className="h-5 w-5" />
          Meals
        </Link>
        <Link href="/analytics" className={cn("flex flex-col items-center text-[11px]", pathname === "/analytics" ? "text-emerald-600 font-semibold" : "text-slate-500")}>
          <Droplets className="h-5 w-5" />
          Trends
        </Link>
        <Link href="/assistant" className={cn("flex flex-col items-center text-[11px]", pathname === "/assistant" ? "text-emerald-600 font-semibold" : "text-slate-500")}>
          <MessageSquareHeart className="h-5 w-5" />
          AI Coach
        </Link>
      </nav>
    </div>
  );
}
