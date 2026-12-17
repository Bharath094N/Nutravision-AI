import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

const PREFS_KEY = "nv_mobile_notification_prefs";

export interface NotificationCategoryPrefs {
  meal_reminders: boolean;
  water_reminders: boolean;
  workout_reminders: boolean;
  upcoming_sessions: boolean;
  weekly_nutrition_report: boolean;
  weekly_fitness_report: boolean;
  schedule_updates: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationCategoryPrefs = {
  meal_reminders: false,
  water_reminders: false,
  workout_reminders: false,
  upcoming_sessions: false,
  weekly_nutrition_report: false,
  weekly_fitness_report: false,
  schedule_updates: true,
};

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export async function getNotificationPrefs(): Promise<NotificationCategoryPrefs> {
  try {
    const raw = await AsyncStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    return { ...DEFAULT_NOTIFICATION_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS === "web") return false;
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.status === "granted") return true;
    const req = await Notifications.requestPermissionsAsync();
    return req.status === "granted";
  } catch {
    return false;
  }
}

export async function syncScheduledReminders(prefs: NotificationCategoryPrefs): Promise<{ permissionGranted: boolean }> {
  await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  if (Platform.OS === "web") return { permissionGranted: false };

  const anyScheduled =
    prefs.meal_reminders ||
    prefs.water_reminders ||
    prefs.workout_reminders ||
    prefs.upcoming_sessions ||
    prefs.weekly_nutrition_report ||
    prefs.weekly_fitness_report;

  if (!anyScheduled && !prefs.schedule_updates) {
    try {
      await Notifications.cancelAllScheduledNotificationsAsync();
    } catch {
      // ignore cleanup failures
    }
    return { permissionGranted: true };
  }

  const granted = await requestNotificationPermission();
  if (!granted) return { permissionGranted: false };

  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    return { permissionGranted: false };
  }

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("nutrivision-reminders", {
      name: "NutriVision Reminders",
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }

  const androidChannel = Platform.OS === "android" ? { channelId: "nutrivision-reminders" } : {};

  const scheduleDaily = async (title: string, body: string, hour: number, minute: number) => {
    await Notifications.scheduleNotificationAsync({
      content: { title, body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute, ...androidChannel },
    });
  };

  if (prefs.meal_reminders) {
    await scheduleDaily("Meal Logging Reminder", "Scan or log today's meals to keep your macros and micronutrients accurate.", 13, 0);
  }
  if (prefs.water_reminders) {
    await scheduleDaily("Hydration Check-In", "Remember to sip water and log your hydration intake on NutriVision AI.", 15, 30);
  }
  if (prefs.workout_reminders) {
    await scheduleDaily("Workout Check-In", "Your daily guided session and 3D form trainer are ready whenever you are.", 17, 30);
  }
  if (prefs.upcoming_sessions) {
    await scheduleDaily("Upcoming Workout Session", "Review tomorrow's coach-published workout routine cleanly ahead of time.", 20, 0);
  }
  if (prefs.weekly_nutrition_report) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "Weekly Nutrition Report Ready",
        body: "Review your 7-day calorie, protein, fiber, and micronutrient trends in Nutrition.",
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: 1, hour: 9, minute: 0, ...androidChannel },
    });
  }
  if (prefs.weekly_fitness_report) {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "Weekly Fitness Summary",
        body: "Check your completed sessions, adherence rate, and fitness streak.",
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: 1, hour: 10, minute: 0, ...androidChannel },
    });
  }

  return { permissionGranted: true };
}

export async function notifyWorkoutPlanUpdate(planTitle: string): Promise<void> {
  const prefs = await getNotificationPrefs();
  if (!prefs.schedule_updates || Platform.OS === "web") return;
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.status !== "granted") return;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "Weekly Workout Schedule Updated",
        body: `Your plan '${planTitle}' was updated by your coach.`,
      },
      trigger: null,
    });
  } catch {
    // ignore local notification failures
  }
}
