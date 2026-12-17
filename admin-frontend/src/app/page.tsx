"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAdminAuth } from "@/lib/auth-context";

export default function AdminRootRedirect() {
  const { admin, loading } = useAdminAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading) {
      router.replace(admin ? "/admin/dashboard" : "/admin/login");
    }
  }, [admin, loading, router]);

  return null;
}
