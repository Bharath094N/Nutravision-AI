"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Plus, Search, Trash2, UploadCloud } from "lucide-react";
import { adminApiRequest, ApiError, getAdminWorkoutMediaContentUrl } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { HumanoidTrainer3D } from "@/components/HumanoidTrainer3D";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
} from "@/components/ui/primitives";

interface ExerciseDoc {
  id: string;
  name: string;
  category: string;
  muscle_groups: string[];
  difficulty: "beginner" | "intermediate" | "advanced";
  equipment: string;
  instructions: string[];
  posture_cues: string[];
  breathing_guidance: string;
  common_mistakes: string[];
  safety_tips: string[];
  animation_clip_key: string;
  media_ids: string[];
  calories_per_10_min: number;
  is_published: boolean;
}

const CLIP_OPTIONS = [
  "push_ups",
  "squats",
  "lunges",
  "planks",
  "jumping_jacks",
  "burpees",
  "bicep_curls",
  "shoulder_press",
  "bench_press",
  "crunches",
  "mountain_climbers",
  "deadlifts",
  "stretching",
  "yoga_recovery",
];

export default function AdminExercisesPage() {
  const [exercises, setExercises] = useState<ExerciseDoc[]>([]);
  const [q, setQ] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [previewClip, setPreviewClip] = useState("squats");
  const [previewMuscles, setPreviewMuscles] = useState<string[]>(["Quadriceps", "Glutes"]);

  // Form state
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Legs & Glutes");
  const [musclesText, setMusclesText] = useState("Quadriceps, Glutes");
  const [difficulty, setDifficulty] = useState<"beginner" | "intermediate" | "advanced">("beginner");
  const [equipment, setEquipment] = useState("bodyweight");
  const [clipKey, setClipKey] = useState("squats");
  const [instructionsText, setInstructionsText] = useState("Maintain upright spine.\nLower under control.");
  const [postureText, setPostureText] = useState("Brace core evenly.");
  const [breathing, setBreathing] = useState("Inhale on descent, exhale on drive.");
  const [mistakesText, setMistakesText] = useState("Rushing repetitions");
  const [safetyText, setSafetyText] = useState("Stop if sharp joint discomfort occurs.");
  const [calories10m, setCalories10m] = useState(65);
  const [published, setPublished] = useState(true);

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mediaUploading, setMediaUploading] = useState(false);

  const load = useCallback(async () => {
    const res = await adminApiRequest<{ items: ExerciseDoc[] }>(`/admin/exercises?q=${encodeURIComponent(q)}`);
    setExercises(res.items || []);
  }, [q]);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setCategory("Chest & Push");
    setMusclesText("Chest, Triceps");
    setDifficulty("beginner");
    setEquipment("bodyweight");
    setClipKey("push_ups");
    setInstructionsText("Keep body straight.\nLower chest smoothly.");
    setPostureText("Keep neutral neck.");
    setBreathing("Inhale descending, exhale pressing.");
    setMistakesText("Hip sag");
    setSafetyText("Elevate hands if wrists feel strained.");
    setCalories10m(65);
    setPublished(true);
  };

  const selectForEdit = (ex: ExerciseDoc) => {
    setEditingId(ex.id);
    setName(ex.name);
    setCategory(ex.category);
    setMusclesText((ex.muscle_groups || []).join(", "));
    setDifficulty(ex.difficulty);
    setEquipment(ex.equipment);
    setClipKey(ex.animation_clip_key);
    setPreviewClip(ex.animation_clip_key);
    setPreviewMuscles(ex.muscle_groups || []);
    setInstructionsText((ex.instructions || []).join("\n"));
    setPostureText((ex.posture_cues || []).join("\n"));
    setBreathing(ex.breathing_guidance || "");
    setMistakesText((ex.common_mistakes || []).join("\n"));
    setSafetyText((ex.safety_tips || []).join("\n"));
    setCalories10m(ex.calories_per_10_min || 65);
    setPublished(ex.is_published);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    const payload = {
      name,
      category,
      muscle_groups: musclesText.split(",").map((s) => s.trim()).filter(Boolean),
      difficulty,
      equipment,
      instructions: instructionsText.split("\n").map((s) => s.trim()).filter(Boolean),
      posture_cues: postureText.split("\n").map((s) => s.trim()).filter(Boolean),
      breathing_guidance: breathing,
      common_mistakes: mistakesText.split("\n").map((s) => s.trim()).filter(Boolean),
      safety_tips: safetyText.split("\n").map((s) => s.trim()).filter(Boolean),
      animation_clip_key: clipKey,
      calories_per_10_min: Number(calories10m) || 65,
      is_published: published,
    };

    try {
      if (editingId) {
        await adminApiRequest(`/admin/exercises/${editingId}`, { method: "PUT", body: JSON.stringify(payload) });
        setMsg(`Updated exercise '${name}'.`);
      } else {
        const res = await adminApiRequest<{ exercise: ExerciseDoc }>("/admin/exercises", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setEditingId(res.exercise.id);
        setMsg(`Created exercise '${name}'.`);
      }
      setPreviewClip(clipKey);
      setPreviewMuscles(payload.muscle_groups);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Could not save exercise.");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await adminApiRequest(`/admin/exercises/${id}`, { method: "DELETE" });
      if (editingId === id) resetForm();
      setMsg("Exercise deleted.");
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Delete failed.");
    }
  };

  const handleMediaUpload = async (exerciseId: string, file: File) => {
    setMediaUploading(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("exercise_id", exerciseId);
      fd.append("title", file.name);
      await adminApiRequest("/admin/exercise-media", { method: "POST", body: fd });
      setMsg(`Uploaded ${file.name} and linked to exercise.`);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Media upload failed.");
    } finally {
      setMediaUploading(false);
    }
  };

  return (
    <AdminShell
      title="Exercise Library Management"
      subtitle="Create exercises, upload reference images/videos/GLB files, and link 3D humanoid motion clips"
      actions={
        <Button size="sm" variant="outline" onClick={resetForm}>
          <Plus className="h-4 w-4" /> New Exercise
        </Button>
      }
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Form + Live 3D Preview */}
        <div className="lg:col-span-7 space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>{editingId ? "Edit Exercise" : "Create New Exercise"}</CardTitle>
              <CardDescription>All changes immediately power the User Portal and Weekly Workout Planner</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSave} className="space-y-3 text-xs">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Exercise Name</label>
                    <Input value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g., Goblet Squat" />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Category</label>
                    <Input value={category} onChange={(e) => setCategory(e.target.value)} required />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Target Muscles (comma-separated)</label>
                    <Input value={musclesText} onChange={(e) => setMusclesText(e.target.value)} required />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Equipment</label>
                    <Input value={equipment} onChange={(e) => setEquipment(e.target.value)} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Difficulty</label>
                    <Select value={difficulty} onChange={(e) => setDifficulty(e.target.value as ExerciseDoc["difficulty"])}>
                      <option value="beginner">Beginner</option>
                      <option value="intermediate">Intermediate</option>
                      <option value="advanced">Advanced</option>
                    </Select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">3D Humanoid Clip</label>
                    <Select
                      value={clipKey}
                      onChange={(e) => {
                        setClipKey(e.target.value);
                        setPreviewClip(e.target.value);
                      }}
                    >
                      {CLIP_OPTIONS.map((c) => (
                        <option key={c} value={c}>{c.replace(/_/g, " ")}</option>
                      ))}
                    </Select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Instructions (one per line)</label>
                    <textarea
                      rows={3}
                      className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                      value={instructionsText}
                      onChange={(e) => setInstructionsText(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Posture Cues (one per line)</label>
                    <textarea
                      rows={3}
                      className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                      value={postureText}
                      onChange={(e) => setPostureText(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Common Mistakes (one per line)</label>
                    <textarea
                      rows={2}
                      className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                      value={mistakesText}
                      onChange={(e) => setMistakesText(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Safety Tips (one per line)</label>
                    <textarea
                      rows={2}
                      className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                      value={safetyText}
                      onChange={(e) => setSafetyText(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 items-center">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Breathing Guidance</label>
                    <Input value={breathing} onChange={(e) => setBreathing(e.target.value)} />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Calories Burned / 10 min (est.)</label>
                    <Input type="number" value={calories10m} onChange={(e) => setCalories10m(Number(e.target.value))} />
                  </div>
                </div>

                <label className="flex items-center gap-2 font-medium text-slate-700 pt-1">
                  <input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} />
                  Publish immediately to User Exercise Library
                </label>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <Button type="submit">{editingId ? "Save Changes" : "Create Exercise"}</Button>
                  {editingId && (
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 h-9 text-xs font-medium hover:bg-slate-50 cursor-pointer">
                      <UploadCloud className="h-3.5 w-3.5 text-indigo-600" />
                      {mediaUploading ? "Uploading..." : "Attach Image / Video / GLB"}
                      <input
                        type="file"
                        accept="image/*,video/mp4,video/webm,.glb,.gltf"
                        className="sr-only"
                        onChange={(e) => e.target.files?.[0] && void handleMediaUpload(editingId, e.target.files[0])}
                      />
                    </label>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>

          <HumanoidTrainer3D
            clipKey={previewClip}
            exerciseName={name || previewClip}
            muscleGroups={previewMuscles}
            compact
            heightClass="h-[300px]"
          />
        </div>

        {/* Existing Exercise Catalog */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Catalog ({exercises.length})</CardTitle>
            <div className="relative mt-2">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search exercises..." className="pl-9" />
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5 max-h-[760px] overflow-y-auto">
            {exercises.map((ex) => (
              <div
                key={ex.id}
                className={`rounded-lg border p-3 text-xs transition ${
                  editingId === ex.id ? "border-indigo-600 bg-indigo-50/50" : "border-slate-200"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => selectForEdit(ex)}
                    className="text-left flex-1 cursor-pointer"
                  >
                    <p className="font-bold text-slate-900">{ex.name}</p>
                    <p className="text-slate-500 mt-0.5">
                      {ex.category} · {ex.difficulty} · Clip: <code>{ex.animation_clip_key}</code>
                    </p>
                  </button>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={ex.is_published ? "emerald" : "amber"}>{ex.is_published ? "Published" : "Draft"}</Badge>
                    <button
                      type="button"
                      onClick={() => void handleDelete(ex.id)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {ex.media_ids?.length > 0 && (
                  <div className="mt-2 flex gap-1.5 flex-wrap">
                    {ex.media_ids.map((mid) => (
                      <a
                        key={mid}
                        href={getAdminWorkoutMediaContentUrl(mid)}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded bg-slate-100 px-2 py-0.5 text-[10px] text-indigo-700 hover:underline"
                      >
                        Media #{mid.slice(-4)}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}
