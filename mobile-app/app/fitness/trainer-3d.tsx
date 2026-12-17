import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Box } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import type { ExerciseDoc } from "@/types/api";
import { BadgePill, Card, InputField, ScreenContainer } from "@/components/ui/ThemePrimitives";
import { HumanoidTrainer3DMobile } from "@/components/HumanoidTrainer3DMobile";

const FALLBACK_CLIPS: ExerciseDoc[] = [
  {
    id: "squats",
    name: "Bodyweight Squats",
    category: "Legs",
    muscle_groups: ["quads", "glutes", "core"],
    difficulty: "beginner",
    equipment: "Bodyweight",
    instructions: [
      "Stand shoulder-width apart with toes turned slightly out.",
      "Lower hips back and down until thighs approach parallel.",
      "Drive evenly through mid-foot to stand upright.",
    ],
    posture_cues: ["Keep chest proud", "Track knees cleanly over toes"],
    breathing_guidance: "Inhale on the descent, exhale forcefully on the stand.",
    common_mistakes: ["Knees caving inward", "Rounding lower back at the bottom"],
    safety_tips: ["Stop before lower-back rounding occurs"],
    animation_clip_key: "squats",
    animation: { clip_key: "squats", source_type: "procedural_rig", status: "active" },
  },
  {
    id: "push_ups",
    name: "Push-Ups",
    category: "Chest",
    muscle_groups: ["chest", "triceps", "shoulders"],
    difficulty: "beginner",
    equipment: "Bodyweight",
    instructions: [
      "Place palms slightly wider than shoulders in a firm high plank.",
      "Lower your chest smoothly with elbows around 45 degrees.",
      "Press evenly back to full extension.",
    ],
    posture_cues: ["Keep glutes and core engaged in a straight line"],
    breathing_guidance: "Inhale lowering down, exhale pushing upward.",
    common_mistakes: ["Hips sagging below shoulder-ankle line"],
    safety_tips: ["Use elevated incline push-ups if wrists feel strained"],
    animation_clip_key: "push_ups",
    animation: { clip_key: "push_ups", source_type: "procedural_rig", status: "active" },
  },
  {
    id: "planks",
    name: "Forearm Plank",
    category: "Core",
    muscle_groups: ["core", "abs", "shoulders"],
    difficulty: "beginner",
    equipment: "Mat",
    instructions: [
      "Stack elbows directly beneath your shoulders.",
      "Hold hips level with shoulders and ankles without sagging.",
    ],
    posture_cues: ["Draw ribs gently down", "Look toward the floor to keep neck neutral"],
    breathing_guidance: "Breathe steadily through the nose without breath holding.",
    common_mistakes: ["Pike hips high", "Lower-back arch"],
    safety_tips: ["End set cleanly once trunk stability fades"],
    animation_clip_key: "planks",
    animation: { clip_key: "planks", source_type: "procedural_rig", status: "active" },
  },
  {
    id: "lunges",
    name: "Forward Lunges",
    category: "Legs",
    muscle_groups: ["quads", "glutes"],
    difficulty: "beginner",
    equipment: "Bodyweight",
    instructions: [
      "Step forward with control and bend both knees gently toward 90 degrees.",
      "Push off the front foot back to tall standing.",
    ],
    posture_cues: ["Keep torso upright", "Avoid trailing knee slamming the floor"],
    breathing_guidance: "Inhale stepping forward, exhale driving back.",
    common_mistakes: ["Front knee collapsing inward"],
    safety_tips: ["Hold light support if balancing initially"],
    animation_clip_key: "lunges",
    animation: { clip_key: "lunges", source_type: "procedural_rig", status: "active" },
  },
];

export default function Trainer3DScreen() {
  const colors = useThemeStore((s) => s.colors);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<ExerciseDoc | null>(null);

  const exQuery = useQuery({
    queryKey: ["fitness-exercises-3d", search],
    queryFn: () =>
      apiRequest<{ items: ExerciseDoc[] }>(
        `/fitness/exercises?limit=40${search.trim() ? `&q=${encodeURIComponent(search.trim())}` : ""}`
      ),
  });

  const list = exQuery.data?.items?.length ? exQuery.data.items : FALLBACK_CLIPS;
  const active = selected || list[0];

  return (
    <ScreenContainer>
      <HumanoidTrainer3DMobile
        clipKey={active.animation_clip_key}
        exerciseName={active.name}
        muscleGroups={active.muscle_groups}
        animation={active.animation}
        height={295}
      />

      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ fontSize: 16, fontWeight: "800", color: colors.text, flex: 1 }}>{active.name}</Text>
          <BadgePill label={active.difficulty} />
        </View>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          Muscles: {active.muscle_groups.join(", ")} · Equipment: {active.equipment}
        </Text>
        <Text style={{ fontSize: 12, color: colors.emeraldText }}>
          Posture: {active.posture_cues.join(" · ") || "Controlled joint alignment"}
        </Text>
        <Text style={{ fontSize: 12, color: colors.sky }}>Breathing: {active.breathing_guidance}</Text>
        {active.instructions.map((s, idx) => (
          <Text key={idx} style={{ fontSize: 12, color: colors.text }}>
            {idx + 1}. {s}
          </Text>
        ))}
        {active.common_mistakes?.length ? (
          <Text style={{ fontSize: 11, color: colors.amber }}>
            Common Mistakes: {active.common_mistakes.join(" · ")}
          </Text>
        ) : null}
      </Card>

      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Box size={17} color={colors.emerald} />
          <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>Choose Exercise Animation</Text>
        </View>
        <InputField
          label="Search Exercises"
          placeholder="Squats, push-ups, plank, lunges, bicep curls..."
          value={search}
          onChangeText={setSearch}
        />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {list.map((ex) => {
            const isSel = active.id === ex.id;
            return (
              <Pressable
                key={ex.id}
                onPress={() => setSelected(ex)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderRadius: 10,
                  backgroundColor: isSel ? colors.emerald : colors.surfaceAlt,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", color: isSel ? "#fff" : colors.text }}>
                  {ex.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Card>
    </ScreenContainer>
  );
}
