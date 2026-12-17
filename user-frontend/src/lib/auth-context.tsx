"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ApiError, apiRequest, setCsrfTokenCache } from "./api";

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
  onboarding_completed: boolean;
}

interface AuthSessionResp {
  user: AuthUser;
  csrf_token: string;
  message: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  refreshSession: () => Promise<AuthUser | null>;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (full_name: string, email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshSession = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const data = await apiRequest<AuthSessionResp>("/auth/me");
      if (data.csrf_token) setCsrfTokenCache(data.csrf_token);
      setUser(data.user);
      return data.user;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setCsrfTokenCache("");
        setUser(null);
      }
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const login = async (email: string, password: string): Promise<AuthUser> => {
    const data = await apiRequest<AuthSessionResp>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    if (data.csrf_token) setCsrfTokenCache(data.csrf_token);
    setUser(data.user);
    return data.user;
  };

  const register = async (full_name: string, email: string, password: string): Promise<AuthUser> => {
    const data = await apiRequest<AuthSessionResp>("/auth/register", {
      method: "POST",
      body: JSON.stringify({ full_name, email, password }),
    });
    if (data.csrf_token) setCsrfTokenCache(data.csrf_token);
    setUser(data.user);
    return data.user;
  };

  const logout = async () => {
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } finally {
      setCsrfTokenCache("");
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, refreshSession, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
