import React, { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { apiRequest, ApiClientError } from "@/services/api";
import { useAuthStore } from "@/store/authStore";
import { useThemeStore } from "@/store/themeStore";
import { AlertBox, Card, InputField, PrimaryButton, ScreenContainer } from "@/components/ui/ThemePrimitives";

export default function OnboardingScreen() {
  const router = useRouter();
  const colors = useThemeStore((s) => s.colors);
  const { user, setUser } = useAuthStore();

  const [age, setAge] = useState("26");
  const [gender, setGender] = useState<"male" | "female" | "other">("male");
  const [heightCm, setHeightCm] = useState("172");
  const [weightKg, setWeightKg] = useState("70");
  const [targetWeightKg, setTargetWeightKg] = useState("67");
  const [activityLevel, setActivityLevel] = useState("moderate");
  const [goalType, setGoalType] = useState("balanced_micronutrients");
  const [dietaryPattern, setDietaryPattern] = useState("vegetarian");
  const [allergens, setAllergens] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ items: Array<{ id: string; name: string }> }>("/foods/allergens")
      .then((res) => setAllergens(res.items || []))
      .catch(() => {});
  }, []);

  const toggleAllergen = (id: string) => {
    setSelectedAllergens((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleComplete = async () => {
    setError(null);
    setSaving(true);
    try {
      await apiRequest("/users/onboarding", {
        method: "PUT",
        data: {
          age: Number(age) || 26,
          gender,
          height_cm: Number(heightCm) || 170,
          weight_kg: Number(weightKg) || 70,
          target_weight_kg: Number(targetWeightKg) || 68,
          activity_level: activityLevel,
          goal_type: goalType,
          dietary_pattern: dietaryPattern,
          cuisine_preferences: ["Indian", "International"],
          allergen_ids: selectedAllergens,
        },
      });
      if (user) {
        setUser({ ...user, onboarding_completed: true });
      }
      router.replace("/(tabs)/home");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.detail : "Could not save onboarding profile.");
    } finally {
      setSaving(false);
    }
  };

  const ChipGroup = ({
    label,
    options,
    value,
    onSelect,
  }: {
    label: string;
    options: Array<{ id: string; label: string }>;
    value: string;
    onSelect: (v: string) => void;
  }) => (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>{label}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {options.map((opt) => (
          <Pressable
            key={opt.id}
            onPress={() => onSelect(opt.id)}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: value === opt.id ? colors.emerald : colors.border,
              backgroundColor: value === opt.id ? colors.emeraldLight : colors.surface,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: value === opt.id ? colors.emeraldText : colors.text }}>
              {opt.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );

  return (
    <ScreenContainer>
      {error ? <AlertBox tone="error" message={error} /> : null}
      <Card style={{ gap: 14 }}>
        <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>Tell Us About Your Goals</Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          Used by the backend Nutrition Engine to calculate BMR, TDEE, macronutrients, hydration, and meal recommendations.
        </Text>

        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1 }}>
            <InputField label="Age" keyboardType="number-pad" value={age} onChangeText={setAge} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Height (cm)" keyboardType="decimal-pad" value={heightCm} onChangeText={setHeightCm} />
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1 }}>
            <InputField label="Weight (kg)" keyboardType="decimal-pad" value={weightKg} onChangeText={setWeightKg} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Target Weight (kg)" keyboardType="decimal-pad" value={targetWeightKg} onChangeText={setTargetWeightKg} />
          </View>
        </View>

        <ChipGroup
          label="Gender"
          value={gender}
          onSelect={(v) => setGender(v as "male" | "female" | "other")}
          options={[
            { id: "male", label: "Male" },
            { id: "female", label: "Female" },
            { id: "other", label: "Other" },
          ]}
        />

        <ChipGroup
          label="Activity Level"
          value={activityLevel}
          onSelect={setActivityLevel}
          options={[
            { id: "sedentary", label: "Sedentary" },
            { id: "light", label: "Light" },
            { id: "moderate", label: "Moderate" },
            { id: "active", label: "Active" },
            { id: "very_active", label: "Very Active" },
          ]}
        />

        <ChipGroup
          label="Nutrition Goal"
          value={goalType}
          onSelect={setGoalType}
          options={[
            { id: "lose_weight", label: "Weight Loss" },
            { id: "maintain", label: "Maintain" },
            { id: "gain_muscle", label: "Gain Muscle" },
            { id: "balanced_micronutrients", label: "Balanced Micros" },
          ]}
        />

        <ChipGroup
          label="Dietary Pattern"
          value={dietaryPattern}
          onSelect={setDietaryPattern}
          options={[
            { id: "vegetarian", label: "Vegetarian" },
            { id: "non_vegetarian", label: "Non-Veg" },
            { id: "vegan", label: "Vegan" },
            { id: "eggetarian", label: "Eggetarian" },
          ]}
        />

        {allergens.length > 0 && (
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text }}>Allergens to Exclude</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {allergens.map((alg) => {
                const picked = selectedAllergens.includes(alg.id);
                return (
                  <Pressable
                    key={alg.id}
                    onPress={() => toggleAllergen(alg.id)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: picked ? colors.rose : colors.border,
                      backgroundColor: picked ? colors.roseBg : colors.surface,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "600", color: picked ? colors.rose : colors.text }}>
                      {alg.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        <PrimaryButton title="Save Profile & Open Dashboard" loading={saving} onPress={() => void handleComplete()} />
      </Card>
    </ScreenContainer>
  );
}
