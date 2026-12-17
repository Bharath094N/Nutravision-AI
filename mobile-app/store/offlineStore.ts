import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { apiRequest } from "@/services/api";
import type { DailyNutritionDashboard, FitnessDashboardResponse } from "@/types/api";

const CACHE_DAILY_KEY = "nv_cache_daily_dashboard";
const CACHE_FITNESS_KEY = "nv_cache_weekly_workouts";
const CACHE_HISTORY_KEY = "nv_cache_meal_history";
const QUEUE_KEY = "nv_offline_action_queue";
const CACHE_OWNER_KEY = "nv_cache_owner_user_id";
const FITNESS_PLAN_SIG_KEY = "nv_last_fitness_plan_sig";

export interface QueuedAction {
  id: string;
  userId?: string | null;
  type: "log_water" | "log_meal" | "complete_workout" | "complete_workout_day";
  endpoint: string;
  payload: Record<string, unknown>;
  label: string;
  createdAt: string;
}

interface OfflineState {
  activeUserId: string | null;
  isOnline: boolean;
  syncing: boolean;
  pendingActions: QueuedAction[];
  cachedDaily: DailyNutritionDashboard | null;
  cachedFitness: FitnessDashboardResponse | null;
  cachedMeals: Array<{ id: string; meal_name: string; date_str: string; meal_type: string; calories: number | null }>;
  lastSyncError: string | null;
  setOnline: (online: boolean) => void;
  setActiveUser: (userId: string | null) => Promise<void>;
  hydrateCacheAndQueue: () => Promise<void>;
  saveDailyCache: (data: DailyNutritionDashboard) => Promise<void>;
  saveFitnessCache: (data: FitnessDashboardResponse) => Promise<void>;
  saveMealsCache: (meals: OfflineState["cachedMeals"]) => Promise<void>;
  enqueueAction: (action: Omit<QueuedAction, "id" | "createdAt" | "userId">) => Promise<void>;
  flushQueue: (expectedUserId?: string | null) => Promise<{ synced: number; failed: number }>;
  resetStoreForLogout: () => Promise<void>;
}

const ALL_OFFLINE_KEYS = [
  CACHE_DAILY_KEY,
  CACHE_FITNESS_KEY,
  CACHE_HISTORY_KEY,
  QUEUE_KEY,
  CACHE_OWNER_KEY,
  FITNESS_PLAN_SIG_KEY,
];

export const useOfflineStore = create<OfflineState>((set, get) => ({
  activeUserId: null,
  isOnline: true,
  syncing: false,
  pendingActions: [],
  cachedDaily: null,
  cachedFitness: null,
  cachedMeals: [],
  lastSyncError: null,

  setOnline: (online) => set({ isOnline: online }),

  setActiveUser: async (userId) => {
    const cleanId = userId || null;
    const prevOwner = await AsyncStorage.getItem(CACHE_OWNER_KEY).catch(() => null);
    if (cleanId && prevOwner && prevOwner !== cleanId) {
      await get().resetStoreForLogout();
    }
    if (cleanId) {
      await AsyncStorage.setItem(CACHE_OWNER_KEY, cleanId).catch(() => {});
    }
    set({ activeUserId: cleanId });
  },

  hydrateCacheAndQueue: async () => {
    try {
      const [owner, dRaw, fRaw, mRaw, qRaw] = await Promise.all([
        AsyncStorage.getItem(CACHE_OWNER_KEY),
        AsyncStorage.getItem(CACHE_DAILY_KEY),
        AsyncStorage.getItem(CACHE_FITNESS_KEY),
        AsyncStorage.getItem(CACHE_HISTORY_KEY),
        AsyncStorage.getItem(QUEUE_KEY),
      ]);
      set({
        activeUserId: owner || null,
        cachedDaily: dRaw ? JSON.parse(dRaw) : null,
        cachedFitness: fRaw ? JSON.parse(fRaw) : null,
        cachedMeals: mRaw ? JSON.parse(mRaw) : [],
        pendingActions: qRaw ? JSON.parse(qRaw) : [],
      });
    } catch {
      // ignore corrupted cache
    }
  },

  saveDailyCache: async (data) => {
    set({ cachedDaily: data });
    await AsyncStorage.setItem(CACHE_DAILY_KEY, JSON.stringify(data)).catch(() => {});
  },

  saveFitnessCache: async (data) => {
    set({ cachedFitness: data });
    await AsyncStorage.setItem(CACHE_FITNESS_KEY, JSON.stringify(data)).catch(() => {});
  },

  saveMealsCache: async (meals) => {
    set({ cachedMeals: meals });
    await AsyncStorage.setItem(CACHE_HISTORY_KEY, JSON.stringify(meals)).catch(() => {});
  },

  enqueueAction: async (action) => {
    const nextItem: QueuedAction = {
      ...action,
      userId: get().activeUserId,
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
    };
    const nextQueue = [...get().pendingActions, nextItem];
    set({ pendingActions: nextQueue });
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(nextQueue)).catch(() => {});
  },

  flushQueue: async (expectedUserId) => {
    const { isOnline, syncing, pendingActions, activeUserId } = get();
    const targetUser = expectedUserId !== undefined ? expectedUserId : activeUserId;
    if (!isOnline || syncing || pendingActions.length === 0) {
      return { synced: 0, failed: 0 };
    }
    set({ syncing: true, lastSyncError: null });
    let synced = 0;
    const remaining: QueuedAction[] = [];

    for (let i = 0; i < pendingActions.length; i++) {
      const item = pendingActions[i];
      if (targetUser && item.userId && item.userId !== targetUser) {
        // Skip actions queued under a different user account so data never leaks across users
        continue;
      }
      try {
        if (item.type === "complete_workout_day") {
          const started = await apiRequest<{ session: { id: string } }>("/fitness/sessions/start", {
            method: "POST",
            data: {
              day_of_week: item.payload.day_of_week,
              date_str: item.payload.date_str,
            },
          });
          await apiRequest(`/fitness/sessions/${started.session.id}/complete`, {
            method: "POST",
            data: {
              status: "completed",
              duration_min: item.payload.duration_min ?? 20,
            },
          });
        } else {
          await apiRequest(item.endpoint, { method: "POST", data: item.payload });
        }
        synced += 1;
      } catch (err) {
        remaining.push(item);
        set({ lastSyncError: err instanceof Error ? err.message : "Sync failed" });
      }
    }

    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(remaining)).catch(() => {});
    set({ pendingActions: remaining, syncing: false });
    return { synced, failed: remaining.length };
  },

  resetStoreForLogout: async () => {
    set({
      activeUserId: null,
      syncing: false,
      pendingActions: [],
      cachedDaily: null,
      cachedFitness: null,
      cachedMeals: [],
      lastSyncError: null,
    });
    await AsyncStorage.multiRemove(ALL_OFFLINE_KEYS).catch(() => {});
  },
}));
