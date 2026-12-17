import React, { useCallback, useEffect, useState } from "react";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Image, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest, ApiClientError, fetchProtectedImageDataUri } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import type { DetectedFoodItem, FoodRecord, FoodScanDetail, NutritionSnapshot } from "@/types/api";
import { formatNutrientValue, todayISO } from "@/utils/format";
import {
  AlertBox,
  BadgePill,
  Card,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

const COOKING_STYLES = ["mixed_dish", "steamed", "boiled", "grilled", "curried", "stir_fried", "deep_fried", "raw"];

export default function MobileScanAnalysisScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeStore((s) => s.colors);
  const queryClient = useQueryClient();

  const [scan, setScan] = useState<FoodScanDetail | null>(null);
  const [items, setItems] = useState<DetectedFoodItem[]>([]);
  const [totalPreview, setTotalPreview] = useState<NutritionSnapshot | null>(null);
  const [mealName, setMealName] = useState("Scanned Meal");
  const [mealType, setMealType] = useState("lunch");
  const [mainImgUri, setMainImgUri] = useState<string | null>(null);
  const [cropUris, setCropUris] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Replace food modal
  const [searchIdx, setSearchIdx] = useState<number | null>(null);
  const [foodQuery, setFoodQuery] = useState("");
  const [foodOptions, setFoodOptions] = useState<FoodRecord[]>([]);
  const [draftGrams, setDraftGrams] = useState<Record<number, string>>({});

  const loadScan = useCallback(async () => {
    if (!id) return;
    try {
      const res = await apiRequest<{ scan: FoodScanDetail; total_nutrition_preview: NutritionSnapshot }>(
        `/scans/${id}`
      );
      setScan(res.scan);
      setItems(res.scan.detected_items || []);
      setDraftGrams({});
      setTotalPreview(res.total_nutrition_preview);
      setMealName(res.scan.meal_name_guess || "Scanned Meal");
      setMealType(res.scan.meal_type_hint || "lunch");

      if (res.scan.image_id) {
        void fetchProtectedImageDataUri(`/scans/images/${res.scan.image_id}`).then((uri) => {
          if (uri) setMainImgUri(uri);
        });
        (res.scan.detected_items || []).forEach((it, idx) => {
          if (it.bbox_normalized && it.bbox_normalized.length === 4) {
            const [ymin, xmin, ymax, xmax] = it.bbox_normalized;
            void fetchProtectedImageDataUri(
              `/scans/images/${res.scan.image_id}/crop?ymin=${ymin}&xmin=${xmin}&ymax=${ymax}&xmax=${xmax}`
            ).then((u) => {
              if (u) setCropUris((prev) => ({ ...prev, [idx]: u }));
            });
          }
        });
      }
    } catch (err) {
      setErrMsg(err instanceof ApiClientError ? err.detail : "Could not load scan results.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadScan();
  }, [loadScan]);

  useEffect(() => {
    if (!scan || !["pending", "analyzing"].includes(scan.status)) return;
    const t = setInterval(() => void loadScan(), 1500);
    return () => clearInterval(t);
  }, [scan, loadScan]);

  const applyItemCorrections = async (nextItems: DetectedFoodItem[]) => {
    setItems(nextItems);
    try {
      const res = await apiRequest<{ scan: FoodScanDetail; total_nutrition_preview: NutritionSnapshot }>(
        `/scans/${id}/correct`,
        {
          method: "POST",
          data: {
            meal_name_guess: mealName,
            items: nextItems.map((it) => ({
              food_id: it.food_id,
              detected_name: it.detected_name,
              estimated_grams: Number(it.estimated_grams) || 100,
              preparation_method: it.preparation_method || "mixed_dish",
              cooking_style: it.cooking_style || it.preparation_method || "mixed_dish",
              confidence: it.confidence ?? 1.0,
              bbox_normalized: it.bbox_normalized ?? null,
            })),
          },
        }
      );
      setScan(res.scan);
      setItems(res.scan.detected_items || []);
      setDraftGrams({});
      setTotalPreview(res.total_nutrition_preview);
    } catch (err) {
      setErrMsg(err instanceof ApiClientError ? err.detail : "Failed to recalculate nutrition.");
    }
  };

  const searchFoodCatalog = async (q: string) => {
    setFoodQuery(q);
    try {
      const res = await apiRequest<{ items: FoodRecord[] }>(`/foods?q=${encodeURIComponent(q)}&page_size=15`);
      setFoodOptions(res.items || []);
    } catch {
      // ignore
    }
  };

  const mergedItemsWithDrafts = () =>
    items.map((it, i) => {
      const raw = draftGrams[i];
      if (raw === undefined) return it;
      const parsed = parseFloat(raw);
      return {
        ...it,
        estimated_grams: Number.isFinite(parsed) && parsed > 0 ? parsed : it.estimated_grams || 100,
      };
    });

  const handleConfirm = async () => {
    setSaving(true);
    setErrMsg(null);
    const syncedItems = mergedItemsWithDrafts();
    try {
      await apiRequest(`/scans/${id}/confirm`, {
        method: "POST",
        data: {
          meal_type: mealType,
          meal_name: mealName,
          date_str: todayISO(),
          items: syncedItems.map((it) => ({
            food_id: it.food_id,
            detected_name: it.detected_name,
            estimated_grams: Number(it.estimated_grams) || 100,
            preparation_method: it.preparation_method || "mixed_dish",
            cooking_style: it.cooking_style || it.preparation_method || "mixed_dish",
            confidence: it.confidence ?? 1.0,
          })),
        },
      });
      await queryClient.invalidateQueries({ queryKey: ["daily-nutrition"] });
      await queryClient.invalidateQueries({ queryKey: ["weekly-analytics"] });
      router.replace("/(tabs)/home");
    } catch (err) {
      setErrMsg(err instanceof ApiClientError ? err.detail : "Could not confirm meal.");
    } finally {
      setSaving(false);
    }
  };

  const macros = totalPreview?.macronutrients || {};
  const vitamins = totalPreview?.vitamins || {};
  const minerals = totalPreview?.minerals || {};

  return (
    <ScreenContainer>
      {errMsg ? <AlertBox tone="error" message={errMsg} /> : null}
      {loading || !scan ? (
        <Card>
          <Text style={{ color: colors.muted }}>Loading AI scan analysis...</Text>
        </Card>
      ) : (
        <>
          {scan.warnings?.length > 0 && (
            <AlertBox tone="warning" title="Portion & Quality Notes" message={scan.warnings.join("\n")} />
          )}
          {scan.clarification_questions?.length ? (
            <AlertBox tone="info" title="AI Clarification" message={scan.clarification_questions.join("\n")} />
          ) : null}

          {mainImgUri ? (
            <Image
              source={{ uri: mainImgUri }}
              style={{ width: "100%", height: 210, borderRadius: 16 }}
              resizeMode="cover"
            />
          ) : null}

          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Meal Title</Text>
              <BadgePill label={`${Math.round((scan.overall_confidence || 0) * 100)}% conf`} />
            </View>
            <TextInput
              value={mealName}
              onChangeText={setMealName}
              style={{
                minHeight: 42,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: colors.border,
                paddingHorizontal: 12,
                color: colors.text,
              }}
            />
            <View style={{ flexDirection: "row", gap: 6 }}>
              {(["breakfast", "lunch", "dinner", "snacks"] as const).map((slot) => (
                <Pressable
                  key={slot}
                  onPress={() => setMealType(slot)}
                  style={{
                    flex: 1,
                    paddingVertical: 7,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: mealType === slot ? colors.emerald : colors.border,
                    backgroundColor: mealType === slot ? colors.emeraldLight : colors.surface,
                    alignItems: "center",
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", textTransform: "capitalize", color: colors.text }}>
                    {slot}
                  </Text>
                </Pressable>
              ))}
            </View>
          </Card>

          {items.map((item, idx) => (
            <Card key={idx} style={{ gap: 10 }}>
              <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
                {cropUris[idx] ? (
                  <Image source={{ uri: cropUris[idx] }} style={{ width: 58, height: 58, borderRadius: 10 }} />
                ) : null}
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text }}>
                    {item.matched_food_name || item.detected_name}
                  </Text>
                  <Text style={{ fontSize: 11, color: colors.muted }}>
                    Est. {item.weight_range_g?.length === 2 ? `${item.weight_range_g[0]}–${item.weight_range_g[1]} g` : `${item.estimated_grams} g`}
                    {" · "}Conf {Math.round(item.confidence * 100)}%
                  </Text>
                </View>
                <BadgePill
                  label={item.match_status === "matched" ? "Matched" : "Unmatched"}
                  tone={item.match_status === "matched" ? "emerald" : "rose"}
                />
              </View>

              {item.reasoning ? <Text style={{ fontSize: 11, color: colors.muted }}>{item.reasoning}</Text> : null}

              <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 11, color: colors.muted, marginBottom: 4 }}>Grams</Text>
                  <TextInput
                    keyboardType="decimal-pad"
                    value={draftGrams[idx] ?? String(item.estimated_grams)}
                    onChangeText={(t) => {
                      setDraftGrams((prev) => ({ ...prev, [idx]: t }));
                    }}
                    onEndEditing={() => {
                      const next = mergedItemsWithDrafts();
                      void applyItemCorrections(next);
                    }}
                    style={{
                      minHeight: 40,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: colors.border,
                      paddingHorizontal: 10,
                      color: colors.text,
                    }}
                  />
                </View>
                {scan.status !== "confirmed" && (
                  <View style={{ flex: 1, marginTop: 16 }}>
                    <PrimaryButton
                      title="Change Food"
                      variant="outline"
                      onPress={() => {
                        setSearchIdx(idx);
                        void searchFoodCatalog("");
                      }}
                    />
                  </View>
                )}
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {COOKING_STYLES.map((cs) => (
                    <Pressable
                      key={cs}
                      onPress={() => {
                        const next = [...items];
                        next[idx] = { ...next[idx], cooking_style: cs, preparation_method: cs };
                        void applyItemCorrections(next);
                      }}
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderRadius: 8,
                        backgroundColor: (item.cooking_style || item.preparation_method) === cs ? colors.emeraldLight : colors.surfaceAlt,
                      }}
                    >
                      <Text style={{ fontSize: 10, fontWeight: "600", color: colors.text }}>{cs.replace(/_/g, " ")}</Text>
                    </Pressable>
                  ))}
                </View>
              </ScrollView>

              <Text style={{ fontSize: 12, fontWeight: "600", color: colors.emeraldText }}>
                {formatNutrientValue(item.nutrition_preview?.macronutrients?.calories, "kcal", 0)} · P:{" "}
                {formatNutrientValue(item.nutrition_preview?.macronutrients?.protein, "g")} · C:{" "}
                {formatNutrientValue(item.nutrition_preview?.macronutrients?.total_carbohydrates, "g")} · F:{" "}
                {formatNutrientValue(item.nutrition_preview?.macronutrients?.total_fats, "g")}
              </Text>
            </Card>
          ))}

          {/* Verified Totals & Micronutrients */}
          <Card style={{ gap: 8 }}>
            <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Calculated Nutrition Totals</Text>
            {[
              ["Calories", macros.calories, "kcal"],
              ["Protein", macros.protein, "g"],
              ["Carbohydrates", macros.total_carbohydrates, "g"],
              ["Dietary Fiber", macros.dietary_fiber, "g"],
              ["Total Fats", macros.total_fats, "g"],
              ["Vitamin C", vitamins.vitamin_c, "mg"],
              ["Vitamin D", vitamins.vitamin_d, "mcg"],
              ["Iron", minerals.iron, "mg"],
              ["Calcium", minerals.calcium, "mg"],
            ].map(([lbl, val, u]) => (
              <View key={String(lbl)} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 }}>
                <Text style={{ fontSize: 12, color: colors.muted }}>{lbl}</Text>
                <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text }}>
                  {formatNutrientValue(val as number | null, String(u))}
                </Text>
              </View>
            ))}

            {scan.status !== "confirmed" ? (
              <PrimaryButton
                title="Confirm & Save Meal"
                loading={saving}
                onPress={() => void handleConfirm()}
              />
            ) : (
              <AlertBox tone="success" message="Meal confirmed and saved to your nutrition log." />
            )}
          </Card>

          <Modal visible={searchIdx !== null} animationType="slide" onRequestClose={() => setSearchIdx(null)}>
            <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
              <View style={{ flex: 1, padding: 18, gap: 12 }}>
                <Text style={{ fontSize: 18, fontWeight: "700", color: colors.text }}>Select Verified Food</Text>
                <TextInput
                  placeholder="Search food database..."
                  placeholderTextColor={colors.muted}
                  value={foodQuery}
                  onChangeText={(q) => void searchFoodCatalog(q)}
                  style={{
                    minHeight: 44,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.border,
                    paddingHorizontal: 12,
                    color: colors.text,
                    backgroundColor: colors.surface,
                  }}
                />
                <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
                  {foodOptions.map((f) => (
                    <Pressable
                      key={f.id}
                      onPress={() => {
                        if (searchIdx === null) return;
                        const next = [...items];
                        next[searchIdx] = {
                          ...next[searchIdx],
                          food_id: f.id,
                          matched_food_name: f.name,
                          detected_name: f.name,
                        };
                        setSearchIdx(null);
                        void applyItemCorrections(next);
                      }}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        backgroundColor: colors.surface,
                        borderWidth: 1,
                        borderColor: colors.border,
                      }}
                    >
                      <Text style={{ fontWeight: "700", fontSize: 14, color: colors.text }}>{f.name}</Text>
                      <Text style={{ fontSize: 11, color: colors.muted }}>
                        {f.category_name} · {formatNutrientValue(f.macronutrients_per_100g?.calories, "kcal/100g", 0)}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
                <PrimaryButton title="Close" variant="outline" onPress={() => setSearchIdx(null)} />
              </View>
            </SafeAreaView>
          </Modal>
        </>
      )}
    </ScreenContainer>
  );
}
