import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import { Barcode, Camera, ImagePlus, RotateCcw, Sparkles, X } from "lucide-react-native";
import { Image, Pressable, Text, TextInput, View } from "react-native";
import { apiRequest, ApiClientError, compressFoodImage, uploadMultipartScan } from "@/services/api";
import { useOfflineStore } from "@/store/offlineStore";
import { useThemeStore } from "@/store/themeStore";
import type { ScanMode } from "@/types/api";
import {
  AlertBox,
  BadgePill,
  Card,
  PrimaryButton,
  ProgressBar,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

const MODES: Array<{ id: ScanMode; label: string }> = [
  { id: "smart_plate", label: "Smart Plate" },
  { id: "quick", label: "Quick" },
  { id: "deep_nutrition", label: "Deep Nutrition" },
  { id: "restaurant", label: "Restaurant" },
  { id: "packaged", label: "Packaged" },
  { id: "multi_angle", label: "Multi-Angle" },
  { id: "comparison", label: "Compare" },
  { id: "food_label", label: "Label OCR" },
];

export default function ScannerScreen() {
  const router = useRouter();
  const colors = useThemeStore((s) => s.colors);
  const isOnline = useOfflineStore((s) => s.isOnline);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [barcodeMode, setBarcodeMode] = useState(false);
  const [barcodeProduct, setBarcodeProduct] = useState<{ name: string; barcode: string } | null>(null);
  const [stagedUris, setStagedUris] = useState<string[]>([]);
  const [scanMode, setScanMode] = useState<ScanMode>("smart_plate");
  const [mealType, setMealType] = useState<"breakfast" | "lunch" | "dinner" | "snacks">("lunch");
  const [hintText, setHintText] = useState("");
  const [uploadPct, setUploadPct] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [recentScans, setRecentScans] = useState<
    Array<{ id: string; meal_name_guess: string | null; status: string; scan_mode?: string; overall_confidence: number }>
  >([]);

  const loadHistory = async () => {
    try {
      const res = await apiRequest<{ items: typeof recentScans }>("/scans/history");
      setRecentScans(res.items || []);
    } catch {
      // ignore offline
    }
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  const openCamera = async (asBarcode = false) => {
    setErrorMsg(null);
    if (!permission?.granted) {
      const req = await requestPermission();
      if (!req.granted) {
        setErrorMsg("Camera permission denied. Enable camera permission in device settings or choose a photo from gallery.");
        return;
      }
    }
    setBarcodeMode(asBarcode);
    setCameraOpen(true);
  };

  const capturePhoto = async () => {
    if (!cameraRef.current) return;
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.85 });
      if (photo?.uri) {
        setStagedUris((prev) => [...prev, photo.uri].slice(0, 4));
        setCameraOpen(false);
      }
    } catch {
      setErrorMsg("Could not capture camera image. Please try again or upload from gallery.");
    }
  };

  const pickFromGallery = async () => {
    setErrorMsg(null);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setErrorMsg("Gallery permission denied. Please grant photo access or use live camera capture.");
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: scanMode === "multi_angle" || scanMode === "comparison",
        selectionLimit: 4,
        quality: 0.85,
      });
      if (!res.canceled && res.assets?.length) {
        const picked = res.assets.map((a) => a.uri);
        setStagedUris((prev) => [...prev, ...picked].slice(0, 4));
      }
    } catch {
      setErrorMsg("Failed to open image picker.");
    }
  };

  const handleBarcodeScanned = async ({ data }: { data: string }) => {
    if (!barcodeMode || !data) return;
    setCameraOpen(false);
    setBarcodeMode(false);
    try {
      const res = await apiRequest<{ product: { product_name?: string; name?: string; barcode?: string } }>(
        `/foods/barcode/${encodeURIComponent(data)}`
      );
      setBarcodeProduct({
        name: res.product?.product_name || res.product?.name || `Barcode ${data}`,
        barcode: data,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.detail
          : `No nutrition entry found for barcode ${data}. Try scanning the nutrition label instead.`
      );
    }
  };

  const handleAnalyze = async () => {
    if (!isOnline) {
      setErrorMsg("Food AI scanning requires an internet connection to analyze images on the secure backend.");
      return;
    }
    if (stagedUris.length === 0) {
      setErrorMsg("Capture or choose at least one meal photograph first.");
      return;
    }
    setSubmitting(true);
    setUploadPct(0);
    setErrorMsg(null);
    abortRef.current = new AbortController();

    try {
      const fd = new FormData();
      for (let i = 0; i < stagedUris.length; i++) {
        const compressed = await compressFoodImage(stagedUris[i]);
        fd.append("files", {
          uri: compressed.uri,
          name: compressed.name,
          type: compressed.type,
        } as unknown as Blob);
      }
      fd.append("meal_type", mealType);
      fd.append("scan_mode", scanMode);
      if (hintText.trim()) fd.append("hint_text", hintText.trim());

      const res = await uploadMultipartScan<{ scan_id: string }>(
        "/scans/upload-and-analyze",
        fd,
        (pct) => setUploadPct(pct),
        abortRef.current.signal
      );
      setStagedUris([]);
      await loadHistory();
      router.push(`/scan/analysis/${res.scan_id}`);
    } catch (err) {
      if ((err as { name?: string })?.name === "CanceledError") {
        setErrorMsg("Upload cancelled.");
      } else {
        setErrorMsg(err instanceof ApiClientError ? err.detail : "AI scan failed. Please check lighting and retry.");
      }
    } finally {
      setSubmitting(false);
      abortRef.current = null;
    }
  };

  return (
    <ScreenContainer>
      {errorMsg ? <AlertBox tone="error" message={errorMsg} /> : null}
      {barcodeProduct ? (
        <AlertBox
          tone="success"
          title={`Barcode Matched (${barcodeProduct.barcode})`}
          message={`Product: ${barcodeProduct.name}. Open Food Search to adjust grams & log.`}
        />
      ) : null}

      {/* Live Camera Overlay */}
      {cameraOpen ? (
        <Card style={{ padding: 0, overflow: "hidden" }}>
          <CameraView
            ref={cameraRef}
            style={{ width: "100%", height: 340 }}
            facing="back"
            onBarcodeScanned={barcodeMode ? handleBarcodeScanned : undefined}
          />
          <View style={{ padding: 14, flexDirection: "row", gap: 10 }}>
            {!barcodeMode && (
              <View style={{ flex: 1 }}>
                <PrimaryButton title="Capture Photo" onPress={() => void capturePhoto()} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <PrimaryButton
                title="Close Camera"
                variant="outline"
                onPress={() => {
                  setCameraOpen(false);
                  setBarcodeMode(false);
                }}
              />
            </View>
          </View>
        </Card>
      ) : null}

      <Card style={{ gap: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Sparkles size={18} color={colors.emerald} />
          <Text style={{ fontSize: 16, fontWeight: "700", color: colors.text }}>Multimodal AI Food Scanner</Text>
        </View>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          All image analysis, multi-dish segmentation, DB matching, and 38-nutrient scaling run securely on your FastAPI backend.
        </Text>

        {/* 8 Scan Modes */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {MODES.map((m) => (
            <Pressable
              key={m.id}
              onPress={() => setScanMode(m.id)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: scanMode === m.id ? colors.emerald : colors.border,
                backgroundColor: scanMode === m.id ? colors.emeraldLight : colors.surface,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: scanMode === m.id ? colors.emeraldText : colors.text }}>
                {m.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {/* Action Buttons */}
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable
            onPress={() => void openCamera(false)}
            style={{
              flex: 1,
              minHeight: 44,
              borderRadius: 12,
              backgroundColor: colors.emerald,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <Camera size={16} color="#ffffff" />
            <Text style={{ color: "#ffffff", fontWeight: "700", fontSize: 13 }}>Camera</Text>
          </Pressable>
          <Pressable
            onPress={() => void pickFromGallery()}
            style={{
              flex: 1,
              minHeight: 44,
              borderRadius: 12,
              backgroundColor: colors.surfaceAlt,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <ImagePlus size={16} color={colors.emerald} />
            <Text style={{ color: colors.emeraldText, fontWeight: "700", fontSize: 13 }}>Gallery (1–4)</Text>
          </Pressable>
          <Pressable
            onPress={() => void openCamera(true)}
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Barcode size={18} color={colors.text} />
          </Pressable>
        </View>

        {/* Previews & Retake */}
        {stagedUris.length > 0 && (
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {stagedUris.map((uri, idx) => (
                <View key={`${uri}-${idx}`} style={{ position: "relative" }}>
                  <Image source={{ uri }} style={{ width: 92, height: 92, borderRadius: 12 }} />
                  <Pressable
                    onPress={() => setStagedUris((prev) => prev.filter((_, i) => i !== idx))}
                    style={{
                      position: "absolute",
                      top: -6,
                      right: -6,
                      backgroundColor: colors.rose,
                      borderRadius: 12,
                      padding: 4,
                    }}
                  >
                    <X size={12} color="#ffffff" />
                  </Pressable>
                </View>
              ))}
            </View>
            <Pressable
              onPress={() => {
                setStagedUris([]);
                void openCamera(false);
              }}
              style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
            >
              <RotateCcw size={14} color={colors.emerald} />
              <Text style={{ fontSize: 12, fontWeight: "600", color: colors.emerald }}>Retake photo</Text>
            </Pressable>
          </View>
        )}

        {/* Meal Slot + Hint */}
        <View style={{ flexDirection: "row", gap: 6 }}>
          {(["breakfast", "lunch", "dinner", "snacks"] as const).map((slot) => (
            <Pressable
              key={slot}
              onPress={() => setMealType(slot)}
              style={{
                flex: 1,
                paddingVertical: 8,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: mealType === slot ? colors.emerald : colors.border,
                backgroundColor: mealType === slot ? colors.emeraldLight : colors.surface,
                alignItems: "center",
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", textTransform: "capitalize", color: mealType === slot ? colors.emeraldText : colors.text }}>
                {slot}
              </Text>
            </Pressable>
          ))}
        </View>

        <TextInput
          placeholder="Optional dish context (e.g., 2 rotis and yellow dal)"
          placeholderTextColor={colors.muted}
          value={hintText}
          onChangeText={setHintText}
          style={{
            minHeight: 42,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
            paddingHorizontal: 12,
            fontSize: 13,
            color: colors.text,
          }}
        />

        {submitting && (
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 12, color: colors.emeraldText, fontWeight: "600" }}>
              Uploading & Running AI Recognition... ({uploadPct}%)
            </Text>
            <ProgressBar value={uploadPct} max={100} />
            <PrimaryButton title="Cancel Upload" variant="outline" onPress={() => abortRef.current?.abort()} />
          </View>
        )}

        <PrimaryButton
          title="Analyze Food & Calculate Nutrition"
          loading={submitting}
          disabled={!stagedUris.length || submitting}
          onPress={() => void handleAnalyze()}
        />
      </Card>

      {/* Recent Scans */}
      <Card style={{ gap: 10 }}>
        <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Recent Scans</Text>
        {recentScans.length === 0 ? (
          <Text style={{ fontSize: 12, color: colors.muted }}>No previous scans yet.</Text>
        ) : (
          recentScans.slice(0, 8).map((s) => (
            <Pressable
              key={s.id}
              onPress={() => router.push(`/scan/analysis/${s.id}`)}
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                borderTopWidth: 1,
                borderTopColor: colors.border,
                paddingTop: 10,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>
                  {s.meal_name_guess || `Scan ${s.id.slice(-6)}`}
                </Text>
                <Text style={{ fontSize: 11, color: colors.muted }}>
                  {(s.scan_mode || "smart_plate").replace(/_/g, " ")} · {Math.round((s.overall_confidence || 0) * 100)}% conf
                </Text>
              </View>
              <BadgePill label={s.status} tone={s.status === "confirmed" ? "emerald" : "amber"} />
            </Pressable>
          ))
        )}
      </Card>
    </ScreenContainer>
  );
}
