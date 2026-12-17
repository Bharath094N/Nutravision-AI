import { CameraView, useCameraPermissions } from "expo-camera";
import { useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import { Activity, Camera, ShieldAlert } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import type { FormAnalysisResponse } from "@/types/api";
import {
  AlertBox,
  BadgePill,
  Card,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

const EXERCISE_OPTIONS = [
  { key: "squats", label: "Squats" },
  { key: "push_ups", label: "Push-Ups" },
  { key: "planks", label: "Planks" },
  { key: "lunges", label: "Lunges" },
  { key: "bicep_curls", label: "Bicep Curls" },
  { key: "shoulder_press", label: "Shoulder Press" },
];

function buildSampleLandmarks(exKey: string, preset: "good" | "adjust" | "low_conf") {
  const vis = preset === "low_conf" ? 0.35 : 0.92;
  if (exKey === "push_ups" || exKey === "planks") {
    return {
      left_shoulder: { x: 0.3, y: 0.42, visibility: vis },
      left_elbow: { x: 0.32, y: 0.56, visibility: vis },
      left_wrist: { x: 0.32, y: 0.7, visibility: vis },
      left_hip: { x: 0.55, y: preset === "adjust" ? 0.65 : 0.48, visibility: vis },
      left_ankle: { x: 0.82, y: 0.54, visibility: vis },
    };
  }
  if (exKey === "bicep_curls" || exKey === "shoulder_press") {
    return {
      left_shoulder: { x: 0.46, y: 0.32, visibility: vis },
      left_elbow: { x: preset === "adjust" ? 0.62 : 0.47, y: 0.5, visibility: vis },
      left_wrist: { x: 0.48, y: exKey === "shoulder_press" ? 0.18 : 0.36, visibility: vis },
      left_hip: { x: preset === "adjust" ? 0.34 : 0.46, y: 0.62, visibility: vis },
    };
  }
  return {
    left_shoulder: { x: preset === "adjust" ? 0.32 : 0.47, y: 0.3, visibility: vis },
    left_hip: { x: 0.52, y: 0.56, visibility: vis },
    left_knee: { x: 0.36, y: 0.58, visibility: vis },
    left_ankle: { x: 0.5, y: 0.86, visibility: vis },
  };
}

export default function AIFormCoachScreen() {
  const { exercise } = useLocalSearchParams<{ exercise?: string }>();
  const initial = (Array.isArray(exercise) ? exercise[0] : exercise || "squats")
    .toLowerCase()
    .replace(/[-\s]+/g, "_");
  const colors = useThemeStore((s) => s.colors);
  const [permission, requestPermission] = useCameraPermissions();

  const [selectedEx, setSelectedEx] = useState(
    EXERCISE_OPTIONS.some((o) => o.key === initial) ? initial : "squats"
  );
  const [cameraActive, setCameraActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FormAnalysisResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleToggleCamera = async () => {
    setError(null);
    if (cameraActive) {
      setCameraActive(false);
      return;
    }
    if (!permission?.granted) {
      const next = await requestPermission();
      if (!next.granted) {
        setError("Camera access is optional and remains disabled. Grant camera permission in OS settings to enable live view.");
        return;
      }
    }
    setCameraActive(true);
  };

  const evaluatePoseCheckpoint = async (preset: "good" | "adjust" | "low_conf") => {
    setError(null);
    setBusy(true);
    try {
      const landmarks = buildSampleLandmarks(selectedEx, preset);
      const res = await apiRequest<FormAnalysisResponse>("/fitness/form-analysis", {
        method: "POST",
        data: {
          exercise_key: selectedEx,
          landmarks,
          min_confidence: 0.55,
        },
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not run form evaluation.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer>
      <AlertBox
        tone="warning"
        title="Privacy & Clinical Limitations Notice"
        message="AI Form Coach analyzes joint angle estimates in-memory and never saves raw workout video. Cues are approximate general fitness guidance — not medical diagnosis or guaranteed injury prevention."
      />

      <Card style={{ gap: 10 }}>
        <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Select Exercise Rule Set</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {EXERCISE_OPTIONS.map((opt) => (
            <Pressable
              key={opt.key}
              onPress={() => setSelectedEx(opt.key)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 7,
                borderRadius: 10,
                backgroundColor: selectedEx === opt.key ? colors.emerald : colors.surfaceAlt,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "700", color: selectedEx === opt.key ? "#fff" : colors.text }}>
                {opt.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </Card>

      {/* Camera Consent & Live Preview */}
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Camera size={17} color={colors.emerald} />
            <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Live Camera Feed (Optional)</Text>
          </View>
          <BadgePill label={cameraActive ? "Active" : "Off"} tone={cameraActive ? "emerald" : "slate"} />
        </View>

        {cameraActive && permission?.granted ? (
          <View style={{ height: 260, borderRadius: 14, overflow: "hidden" }}>
            <CameraView style={{ flex: 1 }} facing="front" />
          </View>
        ) : (
          <View
            style={{
              height: 120,
              borderRadius: 14,
              backgroundColor: colors.surfaceAlt,
              alignItems: "center",
              justifyContent: "center",
              padding: 12,
            }}
          >
            <ShieldAlert size={24} color={colors.muted} />
            <Text style={{ fontSize: 12, color: colors.muted, textAlign: "center", marginTop: 6 }}>
              Camera stays off until you explicitly start it. You can stop analysis anytime.
            </Text>
          </View>
        )}

        <PrimaryButton
          title={cameraActive ? "Stop Camera Feed" : "Enable Camera & Start Form Coach"}
          variant={cameraActive ? "danger" : "primary"}
          onPress={() => void handleToggleCamera()}
        />
      </Card>

      {/* Biomechanical Landmark Evaluation Controls */}
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Activity size={17} color={colors.sky} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
            Movement Phase & Confidence Evaluation
          </Text>
        </View>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          Evaluate how `/api/v1/fitness/form-analysis` checks joint angles, alignment score, and lighting/visibility confidence:
        </Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <View style={{ flex: 1 }}>
            <PrimaryButton
              title="Neutral Check"
              variant="secondary"
              loading={busy}
              onPress={() => void evaluatePoseCheckpoint("good")}
            />
          </View>
          <View style={{ flex: 1 }}>
            <PrimaryButton
              title="Form Drift"
              variant="outline"
              loading={busy}
              onPress={() => void evaluatePoseCheckpoint("adjust")}
            />
          </View>
        </View>
        <PrimaryButton
          title="Test Low-Confidence Handling"
          variant="outline"
          loading={busy}
          onPress={() => void evaluatePoseCheckpoint("low_conf")}
        />
      </Card>

      {error ? <AlertBox tone="error" message={error} /> : null}

      {result ? (
        <Card style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ fontSize: 15, fontWeight: "800", color: colors.text }}>
              Analysis ({result.phase.replace("_", " ")})
            </Text>
            <BadgePill
              label={
                result.status === "good"
                  ? `Good · ${Math.round(result.confidence * 100)}% conf`
                  : result.status === "low_confidence"
                  ? "Low Confidence"
                  : `Adjust · ${result.alignment_score ?? "—"}/100`
              }
              tone={result.status === "good" ? "emerald" : result.status === "low_confidence" ? "rose" : "amber"}
            />
          </View>

          {Object.keys(result.joint_angles || {}).length > 0 && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {Object.entries(result.joint_angles).map(([k, v]) => (
                <BadgePill key={k} label={`${k.replace(/_/g, " ")}: ${v}°`} tone="sky" />
              ))}
            </View>
          )}

          {result.warnings.map((w, i) => (
            <AlertBox key={i} tone="warning" message={w} />
          ))}

          {result.cues.map((cue, idx) => (
            <Text key={idx} style={{ fontSize: 13, color: colors.text }}>
              • {cue}
            </Text>
          ))}
          <Text style={{ fontSize: 11, color: colors.muted }}>{result.limitations_notice}</Text>
        </Card>
      ) : null}
    </ScreenContainer>
  );
}
