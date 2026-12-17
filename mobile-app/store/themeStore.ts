import AsyncStorage from "@react-native-async-storage/async-storage";
import { Appearance } from "react-native";
import { create } from "zustand";
import { DARK_THEME, LIGHT_THEME, type ThemeColors } from "@/constants/theme";

export type ThemePreference = "light" | "dark" | "system";
const THEME_KEY = "nv_mobile_theme_pref";

interface ThemeState {
  preference: ThemePreference;
  colors: ThemeColors;
  hydrateTheme: () => Promise<void>;
  setPreference: (pref: ThemePreference) => Promise<void>;
}

function resolveColors(pref: ThemePreference): ThemeColors {
  if (pref === "dark") return DARK_THEME;
  if (pref === "light") return LIGHT_THEME;
  return Appearance.getColorScheme() === "dark" ? DARK_THEME : LIGHT_THEME;
}

let appearanceSub: { remove?: () => void } | null = null;

function ensureSystemAppearanceListener(setState: (partial: Partial<ThemeState>) => void) {
  if (!appearanceSub && typeof Appearance.addChangeListener === "function") {
    appearanceSub = Appearance.addChangeListener(({ colorScheme }) => {
      setState({ colors: colorScheme === "dark" ? DARK_THEME : LIGHT_THEME });
    });
  }
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  preference: "light",
  colors: LIGHT_THEME,

  hydrateTheme: async () => {
    try {
      const saved = (await AsyncStorage.getItem(THEME_KEY)) as ThemePreference | null;
      const pref: ThemePreference = saved === "dark" || saved === "system" ? saved : "light";
      set({ preference: pref, colors: resolveColors(pref) });
      if (pref === "system") {
        ensureSystemAppearanceListener((partial) => {
          if (get().preference === "system") set(partial);
        });
      }
    } catch {
      set({ preference: "light", colors: LIGHT_THEME });
    }
  },

  setPreference: async (pref) => {
    set({ preference: pref, colors: resolveColors(pref) });
    if (pref === "system") {
      ensureSystemAppearanceListener((partial) => {
        if (get().preference === "system") set(partial);
      });
    }
    await AsyncStorage.setItem(THEME_KEY, pref).catch(() => {});
  },
}));
