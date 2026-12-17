"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Lock, Mail, ShieldCheck } from "lucide-react";
import { useAdminAuth } from "@/lib/auth-context";
import { ApiError } from "@/lib/api";
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from "@/components/ui/primitives";

const schema = z.object({
  email: z.string().email("Valid administrator email required"),
  password: z.string().min(1, "Password required"),
});

type Values = z.infer<typeof schema>;

export default function AdminLoginPage() {
  const { login } = useAdminAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) });

  const onSubmit = async (vals: Values) => {
    setError(null);
    try {
      await login(vals.email, vals.password);
      router.push("/admin/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Administrator authentication failed.");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4">
      <Card className="w-full max-w-md border-slate-800 bg-slate-900 text-slate-100 shadow-2xl">
        <CardHeader className="border-slate-800 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <CardTitle className="text-xl text-white">NutriVision Admin Portal</CardTitle>
          <CardDescription className="text-slate-400">
            Authorized staff and administrator access only. All logins are audited.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {error && <Alert tone="error" className="mb-4">{error}</Alert>}
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Administrator Email</label>
              <div className="relative">
                <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                <Input
                  type="email"
                  className="pl-9 bg-slate-800 border-slate-700 text-white"
                  placeholder="admin@nutrivision.app"
                  {...register("email")}
                />
              </div>
              {errors.email && <p className="text-xs text-rose-400 mt-1">{errors.email.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Password</label>
              <div className="relative">
                <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
                <Input
                  type="password"
                  className="pl-9 bg-slate-800 border-slate-700 text-white"
                  placeholder="••••••••••••"
                  {...register("password")}
                />
              </div>
              {errors.password && <p className="text-xs text-rose-400 mt-1">{errors.password.message}</p>}
            </div>

            <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? "Authenticating..." : "Sign In to Admin Control Plane"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
