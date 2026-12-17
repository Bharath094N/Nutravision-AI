import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Scale, Target, Trash2 } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import {
  AlertBox,
  BadgePill,
  Card,
  InputField,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";
import { WeeklyBarChart } from "@/components/charts/NutritionCharts";

interface ProfileBundle {
  goal: {
    goal_type?: string;
    daily_calories: number;
    protein_g: number;
    carbs_g: number;
    fiber_g: number;
    fat_g: number;
    healthy_fat_g: number;
    water_ml: number;
  } | null;
}

interface WeightProgressResp {
  items: Array<{ id: string; weight_kg: number; logged_at: string; notes?: string }>;
  current_weight_kg: number | null;
  target_weight_kg: number | null;
  bmi: number | null;
}

export default function GoalsAndWeightScreen() {
  const colors = useThemeStore((s) => s.colors);
  const queryClient = useQueryClient();

  const profileQuery = useQuery({
    queryKey: ["user-profile"],
    queryFn: () => apiRequest<ProfileBundle>("/users/profile"),
  });

  const weightQuery = useQuery({
    queryKey: ["weight-progress"],
    queryFn: () => apiRequest<WeightProgressResp>("/progress/weight"),
  });

  const [calories, setCalories] = useState("2000");
  const [protein, setProtein] = useState("85");
  const [carbs, setCarbs] = useState("230");
  const [fiber, setFiber] = useState("30");
  const [fat, setFat] = useState("65");
  const [healthyFat, setHealthyFat] = useState("40");
  const [water, setWater] = useState("2500");

  const [weightKg, setWeightKg] = useState("");
  const [weightNotes, setWeightNotes] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const g = profileQuery.data?.goal;
    if (g) {
      setCalories(String(g.daily_calories));
      setProtein(String(g.protein_g));
      setCarbs(String(g.carbs_g));
      setFiber(String(g.fiber_g));
      setFat(String(g.fat_g));
      setHealthyFat(String(g.healthy_fat_g));
      setWater(String(g.water_ml));
    }
  }, [profileQuery.data?.goal]);

  const handleSaveGoals = async () => {
    setErrMsg(null);
    setNotice(null);
    setSaving(true);
    try {
      await apiRequest("/users/goals", {
        method: "PUT",
        data: {
          daily_calories: Number(calories),
          protein_g: Number(protein),
          carbs_g: Number(carbs),
          fiber_g: Number(fiber),
          fat_g: Number(fat),
          healthy_fat_g: Number(healthyFat),
          water_ml: Number(water),
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      await queryClient.invalidateQueries({ queryKey: ["daily-nutrition"] });
      setNotice("Daily nutrition targets updated.");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Could not save goals.");
    } finally {
      setSaving(false);
    }
  };

  const handleLogWeight = async () => {
    setErrMsg(null);
    setNotice(null);
    const val = Number(weightKg);
    if (Number.isNaN(val) || val < 25 || val > 350) {
      setErrMsg("Enter a valid weight in kg (25–350).");
      return;
    }
    setSaving(true);
    try {
      await apiRequest("/progress/weight", {
        method: "POST",
        data: { weight_kg: val, notes: weightNotes.trim() || undefined },
      });
      setWeightKg("");
      setWeightNotes("");
      await queryClient.invalidateQueries({ queryKey: ["weight-progress"] });
      await queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      setNotice("Weight log saved and BMI recalculated.");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed to save weight log.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteWeight = async (id: string) => {
    setErrMsg(null);
    setNotice(null);
    try {
      await apiRequest(`/progress/weight/${id}`, { method: "DELETE" });
      await queryClient.invalidateQueries({ queryKey: ["weight-progress"] });
      await queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      setNotice("Weight log deleted.");
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed to delete weight log.");
    }
  };

  const wp = weightQuery.data;
  const chartItems = [...(wp?.items || [])].slice(0, 7).reverse();

  return (
    <ScreenContainer>
      {notice ? <AlertBox tone="success" message={notice} /> : null}
      {errMsg ? <AlertBox tone="error" message={errMsg} /> : null}

      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Scale size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Weight & BMI Progress</Text>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, padding: 10, borderRadius: 10 }}>
            <Text style={{ fontSize: 11, color: colors.muted }}>Current</Text>
            <Text style={{ fontSize: 16, fontWeight: "800", color: colors.text }}>
              {wp?.current_weight_kg ? `${wp.current_weight_kg} kg` : "—"}
            </Text>
          </View>
          <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, padding: 10, borderRadius: 10 }}>
            <Text style={{ fontSize: 11, color: colors.muted }}>Target</Text>
            <Text style={{ fontSize: 16, fontWeight: "800", color: colors.emerald }}>
              {wp?.target_weight_kg ? `${wp.target_weight_kg} kg` : "—"}
            </Text>
          </View>
          <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, padding: 10, borderRadius: 10 }}>
            <Text style={{ fontSize: 11, color: colors.muted }}>BMI</Text>
            <Text style={{ fontSize: 16, fontWeight: "800", color: colors.sky }}>{wp?.bmi ?? "—"}</Text>
          </View>
        </View>

        {chartItems.length > 0 && (
          <WeeklyBarChart
            data={chartItems.map((i) => ({ label: String(i.logged_at).slice(5, 10), value: i.weight_kg }))}
            unit="kg"
            barColor={colors.sky}
          />
        )}

        <InputField
          label="Log Today's Weight (kg)"
          keyboardType="decimal-pad"
          placeholder="e.g. 68.5"
          value={weightKg}
          onChangeText={setWeightKg}
        />
        <InputField label="Notes (optional)" value={weightNotes} onChangeText={setWeightNotes} />
        <PrimaryButton title="Save Weight Log" loading={saving} onPress={() => void handleLogWeight()} />

        {(wp?.items || []).slice(0, 6).map((item) => (
          <View
            key={item.id}
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              paddingTop: 6,
              borderTopWidth: 1,
              borderTopColor: colors.border,
            }}
          >
            <View>
              <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>{item.weight_kg} kg</Text>
              <Text style={{ fontSize: 11, color: colors.muted }}>{String(item.logged_at).slice(0, 10)}</Text>
            </View>
            <Pressable onPress={() => void handleDeleteWeight(item.id)}>
              <Trash2 size={15} color={colors.rose} />
            </Pressable>
          </View>
        ))}
      </Card>

      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Target size={17} color={colors.emerald} />
            <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Daily Nutrition Targets</Text>
          </View>
          <BadgePill label="Backend Engine" />
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <InputField label="Calories (kcal)" keyboardType="numeric" value={calories} onChangeText={setCalories} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Protein (g)" keyboardType="numeric" value={protein} onChangeText={setProtein} />
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <InputField label="Carbs (g)" keyboardType="numeric" value={carbs} onChangeText={setCarbs} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Fiber (g)" keyboardType="numeric" value={fiber} onChangeText={setFiber} />
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <InputField label="Total Fat (g)" keyboardType="numeric" value={fat} onChangeText={setFat} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Water (ml)" keyboardType="numeric" value={water} onChangeText={setWater} />
          </View>
        </View>
        <PrimaryButton title="Save Nutrition Targets" loading={saving} onPress={() => void handleSaveGoals()} />
      </Card>
    </ScreenContainer>
  );
}
