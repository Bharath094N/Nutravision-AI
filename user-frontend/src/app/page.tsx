"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Activity, Camera, CheckCircle2, Leaf, ShieldCheck, Sparkles } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/primitives";

export default function LandingPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) {
      router.replace(user.onboarding_completed ? "/dashboard" : "/onboarding");
    }
  }, [user, loading, router]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50 via-white to-white">
      <header className="mx-auto max-w-6xl px-6 py-5 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
            <Leaf className="h-5 w-5" />
          </div>
          <span className="text-lg font-bold text-slate-900">NutriVision AI</span>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/login">
            <Button variant="ghost">Sign In</Button>
          </Link>
          <Link href="/register">
            <Button>Get Started</Button>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-16">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className="text-center max-w-3xl mx-auto"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3.5 py-1 text-xs font-semibold text-emerald-800 mb-6">
            <Sparkles className="h-3.5 w-3.5" />
            Verified MongoDB Nutrition Engine + Multimodal AI Vision
          </span>
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-slate-900 leading-tight">
            Scan Any Meal. Track Every Vitamin & Mineral With Precision.
          </h1>
          <p className="mt-5 text-lg text-slate-600">
            NutriVision AI identifies multiple foods in a single photo, verifies portions with you,
            and computes 36 macronutrients, vitamins, and minerals directly from verified composition records—never invented guesses.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            <Link href="/register">
              <Button size="lg">Create Free Account</Button>
            </Link>
            <Link href="/login">
              <Button size="lg" variant="outline">
                Sign In to Dashboard
              </Button>
            </Link>
          </div>
        </motion.div>

        <div className="mt-16 grid gap-6 md:grid-cols-3">
          {[
            {
              icon: Camera,
              title: "Multimodal Food Scanner",
              desc: "Capture or upload meals, review uncertainties, tweak gram weights, and save immutable nutrition snapshots.",
            },
            {
              icon: Activity,
              title: "36-Nutrient Engine",
              desc: "Tracks calories, healthy fats, 13 vitamins, and 11 minerals while clearly flagging unavailable composition values.",
            },
            {
              icon: ShieldCheck,
              title: "Grounded AI Coach & Planner",
              desc: "7-day Indian & international meal plans, grocery lists, and an AI assistant grounded strictly in your real food logs.",
            },
          ].map((feat) => {
            const Icon = feat.icon;
            return (
              <div key={feat.title} className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 mb-4">
                  <Icon className="h-5 w-5" />
                </div>
                <h2 className="font-bold text-slate-900 text-lg">{feat.title}</h2>
                <p className="mt-2 text-sm text-slate-600">{feat.desc}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-12 rounded-2xl border border-emerald-100 bg-emerald-50/50 p-6 flex flex-wrap items-center justify-center gap-6 text-sm text-slate-700">
          <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> Indian & International Dishes</span>
          <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> Weekly Pandas/NumPy Analytics</span>
          <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-600" /> Private Image Storage</span>
        </div>
      </main>
    </div>
  );
}
