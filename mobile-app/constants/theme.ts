export interface ThemeColors {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  muted: string;
  emerald: string;
  emeraldLight: string;
  emeraldText: string;
  sky: string;
  amber: string;
  amberBg: string;
  rose: string;
  roseBg: string;
  tabBar: string;
  isDark: boolean;
}

export const LIGHT_THEME: ThemeColors = {
  bg: "#f4faf7",
  surface: "#ffffff",
  surfaceAlt: "#ecfdf5",
  border: "#d1fae5",
  text: "#0f172a",
  muted: "#475569",
  emerald: "#059669",
  emeraldLight: "#d1fae5",
  emeraldText: "#065f46",
  sky: "#0284c7",
  amber: "#d97706",
  amberBg: "#fef3c7",
  rose: "#e11d48",
  roseBg: "#ffe4e6",
  tabBar: "#ffffff",
  isDark: false,
};

export const DARK_THEME: ThemeColors = {
  bg: "#020617",
  surface: "#0f172a",
  surfaceAlt: "#1e293b",
  border: "#1e293b",
  text: "#f8fafc",
  muted: "#94a3b8",
  emerald: "#10b981",
  emeraldLight: "#064e3b",
  emeraldText: "#6ee7b7",
  sky: "#38bdf8",
  amber: "#fbbf24",
  amberBg: "#451a03",
  rose: "#fb7185",
  roseBg: "#4c0519",
  tabBar: "#0f172a",
  isDark: true,
};
