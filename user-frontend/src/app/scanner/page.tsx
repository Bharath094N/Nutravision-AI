"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Camera,
  ImagePlus,
  Layers,
  ScanBarcode,
  Sparkles,
  Trash2,
  UploadCloud,
  Utensils,
} from "lucide-react";
import { apiRequest, ApiError } from "@/lib/api";
import { UserShell } from "@/components/UserShell";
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

const SCAN_MODES = [
  { id: "quick", label: "Quick Scan", desc: "Fast single dish ID" },
  { id: "smart_plate", label: "Smart Plate", desc: "Multi-item meal & thali" },
  { id: "deep_nutrition", label: "Deep Nutrition", desc: "Ingredients + hidden oils" },
  { id: "restaurant", label: "Restaurant Meal", desc: "Portion & gravy analysis" },
  { id: "packaged", label: "Packaged / Barcode", desc: "Box / wrapper recognition" },
  { id: "multi_angle", label: "Multi-Angle (1-4)", desc: "Top + side volume cues" },
  { id: "comparison", label: "Meal Comparison", desc: "Compare 2 meal photos" },
  { id: "food_label", label: "Food Label OCR", desc: "Nutrition panel & allergens" },
] as const;

interface ScanHistoryItem {
  id: string;
  image_id: string;
  scan_mode?: string;
  status: string;
  meal_name_guess: string | null;
  overall_confidence: number;
  quality_report?: { quality_score?: number };
  created_at: string;
}

