"use client";

import React, { Component, Suspense, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Grid, OrbitControls, useGLTF } from "@react-three/drei";
import {
  Camera,
  Eye,
  Gauge,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  AlertTriangle,
} from "lucide-react";

export type CameraViewMode = "front" | "side" | "three_quarter";

export interface HumanoidAnimationMeta {
  clip_key?: string;
  source_type?: "procedural_rig" | "glb_asset";
  status?: "active" | "placeholder" | "draft";
  model_media_id?: string | null;
  default_camera_view?: CameraViewMode;
  muscle_highlights?: string[];
}

export interface HumanoidTrainer3DProps {
  clipKey: string;
  exerciseName?: string;
  muscleGroups?: string[];
  animation?: HumanoidAnimationMeta | null;
  customGlbUrl?: string | null;
  heightClass?: string;
  compact?: boolean;
}

class CanvasErrorBoundary extends Component<
  { children: React.ReactNode; fallback: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; fallback: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch() {}
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function CustomGLBModel({ url }: { url: string }) {
  const gltf = useGLTF(url, true, true, (loader) => {
    loader.setWithCredentials(true);
  });
  return <primitive object={gltf.scene} position={[0, 0, 0]} />;
}

interface JointPose {
  pelvisPos: [number, number, number];
  pelvisRot: [number, number, number];
  spineRot: [number, number, number];
  headRot: [number, number, number];
  lShoulderRot: [number, number, number];
  rShoulderRot: [number, number, number];
  lElbowRot: [number, number, number];
  rElbowRot: [number, number, number];
  lHipRot: [number, number, number];
  rHipRot: [number, number, number];
  lKneeRot: [number, number, number];
  rKneeRot: [number, number, number];
  phaseLabel: string;
  useDumbbells?: boolean;
  showBench?: boolean;
  showMat?: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function evaluatePose(clipKey: string, cycle: number): JointPose {
  const s = Math.sin(cycle * Math.PI * 2);
  const c01 = 0.5 - 0.5 * Math.cos(cycle * Math.PI * 2);
  const key = (clipKey || "squats").toLowerCase().replace(/[-\s]+/g, "_");

  const base: JointPose = {
    pelvisPos: [0, 0.94, 0],
    pelvisRot: [0, 0, 0],
    spineRot: [0, 0, 0],
    headRot: [0, 0, 0],
    lShoulderRot: [0.08, 0, 0.14],
    rShoulderRot: [0.08, 0, -0.14],
    lElbowRot: [-0.15, 0, 0],
    rElbowRot: [-0.15, 0, 0],
    lHipRot: [0, 0, 0.04],
    rHipRot: [0, 0, -0.04],
    lKneeRot: [0.05, 0, 0],
    rKneeRot: [0.05, 0, 0],
    phaseLabel: c01 < 0.2 ? "Starting Position" : c01 < 0.65 ? "Active Movement" : "Peak Control",
  };

  if (key.includes("squat")) {
    return {
      ...base,
      pelvisPos: [0, 0.94 - c01 * 0.34, -c01 * 0.12],
      spineRot: [c01 * 0.36, 0, 0],
      headRot: [-c01 * 0.25, 0, 0],
      lShoulderRot: [-c01 * 1.2, 0, 0.12],
      rShoulderRot: [-c01 * 1.2, 0, -0.12],
      lHipRot: [-c01 * 1.28, 0, 0.08],
      rHipRot: [-c01 * 1.28, 0, -0.08],
      lKneeRot: [c01 * 1.48, 0, 0],
      rKneeRot: [c01 * 1.48, 0, 0],
      phaseLabel: c01 < 0.18 ? "Tall Stance" : c01 > 0.78 ? "Parallel Depth" : cycle < 0.5 ? "Eccentric Lower" : "Drive Upward",
    };
  }
  if (key.includes("push_up") || key.includes("pushup")) {
    return {
      ...base,
      pelvisPos: [0, 0.42 - c01 * 0.24, 0],
      pelvisRot: [1.38, 0, 0],
      spineRot: [0.04, 0, 0],
      headRot: [-0.7, 0, 0],
      lShoulderRot: [-1.15 - c01 * 0.35, 0, 0.45 + c01 * 0.2],
      rShoulderRot: [-1.15 - c01 * 0.35, 0, -0.45 - c01 * 0.2],
      lElbowRot: [-0.15 - c01 * 1.45, 0, 0],
      rElbowRot: [-0.15 - c01 * 1.45, 0, 0],
      showMat: true,
      phaseLabel: c01 < 0.2 ? "High Plank Lockout" : c01 > 0.78 ? "Bottom Chest Hover" : "Press Cycle",
    };
  }
  if (key.includes("lunge")) {
    const mag = Math.abs(s);
    const leftForward = s >= 0;
    return {
      ...base,
      pelvisPos: [0, 0.94 - mag * 0.26, 0],
      lElbowRot: [-0.8, 0, 0],
      rElbowRot: [-0.8, 0, 0],
      lHipRot: [leftForward ? -mag * 1.15 : mag * 0.55, 0, 0.04],
      rHipRot: [leftForward ? mag * 0.55 : -mag * 1.15, 0, -0.04],
      lKneeRot: [mag * 1.32, 0, 0],
      rKneeRot: [mag * 1.32, 0, 0],
      phaseLabel: leftForward ? "Left Lunge" : "Right Lunge",
    };
  }
  if (key.includes("plank")) {
    return {
      ...base,
      pelvisPos: [0, 0.34 + (0.5 + 0.5 * s) * 0.015, 0],
      pelvisRot: [1.5, 0, 0],
      headRot: [-0.9, 0, 0],
      lShoulderRot: [-1.35, 0, 0.1],
      rShoulderRot: [-1.35, 0, -0.1],
      lElbowRot: [-1.45, 0, 0],
      rElbowRot: [-1.45, 0, 0],
      showMat: true,
      phaseLabel: "Isometric Neutral Spine Hold",
    };
  }
  if (key.includes("jumping_jack")) {
    return {
      ...base,
      pelvisPos: [0, 0.94 + c01 * 0.14, 0],
      lShoulderRot: [0, 0, 0.12 + c01 * 2.55],
      rShoulderRot: [0, 0, -0.12 - c01 * 2.55],
      lHipRot: [0, 0, 0.04 + c01 * 0.42],
      rHipRot: [0, 0, -0.04 - c01 * 0.42],
      phaseLabel: c01 > 0.65 ? "Arms Overhead" : "Center Landing",
    };
  }
  if (key.includes("burpee")) {
    const j = Math.sin(cycle * Math.PI);
    return {
      ...base,
      pelvisPos: [0, cycle < 0.5 ? lerp(0.94, 0.34, c01) : 0.94 + j * 0.25, 0],
      pelvisRot: [cycle > 0.25 && cycle < 0.6 ? 1.35 : 0, 0, 0],
      lShoulderRot: [cycle > 0.25 && cycle < 0.6 ? -1.25 : 0, 0, cycle >= 0.6 ? 2.2 * j : 0.18],
      rShoulderRot: [cycle > 0.25 && cycle < 0.6 ? -1.25 : 0, 0, cycle >= 0.6 ? -2.2 * j : -0.18],
      showMat: true,
      phaseLabel: cycle < 0.25 ? "Drop Squat" : cycle < 0.6 ? "Plank Phase" : "Vertical Jump",
    };
  }
  if (key.includes("bicep_curl")) {
    const flex = 0.2 + c01 * 1.95;
    return { ...base, lElbowRot: [-flex, 0, 0], rElbowRot: [-flex, 0, 0], useDumbbells: true, phaseLabel: "Strict Elbow Curl" };
  }
  if (key.includes("shoulder_press") || key.includes("overhead")) {
    return {
      ...base,
      lShoulderRot: [lerp(-0.5, -0.15, c01), 0, lerp(0.65, 2.75, c01)],
      rShoulderRot: [lerp(-0.5, -0.15, c01), 0, lerp(-0.65, -2.75, c01)],
      lElbowRot: [-lerp(1.75, 0.12, c01), 0, 0],
      rElbowRot: [-lerp(1.75, 0.12, c01), 0, 0],
      useDumbbells: true,
      phaseLabel: c01 > 0.75 ? "Overhead Lockout" : "Press Drive",
    };
  }
  if (key.includes("bench")) {
    return {
      ...base,
      pelvisPos: [0, 0.56, -0.1],
      pelvisRot: [-1.54, 0, 0],
      lShoulderRot: [lerp(-1.45, -0.85, c01), 0, lerp(0.35, 1.05, c01)],
      rShoulderRot: [lerp(-1.45, -0.85, c01), 0, lerp(-0.35, -1.05, c01)],
      lElbowRot: [-lerp(0.12, 1.55, c01), 0, 0],
      rElbowRot: [-lerp(0.12, 1.55, c01), 0, 0],
      lHipRot: [1.1, 0, 0.12],
      rHipRot: [1.1, 0, -0.12],
      lKneeRot: [1.25, 0, 0],
      rKneeRot: [1.25, 0, 0],
      useDumbbells: true,
      showBench: true,
      phaseLabel: "Chest Press Cycle",
    };
  }
  if (key.includes("crunch")) {
    return {
      ...base,
      pelvisPos: [0, 0.18, 0],
      pelvisRot: [-1.45, 0, 0],
      spineRot: [0.42, s * 0.45, 0],
      lShoulderRot: [-2.1, 0, 0.65],
      rShoulderRot: [-2.1, 0, -0.65],
      lElbowRot: [-1.6, 0, 0],
      rElbowRot: [-1.6, 0, 0],
      lHipRot: [-0.85 - Math.max(0, s) * 0.75, 0, 0.08],
      rHipRot: [-0.85 - Math.max(0, -s) * 0.75, 0, -0.08],
      lKneeRot: [0.4 + Math.max(0, s) * 1.4, 0, 0],
      rKneeRot: [0.4 + Math.max(0, -s) * 1.4, 0, 0],
      showMat: true,
      phaseLabel: "Oblique Bicycle Crunch",
    };
  }
  if (key.includes("mountain")) {
    return {
      ...base,
      pelvisPos: [0, 0.44, 0],
      pelvisRot: [1.4, 0, 0],
      headRot: [-0.8, 0, 0],
      lShoulderRot: [-1.25, 0, 0.12],
      rShoulderRot: [-1.25, 0, -0.12],
      lHipRot: [-Math.max(0, s) * 1.45, 0, 0.04],
      rHipRot: [-Math.max(0, -s) * 1.45, 0, -0.04],
      lKneeRot: [Math.max(0, s) * 1.75, 0, 0],
      rKneeRot: [Math.max(0, -s) * 1.75, 0, 0],
      showMat: true,
      phaseLabel: "Alternating Knee Drive",
    };
  }
  if (key.includes("deadlift")) {
    const hinge = c01 * 1.12;
    return {
      ...base,
      pelvisPos: [0, 0.94 - c01 * 0.08, -c01 * 0.14],
      pelvisRot: [hinge * 0.45, 0, 0],
      spineRot: [hinge * 0.65, 0, 0],
      lShoulderRot: [-hinge * 0.9, 0, 0.08],
      rShoulderRot: [-hinge * 0.9, 0, -0.08],
      lHipRot: [-hinge * 0.55, 0, 0.04],
      rHipRot: [-hinge * 0.55, 0, -0.04],
      lKneeRot: [c01 * 0.34, 0, 0],
      rKneeRot: [c01 * 0.34, 0, 0],
      useDumbbells: true,
      phaseLabel: "Romanian Hip Hinge",
    };
  }
  if (key.includes("yoga") || key.includes("recovery") || key.includes("stretch")) {
    return {
      ...base,
      spineRot: [c01 * 1.05, 0, 0],
      lShoulderRot: [lerp(-2.5, -0.9, c01), 0, lerp(0.3, 0.15, c01)],
      rShoulderRot: [lerp(-2.5, -0.9, c01), 0, lerp(-0.3, -0.15, c01)],
      lHipRot: [-c01 * 0.6, 0, 0.05],
      rHipRot: [-c01 * 0.6, 0, -0.05],
      showMat: true,
      phaseLabel: "Controlled Recovery Flow",
    };
  }
  return base;
}

function hasMuscleMatch(muscles: string[], keywords: string[]): boolean {
  const joined = muscles.join(" ").toLowerCase();
  return keywords.some((k) => joined.includes(k));
}

function CameraController({ viewMode, resetNonce }: { viewMode: CameraViewMode; resetNonce: number }) {
  const { camera } = useThree();
  const controlsRef = useRef<React.ComponentRef<typeof OrbitControls> | null>(null);
  useEffect(() => {
    const pos: Record<CameraViewMode, [number, number, number]> = {
      front: [0, 1.35, 3.1],
      side: [3.05, 1.28, 0.15],
      three_quarter: [2.25, 1.55, 2.35],
    };
    const [x, y, z] = pos[viewMode] || pos.three_quarter;
    camera.position.set(x, y, z);
    camera.lookAt(0, 0.88, 0);
    if (controlsRef.current) {
      controlsRef.current.target.set(0, 0.88, 0);
      controlsRef.current.update();
    }
  }, [viewMode, resetNonce, camera]);
  return <OrbitControls ref={controlsRef} enablePan={false} minDistance={1.6} maxDistance={6.2} maxPolarAngle={Math.PI * 0.49} />;
}

function ArticulatedHumanoid({
  clipKey,
  playing,
  speed,
  resetNonce,
  showHighlights,
  muscles,
  onPhaseChange,
}: {
  clipKey: string;
  playing: boolean;
  speed: number;
  resetNonce: number;
  showHighlights: boolean;
  muscles: string[];
  onPhaseChange: (label: string) => void;
}) {
  const cycleRef = useRef(0);
  const pelvisRef = useRef<THREE.Group>(null);
  const spineRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const lShRef = useRef<THREE.Group>(null);
  const rShRef = useRef<THREE.Group>(null);
  const lElRef = useRef<THREE.Group>(null);
  const rElRef = useRef<THREE.Group>(null);
  const lHipRef = useRef<THREE.Group>(null);
  const rHipRef = useRef<THREE.Group>(null);
  const lKneeRef = useRef<THREE.Group>(null);
  const rKneeRef = useRef<THREE.Group>(null);
  const [flags, setFlags] = useState({ useDumbbells: false, showBench: false, showMat: false });
  const lastPhaseRef = useRef("");

  useEffect(() => {
    cycleRef.current = 0;
  }, [resetNonce, clipKey]);

  const highlightChest = showHighlights && hasMuscleMatch(muscles, ["chest", "pec"]);
  const highlightShoulders = showHighlights && hasMuscleMatch(muscles, ["shoulder", "deltoid", "trap"]);
  const highlightArms = showHighlights && hasMuscleMatch(muscles, ["arm", "bicep", "tricep", "forearm"]);
  const highlightCore = showHighlights && hasMuscleMatch(muscles, ["abs", "core", "oblique", "back", "spine"]);
  const highlightQuads = showHighlights && hasMuscleMatch(muscles, ["quad", "glute", "leg", "hip", "hamstring", "full body"]);
  const highlightCalves = showHighlights && hasMuscleMatch(muscles, ["calv", "cardio", "full body", "leg"]);

  useFrame((_, delta) => {
    if (playing) cycleRef.current = (cycleRef.current + delta * 0.42 * speed) % 1;
    const pose = evaluatePose(clipKey, cycleRef.current);
    if (pose.phaseLabel !== lastPhaseRef.current) {
      lastPhaseRef.current = pose.phaseLabel;
      onPhaseChange(pose.phaseLabel);
    }
    if (Boolean(pose.useDumbbells) !== flags.useDumbbells || Boolean(pose.showBench) !== flags.showBench || Boolean(pose.showMat) !== flags.showMat) {
      setFlags({ useDumbbells: Boolean(pose.useDumbbells), showBench: Boolean(pose.showBench), showMat: Boolean(pose.showMat) });
    }
    if (pelvisRef.current) {
      pelvisRef.current.position.set(...pose.pelvisPos);
      pelvisRef.current.rotation.set(...pose.pelvisRot);
    }
    if (spineRef.current) spineRef.current.rotation.set(...pose.spineRot);
    if (headRef.current) headRef.current.rotation.set(...pose.headRot);
    if (lShRef.current) lShRef.current.rotation.set(...pose.lShoulderRot);
    if (rShRef.current) rShRef.current.rotation.set(...pose.rShoulderRot);
    if (lElRef.current) lElRef.current.rotation.set(...pose.lElbowRot);
    if (rElRef.current) rElRef.current.rotation.set(...pose.rElbowRot);
    if (lHipRef.current) lHipRef.current.rotation.set(...pose.lHipRot);
    if (rHipRef.current) rHipRef.current.rotation.set(...pose.rHipRot);
    if (lKneeRef.current) lKneeRef.current.rotation.set(...pose.lKneeRot);
    if (rKneeRef.current) rKneeRef.current.rotation.set(...pose.rKneeRot);
  });

  const segColor = (h: boolean) => (h ? "#10b981" : "#334155");
  const segEmissive = (h: boolean) => (h ? "#059669" : "#000000");

  return (
    <group>
      {flags.showMat && (
        <mesh position={[0, 0.015, 0]} receiveShadow>
          <boxGeometry args={[1.1, 0.03, 2.0]} />
          <meshStandardMaterial color="#0f766e" roughness={0.85} />
        </mesh>
      )}
      {flags.showBench && (
        <mesh position={[0, 0.4, 0]}>
          <boxGeometry args={[0.38, 0.08, 1.3]} />
          <meshStandardMaterial color="#1e293b" />
        </mesh>
      )}
      <group ref={pelvisRef} position={[0, 0.94, 0]}>
        <mesh>
          <boxGeometry args={[0.3, 0.14, 0.18]} />
          <meshStandardMaterial color={segColor(highlightCore || highlightQuads)} emissive={segEmissive(highlightCore)} />
        </mesh>
        <group ref={spineRef} position={[0, 0.08, 0]}>
          <mesh position={[0, 0.14, 0]}>
            <cylinderGeometry args={[0.125, 0.13, 0.24, 16]} />
            <meshStandardMaterial color={segColor(highlightCore)} emissive={segEmissive(highlightCore)} />
          </mesh>
          <mesh position={[0, 0.36, 0]}>
            <boxGeometry args={[0.36, 0.24, 0.2]} />
            <meshStandardMaterial color={segColor(highlightChest)} emissive={segEmissive(highlightChest)} />
          </mesh>
          <group ref={headRef} position={[0, 0.56, 0]}>
            <mesh position={[0, 0.11, 0]}>
              <sphereGeometry args={[0.11, 20, 20]} />
              <meshStandardMaterial color="#cbd5e1" />
            </mesh>
            <mesh position={[0, 0.12, 0.09]}>
              <boxGeometry args={[0.13, 0.035, 0.04]} />
              <meshStandardMaterial color="#0ea5e9" emissive="#0284c7" emissiveIntensity={0.4} />
            </mesh>
          </group>
          <group ref={lShRef} position={[0.22, 0.44, 0]}>
            <mesh position={[0, -0.15, 0]}>
              <capsuleGeometry args={[0.05, 0.22, 8, 12]} />
              <meshStandardMaterial color={segColor(highlightArms || highlightShoulders)} emissive={segEmissive(highlightArms)} />
            </mesh>
            <group ref={lElRef} position={[0, -0.3, 0]}>
              <mesh position={[0, -0.13, 0]}>
                <capsuleGeometry args={[0.042, 0.2, 8, 12]} />
                <meshStandardMaterial color={segColor(highlightArms)} emissive={segEmissive(highlightArms)} />
              </mesh>
            </group>
          </group>
          <group ref={rShRef} position={[-0.22, 0.44, 0]}>
            <mesh position={[0, -0.15, 0]}>
              <capsuleGeometry args={[0.05, 0.22, 8, 12]} />
              <meshStandardMaterial color={segColor(highlightArms || highlightShoulders)} emissive={segEmissive(highlightArms)} />
            </mesh>
            <group ref={rElRef} position={[0, -0.3, 0]}>
              <mesh position={[0, -0.13, 0]}>
                <capsuleGeometry args={[0.042, 0.2, 8, 12]} />
                <meshStandardMaterial color={segColor(highlightArms)} emissive={segEmissive(highlightArms)} />
              </mesh>
            </group>
          </group>
        </group>
        <group ref={lHipRef} position={[0.1, -0.06, 0]}>
          <mesh position={[0, -0.21, 0]}>
            <capsuleGeometry args={[0.065, 0.3, 8, 14]} />
            <meshStandardMaterial color={segColor(highlightQuads)} emissive={segEmissive(highlightQuads)} />
          </mesh>
          <group ref={lKneeRef} position={[0, -0.43, 0]}>
            <mesh position={[0, -0.2, 0]}>
              <capsuleGeometry args={[0.05, 0.3, 8, 14]} />
              <meshStandardMaterial color={segColor(highlightCalves)} emissive={segEmissive(highlightCalves)} />
            </mesh>
          </group>
        </group>
        <group ref={rHipRef} position={[-0.1, -0.06, 0]}>
          <mesh position={[0, -0.21, 0]}>
            <capsuleGeometry args={[0.065, 0.3, 8, 14]} />
            <meshStandardMaterial color={segColor(highlightQuads)} emissive={segEmissive(highlightQuads)} />
          </mesh>
          <group ref={rKneeRef} position={[0, -0.43, 0]}>
            <mesh position={[0, -0.2, 0]}>
              <capsuleGeometry args={[0.05, 0.3, 8, 14]} />
              <meshStandardMaterial color={segColor(highlightCalves)} emissive={segEmissive(highlightCalves)} />
            </mesh>
          </group>
        </group>
      </group>
    </group>
  );
}

export function HumanoidTrainer3D({
  clipKey,
  exerciseName,
  muscleGroups = [],
  animation,
  customGlbUrl,
  heightClass = "h-[360px] sm:h-[420px]",
  compact = false,
}: HumanoidTrainer3DProps) {
  const effectiveClip = animation?.clip_key || clipKey || "squats";
  const initialView: CameraViewMode = animation?.default_camera_view || "three_quarter";
  const highlights = useMemo(
    () => (animation?.muscle_highlights?.length ? animation.muscle_highlights : muscleGroups),
    [animation, muscleGroups]
  );

  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  const [viewMode, setViewMode] = useState<CameraViewMode>(initialView);
  const [resetNonce, setResetNonce] = useState(0);
  const [showHighlights, setShowHighlights] = useState(true);
  const [phaseLabel, setPhaseLabel] = useState("Starting Position");

  useEffect(() => {
    setViewMode(animation?.default_camera_view || "three_quarter");
  }, [animation?.default_camera_view, clipKey]);

  const isPlaceholder = animation?.status === "placeholder";
  const glbSrc = animation?.source_type === "glb_asset" && customGlbUrl ? customGlbUrl : null;

  const fallbackCanvas = (
    <div data-testid="trainer-3d-fallback" className="flex h-full w-full flex-col items-center justify-center rounded-xl bg-slate-900 text-slate-200 p-6 text-center">
      <Sparkles className="h-8 w-8 text-indigo-400 mb-2" />
      <p className="text-sm font-semibold">{exerciseName || "3D Animation Preview"}</p>
      <p className="text-xs text-slate-400 mt-1">Clip key: {effectiveClip}</p>
    </div>
  );

  if (isPlaceholder) {
    return (
      <div data-testid="trainer-3d-placeholder" className={`flex ${heightClass} flex-col items-center justify-center rounded-xl border border-amber-300 bg-amber-50 p-6 text-center`}>
        <AlertTriangle className="h-9 w-9 text-amber-600 mb-2" />
        <p className="text-sm font-bold text-slate-900">Placeholder State</p>
        <p className="text-xs text-slate-600 mt-1 max-w-md">Upload a verified GLB or activate procedural rig status to preview live motion.</p>
      </div>
    );
  }

  return (
    <div data-testid="humanoid-trainer-3d" className="rounded-xl border border-slate-200 bg-slate-950 text-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-slate-900 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-indigo-400" />
          <span className="text-xs font-semibold">{exerciseName || effectiveClip}</span>
          <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] text-indigo-300">{phaseLabel}</span>
        </div>
        <div className="flex items-center gap-1 text-[11px]">
          <Camera className="h-3.5 w-3.5 text-slate-400 mr-1" />
          {(
            [
              ["front", "Front"],
              ["side", "Side"],
              ["three_quarter", "3/4"],
            ] as [CameraViewMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              className={`rounded px-2 py-1 cursor-pointer ${viewMode === mode ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className={`relative w-full ${heightClass}`}>
        <CanvasErrorBoundary fallback={fallbackCanvas}>
          <Canvas camera={{ position: [2.25, 1.55, 2.35], fov: 42 }}>
            <color attach="background" args={["#090d16"]} />
            <ambientLight intensity={0.75} />
            <directionalLight position={[4, 7, 4]} intensity={1.35} />
            <Grid args={[10, 10]} cellSize={0.5} sectionSize={2.0} cellColor="#1e293b" sectionColor="#334155" fadeDistance={10} />
            {glbSrc ? (
              <Suspense fallback={null}>
                <CustomGLBModel url={glbSrc} />
              </Suspense>
            ) : (
              <ArticulatedHumanoid
                clipKey={effectiveClip}
                playing={playing}
                speed={speed}
                resetNonce={resetNonce}
                showHighlights={showHighlights}
                muscles={highlights}
                onPhaseChange={setPhaseLabel}
              />
            )}
            <CameraController viewMode={viewMode} resetNonce={resetNonce} />
          </Canvas>
        </CanvasErrorBoundary>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-slate-900 border-t border-slate-800 text-xs">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setPlaying((p) => !p)} className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 font-medium cursor-pointer">
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {playing ? "Pause" : "Play"}
          </button>
          <button type="button" onClick={() => { setResetNonce((n) => n + 1); setPlaying(true); }} className="inline-flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 cursor-pointer">
            <RotateCcw className="h-3.5 w-3.5" />
            Replay
          </button>
          {!compact && (
            <button type="button" onClick={() => setShowHighlights((h) => !h)} className="inline-flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 cursor-pointer">
              <Eye className="h-3.5 w-3.5" />
              Muscles
            </button>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Gauge className="h-3.5 w-3.5 text-slate-400" />
          {[0.25, 0.5, 1, 1.5].map((sp) => (
            <button key={sp} type="button" onClick={() => setSpeed(sp)} className={`rounded px-2 py-0.5 cursor-pointer ${speed === sp ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"}`}>
              {sp}x
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
