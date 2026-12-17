"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { CheckCircle2, Leaf } from "lucide-react";
import { apiRequest, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

const onboardingSchema = z.object({
  age: z.coerce.number().min(13).max(120),
  gender: z.enum(["male", "female", "other"]),
  height_cm: z.coerce.number().min(90).max(250),
  weight_kg: z.coerce.number().min(30).max(350),
  target_weight_kg: z.coerce.number().min(30).max(350),
  activity_level: z.enum(["sedentary", "light", "moderate", "active", "very_active"]),
  goal_type: z.enum(["lose_weight", "maintain", "gain_muscle", "balanced_micronutrients"]),
  dietary_pattern: z.enum(["vegetarian", "non_vegetarian", "vegan", "eggetarian", "pescatarian"]),
  cooking_time_pref: z.string(),
  budget_pref: z.string(),
});

type OnboardingForm = z.infer<typeof onboardingSchema>;

export default function OnboardingPage() {
  const { user, loading, refreshSession } = useAuth();
  const router = useRouter();
  const [allergens, setAllergens] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>([]);
  const [cuisines, setCuisines] = useState<string[]>(["Indian", "International"]);
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<OnboardingForm>({
    resolver: zodResolver(onboardingSchema),
    defaultValues: {
      age: 28,
      gender: "male",
      height_cm: 174,
      weight_kg: 72,
      target_weight_kg: 68,
      activity_level: "moderate",
      goal_type: "balanced_micronutrients",
      dietary_pattern: "vegetarian",
      cooking_time_pref: "medium",
      budget_pref: "moderate",
    },
  });

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    } else if (user) {
      apiRequest<{ items: Array<{ id: string; code: string; name: string }> }>("/foods/allergens")
        .then((res) => setAllergens(res.items || []))
        .catch(() => {});
    }
  }, [user, loading, router]);

  const toggleAllergen = (code: string) => {
    setSelectedAllergens((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const toggleCuisine = (c: string) => {
    setCuisines((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  };

  const onSubmit = async (values: OnboardingForm) => {
    setError(null);
    try {
      await apiRequest("/users/onboarding", {
        method: "PUT",
        body: JSON.stringify({
          ...values,
          cuisine_preferences: cuisines.length ? cuisines : ["Indian", "International"],
          allergen_ids: selectedAllergens,
        }),
      });
      await refreshSession();
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to save onboarding details.");
    }
  };

  if (loading || !user) return null;

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50/80 to-white py-10 px-4">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white">
            <Leaf className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Personalize Your Nutrition Plan</h1>
            <p className="text-sm text-slate-500">
              We use Mifflin-St Jeor energy equations and your food preferences to compute personalized daily targets.
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Body Metrics, Goals & Dietary Preferences</CardTitle>
            <CardDescription>You can adjust these anytime inside Settings.</CardDescription>
          </CardHeader>
          <CardContent>
            {error && (
              <Alert tone="error" className="mb-4">
                {error}
              </Alert>
            )}
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Age (years)</label>
                  <Input type="number" {...register("age")} />
                  {errors.age && <p className="text-xs text-rose-600 mt-1">{errors.age.message}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Gender</label>
                  <Select {...register("gender")}>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Height (cm)</label>
                  <Input type="number" step="0.5" {...register("height_cm")} />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Current Weight (kg)</label>
                  <Input type="number" step="0.1" {...register("weight_kg")} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Target Weight (kg)</label>
                  <Input type="number" step="0.1" {...register("target_weight_kg")} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Activity Level</label>
                  <Select {...register("activity_level")}>
                    <option value="sedentary">Sedentary</option>
                    <option value="light">Lightly Active</option>
                    <option value="moderate">Moderately Active</option>
                    <option value="active">Very Active</option>
                    <option value="very_active">Athlete / Extra Active</option>
                  </Select>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Primary Nutrition Goal</label>
                  <Select {...register("goal_type")}>
                    <option value="balanced_micronutrients">Balanced Macros & Micronutrients</option>
                    <option value="lose_weight">Sustainable Fat Loss</option>
                    <option value="maintain">Weight Maintenance</option>
                    <option value="gain_muscle">Lean Muscle Gain</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Dietary Classification</label>
                  <Select {...register("dietary_pattern")}>
                    <option value="vegetarian">Indian / Global Vegetarian</option>
                    <option value="non_vegetarian">Non-Vegetarian</option>
                    <option value="vegan">Plant-Based / Vegan</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="pescatarian">Pescatarian</option>
                  </Select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Preferred Cuisines</label>
                <div className="flex flex-wrap gap-2">
                  {["Indian", "South Indian", "North Indian", "Mediterranean", "International"].map((c) => {
                    const active = cuisines.includes(c);
                    return (
                      <button
                        type="button"
                        key={c}
                        onClick={() => toggleCuisine(c)}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition ${
                          active
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-white text-slate-700 border-slate-200 hover:border-emerald-300"
                        }`}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
              </div>

              {allergens.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Food Allergies / Exclusions</label>
                  <div className="flex flex-wrap gap-2">
                    {allergens.map((alg) => {
                      const active = selectedAllergens.includes(alg.code);
                      return (
                        <button
                          type="button"
                          key={alg.id}
                          onClick={() => toggleAllergen(alg.code)}
                          className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition ${
                            active
                              ? "bg-rose-600 text-white border-rose-600"
                              : "bg-white text-slate-700 border-slate-200 hover:border-rose-300"
                          }`}
                        >
                          {alg.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
                <CheckCircle2 className="h-4 w-4" />
                {isSubmitting ? "Calculating Goals..." : "Complete Setup & Open Dashboard"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
