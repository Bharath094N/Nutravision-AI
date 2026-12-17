"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Box, Search, Video } from "lucide-react";
import { apiRequest, ApiError, getFitnessMediaUrl } from "@/lib/api";
import { UserShell } from "@/components/UserShell";
import { HumanoidTrainer3D, type HumanoidAnimationMeta } from "@/components/HumanoidTrainer3D";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface ExerciseDoc {
  id: string;
  name: string;
  category: string;
  muscle_groups: string[];
  difficulty: string;
  equipment: string;
  instructions: string[];
  posture_cues: string[];
  breathing_guidance: string;
  common_mistakes: string[];
  safety_tips: string[];
  animation_clip_key: string;
  animation?: HumanoidAnimationMeta;
}

export default function Trainer3DPage() {
  const [exercises, setExercises] = useState<ExerciseDoc[]>([]);
  const [selected, setSelected] = useState<ExerciseDoc | null>(null);
  const [query, setQuery] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const initialSelectedRef = useRef(false);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set("q", query.trim());
        if (difficulty) params.set("difficulty", difficulty);
        const res = await apiRequest<{ items: ExerciseDoc[] }>(`/fitness/exercises?${params.toString()}`);
        setExercises(res.items || []);
        if (!initialSelectedRef.current && res.items?.length) {
          initialSelectedRef.current = true;
          setSelected(res.items[0]);
        }
      } catch (err) {
        setLoadError(err instanceof ApiError ? err.detail : "Could not load exercise library.");
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [query, difficulty]);

  const customGlb = selected?.animation?.model_media_id
    ? getFitnessMediaUrl(selected.animation.model_media_id)
    : null;

  return (
    <UserShell
      title="Interactive 3D Humanoid Trainer"
      subtitle="Rotate 360°, switch Front/Side/3-4 angles, slow down speed, and inspect highlighted target muscles"
      actions={
        selected ? (
          <Link href={`/form-coach?exercise=${selected.animation_clip_key}&name=${encodeURIComponent(selected.name)}`}>
            <Button size="sm">
              <Video className="h-4 w-4" />
              Practice With AI Form Coach
            </Button>
          </Link>
        ) : undefined
      }
    >
      {loadError && <Alert tone="error" className="mb-4">{loadError}</Alert>}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Library List */}
        <div className="lg:col-span-4 space-y-3">
          <Card>
            <CardContent className="p-3 space-y-2">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                <Input
                  placeholder="Search exercise or muscle..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-9"
                />
              </div>
              <Select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                <option value="">All Difficulty Levels</option>
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
              </Select>
            </CardContent>
          </Card>

          <div className="max-h-[540px] overflow-y-auto space-y-2 pr-1">
            {loading && !exercises.length ? (
              <div className="h-32 rounded-xl bg-white dark:bg-slate-900 animate-pulse" />
            ) : (
              exercises.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => setSelected(ex)}
                  className={`w-full text-left rounded-xl border p-3.5 transition cursor-pointer ${
                    selected?.id === ex.id
                      ? "border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40 ring-1 ring-emerald-500"
                      : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900 dark:text-white">{ex.name}</span>
                    <Badge tone="slate">{ex.difficulty}</Badge>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{ex.muscle_groups.join(" · ")}</p>
                </button>
              ))
            )}
          </div>
        </div>

        {/* 3D Viewport + Exercise Biomechanics */}
        <div className="lg:col-span-8 space-y-5">
          {selected ? (
            <>
              <HumanoidTrainer3D
                clipKey={selected.animation_clip_key}
                exerciseName={selected.name}
                muscleGroups={selected.muscle_groups}
                animation={selected.animation}
                customGlbUrl={customGlb}
                heightClass="h-[400px] sm:h-[460px]"
              />

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Box className="h-4 w-4 text-emerald-600" />
                    {selected.name} — Form & Coaching Notes
                  </CardTitle>
                  <CardDescription>
                    Category: {selected.category} · Equipment: {selected.equipment}
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2 text-xs">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white mb-1">Execution Steps</p>
                    <ol className="list-decimal pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                      {selected.instructions.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ol>
                  </div>
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white mb-1">Posture, Breathing & Safety</p>
                    <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                      {selected.posture_cues.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                      {selected.common_mistakes.map((m, i) => (
                        <li key={`cm-${i}`} className="text-rose-700 dark:text-rose-400">Avoid: {m}</li>
                      ))}
                    </ul>
                  </div>
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="py-16 text-center text-sm text-slate-500">
                Select an exercise on the left to load its 3D demonstration.
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </UserShell>
  );
}
