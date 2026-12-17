"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ApiError, adminApiRequest, setAdminCsrfCache } from "./api";

export interface AdminUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
}

interface AdminSessionResp {
  user: AdminUser;
  csrf_token: string;
  message: string;
}

interface AdminAuthContextValue {
  admin: AdminUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<AdminUser>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<AdminUser | null>;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

export function AdminAuthProvider({ children }: { children: React.ReactNode }) {
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshSession = useCallback(async (): Promise<AdminUser | null> => {
    try {
      const res = await adminApiRequest<AdminSessionResp>("/admin/auth/me");
      if (res.csrf_token) setAdminCsrfCache(res.csrf_token);
      setAdmin(res.user);
      return res.user;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setAdminCsrfCache("");
        setAdmin(null);
      }
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const login = async (email: string, password: string): Promise<AdminUser> => {
    const res = await adminApiRequest<AdminSessionResp>("/admin/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if (res.csrf_token) setAdminCsrfCache(res.csrf_token);
    setAdmin(res.user);
    return res.user;
  };

  const logout = async () => {
    try {
      await adminApiRequest("/admin/auth/logout", { method: "POST" });
    } finally {
      setAdminCsrfCache("");
      setAdmin(null);
    }
  };

  return (
    <AdminAuthContext.Provider value={{ admin, loading, login, logout, refreshSession }}>
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth() {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) throw new Error("useAdminAuth must be used inside AdminAuthProvider");
  return ctx;
}
