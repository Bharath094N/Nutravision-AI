"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Box, UploadCloud } from "lucide-react";
import { adminApiRequest, ApiError, getAdminWorkoutMediaContentUrl } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { HumanoidTrainer3D, type CameraViewMode } from "@/components/HumanoidTrainer3D";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

interface AnimationDoc {
  id: string;
  name: string;
  clip_key: string;
  source_type: "procedural_rig" | "glb_asset";
  status: "active" | "placeholder" | "draft";
  model_media_id: string | null;
  default_camera_view: CameraViewMode;
  muscle_highlights: string[];
  notes: string;
}

interface MediaAsset {
  id: string;
  title: string;
  media_type: string;
}

export default function AdminAnimationsPage() {
  const [animations, setAnimations] = useState<AnimationDoc[]>([]);
  const [glbAssets, setGlbAssets] = useState<MediaAsset[]>([]);
  const [selected, setSelected] = useState<AnimationDoc | null>(null);

  const [name, setName] = useState("");
  const [clipKey, setClipKey] = useState("squats");
  const [sourceType, setSourceType] = useState<"procedural_rig" | "glb_asset">("procedural_rig");
  const [statusVal, setStatusVal] = useState<"active" | "placeholder" | "draft">("active");
  const [cameraView, setCameraView] = useState<CameraViewMode>("three_quarter");
  const [modelMediaId, setModelMediaId] = useState("");
  const [musclesText, setMusclesText] = useState("Quadriceps, Glutes");
  const [notes, setNotes] = useState("");

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const initialLoadedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const [aRes, mRes] = await Promise.all([
        adminApiRequest<{ items: AnimationDoc[] }>("/admin/exercise-animations"),
        adminApiRequest<{ items: MediaAsset[] }>("/admin/exercise-media"),
      ]);
      setAnimations(aRes.items || []);
      setGlbAssets((mRes.items || []).filter((m) => m.media_type === "model_3d"));
      if (!initialLoadedRef.current && aRes.items?.length) {
        const first = aRes.items[0];
        setSelected(first);
        setName(first.name);
        setClipKey(first.clip_key);
        setSourceType(first.source_type);
        setStatusVal(first.status);
        setCameraView(first.default_camera_view);
        setModelMediaId(first.model_media_id || "");
        setMusclesText((first.muscle_highlights || []).join(", "));
        setNotes(first.notes || "");
      }
      initialLoadedRef.current = true;
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Could not load animation configurations.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUploadGlb = async (file: File) => {
    setErr(null);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", file.name);
      const res = await adminApiRequest<{ media: MediaAsset }>("/admin/exercise-media", { method: "POST", body: fd });
      setModelMediaId(res.media.id);
      setMsg(`Uploaded GLB mesh '${file.name}'.`);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "GLB upload failed.");
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const payload = {
      name,
      clip_key: clipKey,
      source_type: sourceType,
      status: statusVal,
      model_media_id: modelMediaId || null,
      default_camera_view: cameraView,
      muscle_highlights: musclesText.split(",").map((s) => s.trim()).filter(Boolean),
      notes,
    };
    try {
      if (selected) {
        await adminApiRequest(`/admin/exercise-animations/${selected.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setMsg(`Updated animation '${name}'.`);
      } else {
        await adminApiRequest("/admin/exercise-animations", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setMsg(`Created animation '${name}'.`);
      }
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Could not save animation.");
    }
  };

  return (
    <AdminShell
      title="3D Animation & Humanoid Asset Management"
      subtitle="Upload licensed GLB/GLTF meshes, map skeletal animation clips, set default camera views, and verify playback"
      actions={
        <label className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 text-white px-3 h-9 text-xs font-medium hover:bg-indigo-700 cursor-pointer">
          <UploadCloud className="h-4 w-4" />
          Upload .GLB / .GLTF Mesh
          <input
            type="file"
            accept=".glb,.gltf,model/gltf-binary,model/gltf+json"
            className="sr-only"
            onChange={(e) => e.target.files?.[0] && void handleUploadGlb(e.target.files[0])}
          />
        </label>
      }
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle>Registered 3D Clips ({animations.length})</CardTitle>
            <CardDescription>Select a clip to edit metadata or test live view</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 max-h-[620px] overflow-y-auto">
            {animations.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  setSelected(a);
                  setName(a.name);
                  setClipKey(a.clip_key);
                  setSourceType(a.source_type);
                  setStatusVal(a.status);
                  setCameraView(a.default_camera_view);
                  setModelMediaId(a.model_media_id || "");
                  setMusclesText((a.muscle_highlights || []).join(", "));
                  setNotes(a.notes || "");
                }}
                className={`w-full text-left rounded-lg border p-3 text-xs cursor-pointer ${
                  selected?.id === a.id ? "border-indigo-600 bg-indigo-50" : "border-slate-200 hover:border-indigo-300"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{a.name}</span>
                  <Badge tone={a.status === "active" ? "emerald" : "amber"}>{a.status}</Badge>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  clip: <code>{a.clip_key}</code> · view: {a.default_camera_view}
                </p>
              </button>
            ))}
          </CardContent>
        </Card>

        <div className="lg:col-span-8 space-y-5">
          <HumanoidTrainer3D
            clipKey={clipKey}
            exerciseName={name || clipKey}
            muscleGroups={musclesText.split(",").map((s) => s.trim()).filter(Boolean)}
            animation={{
              clip_key: clipKey,
              source_type: sourceType,
              status: statusVal,
              default_camera_view: cameraView,
              model_media_id: modelMediaId || null,
            }}
            customGlbUrl={modelMediaId ? getAdminWorkoutMediaContentUrl(modelMediaId) : null}
          />

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Box className="h-4 w-4 text-indigo-600" />
                Edit Clip & Camera Metadata
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSave} className="grid gap-3 sm:grid-cols-2 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Animation Title</label>
                  <Input value={name} onChange={(e) => setName(e.target.value)} required />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Clip Key</label>
                  <Input value={clipKey} onChange={(e) => setClipKey(e.target.value)} required />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Source Type</label>
                  <Select value={sourceType} onChange={(e) => setSourceType(e.target.value as "procedural_rig" | "glb_asset")}>
                    <option value="procedural_rig">Built-in Humanoid Rig</option>
                    <option value="glb_asset">Uploaded GLB Mesh</option>
                  </Select>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Animation Status</label>
                  <Select value={statusVal} onChange={(e) => setStatusVal(e.target.value as "active" | "placeholder" | "draft")}>
                    <option value="active">Active</option>
                    <option value="placeholder">Placeholder (Explicit Notice)</option>
                    <option value="draft">Draft</option>
                  </Select>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Default Camera Angle</label>
                  <Select value={cameraView} onChange={(e) => setCameraView(e.target.value as CameraViewMode)}>
                    <option value="front">Front View</option>
                    <option value="side">Side View</option>
                    <option value="three_quarter">3/4 Perspective</option>
                  </Select>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Linked GLB Asset (Optional)</label>
                  <Select value={modelMediaId} onChange={(e) => setModelMediaId(e.target.value)}>
                    <option value="">None (Use Skeletal Humanoid)</option>
                    {glbAssets.map((g) => (
                      <option key={g.id} value={g.id}>{g.title}</option>
                    ))}
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-600 mb-1">Muscle Highlight Metadata</label>
                  <Input value={musclesText} onChange={(e) => setMusclesText(e.target.value)} />
                </div>
                <div className="sm:col-span-2 flex gap-2">
                  <Button type="submit">Save Animation Config</Button>
                  <Button type="button" variant="outline" onClick={() => setSelected(null)}>
                    Create New Instead
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}
