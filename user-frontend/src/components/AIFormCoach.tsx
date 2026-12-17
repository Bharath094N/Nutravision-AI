"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { apiRequest } from "@/lib/api";
import { Button } from "./ui/primitives";

export interface FormAnalysisResult {
  exercise_key: string;
  status: "good" | "adjust" | "low_confidence";
  confidence: number;
  tracked_side?: string;
  phase: string;
  joint_angles: Record<string, number>;
  cues: string[];
  warnings: string[];
  alignment_score: number | null;
  limitations_notice: string;
}

const SKELETON_EDGES: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
];

export function AIFormCoach({
  exerciseKey,
  exerciseName,
}: {
  exerciseKey: string;
  exerciseName: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastServerCallRef = useRef<number>(0);
  const inflightEvalRef = useRef<boolean>(false);

  const [consentGranted, setConsentGranted] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [modelStatus, setModelStatus] = useState<string>("Camera idle (consent required)");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [analysis, setAnalysis] = useState<FormAnalysisResult | null>(null);
  const [simulating, setSimulating] = useState(false);

  const stopCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setModelStatus("Camera stopped (no raw video saved).");
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const sendLandmarksToRuleEngine = useCallback(
    async (landmarks: Record<string, { x: number; y: number; z?: number; visibility?: number }> | Array<{ x: number; y: number; z?: number; visibility?: number }>) => {
      if (inflightEvalRef.current) return;
      inflightEvalRef.current = true;
      try {
        const res = await apiRequest<FormAnalysisResult>("/fitness/form-analysis", {
          method: "POST",
          body: JSON.stringify({
            exercise_key: exerciseKey,
            landmarks,
            min_confidence: 0.55,
          }),
        });
        setAnalysis(res);
        setErrorMsg("");
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Form evaluation failed.");
      } finally {
        inflightEvalRef.current = false;
      }
    },
    [exerciseKey]
  );

  const startLiveCameraCoach = async () => {
    setErrorMsg("");
    if (!consentGranted) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg("Camera access is not supported in this browser. Use a sample pose check below to test rules.");
      return;
    }

    try {
      setModelStatus("Requesting camera permission...");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      setModelStatus("Initializing local pose landmark detector...");
      let landmarker: { detectForVideo: (v: HTMLVideoElement, ts: number) => { landmarks?: Array<Array<{ x: number; y: number; z: number; visibility?: number }>> } } | null = null;
      try {
        const vision = await import("@mediapipe/tasks-vision");
        const fileset = await vision.FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm"
        );
        landmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numPoses: 1,
        });
        setModelStatus("Live local pose analysis running (privacy-first: video never uploaded).");
      } catch {
        setModelStatus("Camera active; MediaPipe CDN model unavailable offline. You can run pose rule checks below.");
        return;
      }

      const loop = () => {
        if (!streamRef.current || !videoRef.current || !landmarker) return;
        const video = videoRef.current;
        if (video.readyState >= 2) {
          const ts = performance.now();
          const result = landmarker.detectForVideo(video, ts);
          const pose = result?.landmarks?.[0];
          const canvas = canvasRef.current;
          if (canvas) {
            const ctx = canvas.getContext("2d");
            if (ctx) {
              canvas.width = video.videoWidth || 640;
              canvas.height = video.videoHeight || 480;
              ctx.clearRect(0, 0, canvas.width, canvas.height);
              if (pose && pose.length >= 29) {
                ctx.strokeStyle = "#10b981";
                ctx.lineWidth = 3;
                for (const [a, b] of SKELETON_EDGES) {
                  const pa = pose[a];
                  const pb = pose[b];
                  if ((pa.visibility ?? 0) > 0.45 && (pb.visibility ?? 0) > 0.45) {
                    ctx.beginPath();
                    ctx.moveTo(pa.x * canvas.width, pa.y * canvas.height);
                    ctx.lineTo(pb.x * canvas.width, pb.y * canvas.height);
                    ctx.stroke();
                  }
                }
                for (const idx of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
                  const pt = pose[idx];
                  if ((pt.visibility ?? 0) > 0.45) {
                    ctx.fillStyle = "#34d399";
                    ctx.beginPath();
                    ctx.arc(pt.x * canvas.width, pt.y * canvas.height, 5, 0, Math.PI * 2);
                    ctx.fill();
                  }
                }
              }
            }
          }

          if (pose && ts - lastServerCallRef.current > 1100) {
            lastServerCallRef.current = ts;
            void sendLandmarksToRuleEngine(pose);
          }
        }
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (err) {
      stopCamera();
      setErrorMsg(
        err instanceof Error
          ? `Camera permission denied or unavailable: ${err.message}`
          : "Camera permission was denied."
      );
    }
  };

  const runSamplePoseCheck = async (mode: "good" | "adjust" | "low_confidence") => {
    setSimulating(true);
    setErrorMsg("");
    try {
      const sampleMap: Record<string, Record<string, { x: number; y: number; visibility: number }>> = {
        good: {
          left_shoulder: { x: 0.48, y: 0.3, visibility: 0.96 },
          left_elbow: { x: 0.44, y: 0.42, visibility: 0.94 },
          left_wrist: { x: 0.42, y: 0.54, visibility: 0.94 },
          left_hip: { x: 0.44, y: 0.55, visibility: 0.96 },
          left_knee: { x: 0.54, y: 0.58, visibility: 0.95 },
          left_ankle: { x: 0.52, y: 0.86, visibility: 0.95 },
        },
        adjust: {
          left_shoulder: { x: 0.25, y: 0.45, visibility: 0.92 },
          left_elbow: { x: 0.25, y: 0.6, visibility: 0.92 },
          left_wrist: { x: 0.25, y: 0.72, visibility: 0.92 },
          left_hip: { x: 0.52, y: 0.76, visibility: 0.92 },
          left_knee: { x: 0.65, y: 0.68, visibility: 0.91 },
          left_ankle: { x: 0.82, y: 0.58, visibility: 0.91 },
        },
        low_confidence: {
          left_shoulder: { x: 0.5, y: 0.25, visibility: 0.22 },
        },
      };
      await sendLandmarksToRuleEngine(sampleMap[mode]);
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Privacy & Non-Clinical Disclaimer */}
      <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
        <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
        <div>
          <p className="font-semibold">Privacy & Limitations Notice</p>
          <p className="mt-0.5">
            Camera frames are processed locally inside your browser and are never saved as video files. Automated pose feedback estimates joint angles for general technique cues only and cannot diagnose injuries or replace professional coaching.
          </p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Camera Viewport & Controls */}
        <div className="lg:col-span-7 space-y-3">
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`h-full w-full object-cover ${cameraActive ? "block" : "hidden"}`}
            />
            <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />
            {!cameraActive && (
              <div className="p-6 text-center text-slate-300 space-y-2">
                <Camera className="h-10 w-10 mx-auto text-emerald-400" />
                <p className="text-sm font-semibold text-white">Optional AI Camera Form Check — {exerciseName}</p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  All workouts work without a camera. Enable your camera below only if you want real-time keypoint alignment cues.
                </p>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={consentGranted}
                onChange={(e) => setConsentGranted(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600"
              />
              <span>
                I give permission to use my device camera locally for temporary pose landmark estimation (raw video is never stored).
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              {!cameraActive ? (
                <Button
                  type="button"
                  disabled={!consentGranted}
                  onClick={startLiveCameraCoach}
                >
                  <Camera className="h-4 w-4" />
                  Enable Camera Form Coach
                </Button>
              ) : (
                <Button type="button" variant="danger" onClick={stopCamera}>
                  <CameraOff className="h-4 w-4" />
                  Stop Camera Analysis
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={simulating}
                onClick={() => runSamplePoseCheck("good")}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Run Aligned Pose Check
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={simulating}
                onClick={() => runSamplePoseCheck("adjust")}
              >
                Test Form Correction Cue
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={simulating}
                onClick={() => runSamplePoseCheck("low_confidence")}
              >
                Test Low Visibility
              </Button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">{modelStatus}</p>
            {errorMsg && (
              <p className="text-xs text-rose-600 font-medium flex items-center gap-1.5">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {errorMsg}
              </p>
            )}
          </div>
        </div>

        {/* Live Feedback Output Panel */}
        <div className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 h-full">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Activity className="h-4 w-4 text-emerald-600" />
                Form Evaluation
              </h3>
              {analysis && (
                <span
                  data-testid="form-status-badge"
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    analysis.status === "good"
                      ? "bg-emerald-100 text-emerald-800"
                      : analysis.status === "adjust"
                      ? "bg-amber-100 text-amber-800"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {analysis.status === "good"
                    ? "Steady Alignment"
                    : analysis.status === "adjust"
                    ? "Cue Suggested"
                    : "Low Confidence"}
                </span>
              )}
            </div>

            {!analysis ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Enable camera tracking or click a pose rule check to see detected phases, joint angles, confidence, and posture cues for <strong>{exerciseName}</strong>.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-2.5">
                    <p className="text-[11px] text-slate-500">Confidence</p>
                    <p className="text-base font-bold text-slate-900 dark:text-white">
                      {Math.round(analysis.confidence * 100)}%
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-2.5">
                    <p className="text-[11px] text-slate-500">Phase</p>
                    <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5 truncate">
                      {analysis.phase.replace(/_/g, " ")}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-2.5">
                    <p className="text-[11px] text-slate-500">Alignment</p>
                    <p className="text-base font-bold text-slate-900 dark:text-white">
                      {analysis.alignment_score !== null ? `${analysis.alignment_score}/100` : "—"}
                    </p>
                  </div>
                </div>

                {Object.keys(analysis.joint_angles).length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Estimated Joint Angles</p>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(analysis.joint_angles).map(([k, v]) => (
                        <span
                          key={k}
                          className="rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-300"
                        >
                          {k.replace(/_/g, " ")}: <strong>{v}°</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Actionable Cues</p>
                  <ul className="space-y-1.5">
                    {analysis.cues.map((cue, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/80 px-3 py-2 text-xs text-slate-800 dark:text-slate-200"
                      >
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{cue}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {analysis.warnings.length > 0 && (
                  <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-800 dark:text-amber-300">
                    {analysis.warnings.join(" ")}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