export default function ScannerPage() {
  const router = useRouter();
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [scanMode, setScanMode] = useState<string>("smart_plate");
  const [mealType, setMealType] = useState("lunch");
  const [hintText, setHintText] = useState("");
  const [asyncJob, setAsyncJob] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<ScanHistoryItem[]>([]);

  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const loadHistory = async () => {
    try {
      const res = await apiRequest<{ items: ScanHistoryItem[] }>("/scans/history");
      setHistory(res.items || []);
    } catch {
      try {
        const res = await apiRequest<{ items: ScanHistoryItem[] }>("/scans");
        setHistory(res.items || []);
      } catch {
        // ignore
      }
    }
  };

  const replacePreviews = (nextFiles: File[]) => {
    setPreviewUrls((prev) => {
      prev.forEach((u) => URL.revokeObjectURL(u));
      return nextFiles.map((f) => URL.createObjectURL(f));
    });
  };

  useEffect(() => {
    void loadHistory();
    return () => {
      setPreviewUrls((prev) => {
        prev.forEach((u) => URL.revokeObjectURL(u));
        return [];
      });
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const handleFilesSelected = (filesList: FileList | File[]) => {
    const incoming = Array.from(filesList).slice(0, 4);
    if (incoming.length === 0) return;
    setSelectedFiles(incoming);
    replacePreviews(incoming);
    setError(null);
  };

  const appendCapturedFile = (file: File) => {
    const next = [...selectedFiles, file].slice(0, 4);
    setSelectedFiles(next);
    replacePreviews(next);
    setError(null);
  };

  const startCamera = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 50);
    } catch {
      setError("Camera access was denied or unavailable on this device. Please upload an image file instead.");
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const capturePhoto = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 800;
    canvas.height = video.videoHeight || 600;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (blob) {
        const file = new File([blob], `camera-meal-${Date.now()}.jpg`, { type: "image/jpeg" });
        appendCapturedFile(file);
        stopCamera();
      }
    }, "image/jpeg", 0.9);
  };

  const handleAnalyzeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedFiles.length === 0) {
      setError("Please capture or upload at least one food image first.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const formData = new FormData();
      selectedFiles.forEach((f) => formData.append("files", f));
      formData.append("meal_type", mealType);
      formData.append("scan_mode", scanMode);
      formData.append("async_job", String(asyncJob));
      if (hintText.trim()) formData.append("hint_text", hintText.trim());

      const res = await apiRequest<{ scan_id: string }>("/scans/upload-and-analyze", {
        method: "POST",
        body: formData,
      });
      router.push(`/analysis/${res.scan_id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to analyze food image.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteImage = async (imageId: string) => {
    try {
      await apiRequest(`/scans/images/${imageId}`, { method: "DELETE" });
      await loadHistory();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Could not delete image.");
    }
  };

  return (
    <UserShell
      title="Multimodal AI Food Scanner"
      subtitle="6-stage vision recognition, blur & lighting inspection, regional dish matching, and portion calculation"
    >
      {error && (
        <Alert tone="error" className="mb-6">
          {error}
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Utensils className="h-4 w-4 text-emerald-600" />
              Select Scan Mode & Upload Photos
            </CardTitle>
            <CardDescription>
              Recognizes Indian, South/North regional, Asian, Continental, homemade thalis, restaurant plates, and nutrition labels.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAnalyzeSubmit} className="space-y-5">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Scanning Mode
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {SCAN_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setScanMode(m.id)}
                      className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                        scanMode === m.id
                          ? "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 ring-1 ring-emerald-500"
                          : "border-slate-200 dark:border-slate-700 hover:border-emerald-300"
                      }`}
                    >
                      <p className="text-xs font-semibold flex items-center gap-1">
                        {m.id === "multi_angle" && <Layers className="h-3 w-3" />}
                        {m.id === "food_label" && <ScanBarcode className="h-3 w-3" />}
                        {m.label}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">{m.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                {!cameraActive ? (
                  <Button type="button" variant="secondary" onClick={startCamera}>
                    <Camera className="h-4 w-4" />
                    Open Camera
                  </Button>
                ) : (
                  <>
                    <Button type="button" onClick={capturePhoto}>
                      <Camera className="h-4 w-4" />
                      Capture Photo
                    </Button>
                    <Button type="button" variant="outline" onClick={stopCamera}>
                      Close Camera
                    </Button>
                  </>
                )}
                <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 h-10 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer">
                  <ImagePlus className="h-4 w-4 text-emerald-600" />
                  <span>{scanMode === "multi_angle" || scanMode === "comparison" ? "Select 1-4 Photos" : "Choose Image File"}</span>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => e.target.files && handleFilesSelected(e.target.files)}
                  />
                </label>
                {selectedFiles.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSelectedFiles([]);
                      replacePreviews([]);
                    }}
                  >
                    Clear ({selectedFiles.length})
                  </Button>
                )}
              </div>

              {cameraActive && (
                <div className="rounded-2xl overflow-hidden border border-emerald-200 bg-slate-900">
                  <video ref={videoRef} autoPlay playsInline className="w-full max-h-80 object-cover" />
                </div>
              )}

              {previewUrls.length > 0 ? (
                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/30 dark:bg-slate-900 p-3 space-y-2">
                  <div className={`grid gap-3 ${previewUrls.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                    {previewUrls.map((url, idx) => (
                      <img
                        key={url}
                        src={url}
                        alt={`Meal preview ${idx + 1}`}
                        className="max-h-72 w-full object-contain rounded-xl bg-white dark:bg-slate-950"
                      />
                    ))}
                  </div>
                  <p className="text-xs text-slate-500 text-center">
                    {selectedFiles.length} image(s) staged · auto EXIF orientation & quality inspection applied on upload
                  </p>
                </div>
              ) : (
                !cameraActive && (
                  <label className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-emerald-200 dark:border-emerald-800 bg-emerald-50/20 dark:bg-slate-900/40 py-14 px-6 cursor-pointer hover:bg-emerald-50/40 transition">
                    <UploadCloud className="h-10 w-10 text-emerald-600 mb-3" />
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                      Click to select meal photograph(s)
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      JPEG, PNG, WebP · Supports up to 4 images for Multi-Angle or Comparison scans
                    </p>
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(e) => e.target.files && handleFilesSelected(e.target.files)}
                    />
                  </label>
                )
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Meal Slot</label>
                  <Select value={mealType} onChange={(e) => setMealType(e.target.value)}>
                    <option value="breakfast">Breakfast</option>
                    <option value="lunch">Lunch</option>
                    <option value="dinner">Dinner</option>
                    <option value="snacks">Snacks</option>
                  </Select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Dish / Portion Context (optional)
                  </label>
                  <Input
                    placeholder="e.g., Masala dosa with sambar and coconut chutney"
                    value={hintText}
                    onChange={(e) => setHintText(e.target.value)}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={asyncJob}
                  onChange={(e) => setAsyncJob(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span>Process in background async queue (auto-polls analysis results)</span>
              </label>

              <Button type="submit" size="lg" className="w-full" disabled={submitting || selectedFiles.length === 0}>
                <Sparkles className="h-4 w-4" />
                {submitting ? "Running 6-Stage AI Food Intelligence..." : "Analyze Food & Calculate Verified Nutrition"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent Scans</CardTitle>
            <CardDescription>Review past analyses, visual crops, or delete private photos</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {history.length === 0 ? (
              <p className="text-sm text-slate-500 py-4">No food scans yet.</p>
            ) : (
              history.slice(0, 8).map((s) => (
                <div key={s.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/analysis/${s.id}`} className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline block truncate">
                      {s.meal_name_guess || `Scan ${s.id.slice(-6)}`}
                    </Link>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <Badge tone={s.status === "confirmed" ? "emerald" : s.status === "failed" ? "rose" : "amber"}>
                        {s.status}
                      </Badge>
                      {s.scan_mode && (
                        <Badge tone="slate">{s.scan_mode.replace(/_/g, " ")}</Badge>
                      )}
                      <span className="text-xs text-slate-500">{Math.round((s.overall_confidence || 0) * 100)}% conf</span>
                    </div>
                  </div>
                  {s.image_id && (
                    <button
                      type="button"
                      title="Delete uploaded image"
                      onClick={() => handleDeleteImage(s.image_id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </UserShell>
  );
}
