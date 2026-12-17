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
  componentDidCatch() {
    // Fallback renders cleanly when WebGL context is unavailable (e.g. headless browsers without GPU)
  }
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
  const c01 = 0.5 - 0.5 * Math.cos(cycle * Math.PI * 2); // 0 -> 1 -> 0 smooth wave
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
    const drop = c01 * 0.34;
    const kneeFlex = c01 * 1.48;
    const hipFlex = -c01 * 1.28;
    return {
      ...base,
      pelvisPos: [0, 0.94 - drop, -c01 * 0.12],
      spineRot: [c01 * 0.36, 0, 0],
      headRot: [-c01 * 0.25, 0, 0],
      lShoulderRot: [-c01 * 1.2, 0, 0.12],
      rShoulderRot: [-c01 * 1.2, 0, -0.12],
      lHipRot: [hipFlex, 0, 0.08],
      rHipRot: [hipFlex, 0, -0.08],
      lKneeRot: [kneeFlex, 0, 0],
      rKneeRot: [kneeFlex, 0, 0],
      phaseLabel: c01 < 0.18 ? "Tall Stance" : c01 > 0.78 ? "Parallel Depth" : cycle < 0.5 ? "Eccentric Lower" : "Drive Upward",
    };
  }

  if (key.includes("push_up") || key.includes("pushup")) {
    const down = c01;
    return {
      ...base,
      pelvisPos: [0, 0.42 - down * 0.24, 0],
      pelvisRot: [1.38, 0, 0], // prone facing floor
      spineRot: [0.04, 0, 0],
      headRot: [-0.7, 0, 0],
      lShoulderRot: [-1.15 - down * 0.35, 0, 0.45 + down * 0.2],
      rShoulderRot: [-1.15 - down * 0.35, 0, -0.45 - down * 0.2],
      lElbowRot: [-0.15 - down * 1.45, 0, 0],
      rElbowRot: [-0.15 - down * 1.45, 0, 0],
      lHipRot: [0.04, 0, 0],
      rHipRot: [0.04, 0, 0],
      lKneeRot: [0.06, 0, 0],
      rKneeRot: [0.06, 0, 0],
      showMat: true,
      phaseLabel: down < 0.2 ? "High Plank Lockout" : down > 0.78 ? "Bottom Chest Hover" : cycle < 0.5 ? "Controlled Descent" : "Press Upward",
    };
  }

  if (key.includes("lunge")) {
    const alt = s; // -1..+1 alternates left vs right leg forward
    const mag = Math.abs(alt);
    const leftForward = alt >= 0;
    const drop = mag * 0.26;
    return {
      ...base,
      pelvisPos: [0, 0.94 - drop, 0],
      spineRot: [mag * 0.08, 0, 0],
      lShoulderRot: [0.15, 0, 0.22],
      rShoulderRot: [0.15, 0, -0.22],
      lElbowRot: [-0.8, 0, 0],
      rElbowRot: [-0.8, 0, 0],
      lHipRot: [leftForward ? -mag * 1.15 : mag * 0.55, 0, 0.04],
      rHipRot: [leftForward ? mag * 0.55 : -mag * 1.15, 0, -0.04],
      lKneeRot: [mag * 1.32, 0, 0],
      rKneeRot: [mag * 1.32, 0, 0],
      phaseLabel: mag < 0.2 ? "Neutral Split Transition" : leftForward ? "Left Leg Forward Lunge" : "Right Leg Forward Lunge",
    };
  }

  if (key.includes("plank")) {
    const breath = 0.5 + 0.5 * s;
    return {
      ...base,
      pelvisPos: [0, 0.34 + breath * 0.015, 0],
      pelvisRot: [1.5, 0, 0],
      spineRot: [0.02, 0, 0],
      headRot: [-0.9, 0, 0],
      lShoulderRot: [-1.35, 0, 0.1],
      rShoulderRot: [-1.35, 0, -0.1],
      lElbowRot: [-1.45, 0, 0],
      rElbowRot: [-1.45, 0, 0],
      lHipRot: [0.02, 0, 0.04],
      rHipRot: [0.02, 0, -0.04],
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
      lElbowRot: [-0.2, 0, 0.1],
      rElbowRot: [-0.2, 0, -0.1],
      lHipRot: [0, 0, 0.04 + c01 * 0.42],
      rHipRot: [0, 0, -0.04 - c01 * 0.42],
      lKneeRot: [0.12, 0, 0],
      rKneeRot: [0.12, 0, 0],
      phaseLabel: c01 > 0.65 ? "Arms Overhead + Wide Jump" : "Center Landing",
    };
  }

  if (key.includes("burpee")) {
    if (cycle < 0.25) {
      const k = cycle / 0.25;
      return {
        ...base,
        pelvisPos: [0, lerp(0.94, 0.55, k), 0],
        spineRot: [lerp(0, 0.6, k), 0, 0],
        lHipRot: [-lerp(0, 1.4, k), 0, 0.05],
        rHipRot: [-lerp(0, 1.4, k), 0, -0.05],
        lKneeRot: [lerp(0.05, 1.7, k), 0, 0],
        rKneeRot: [lerp(0.05, 1.7, k), 0, 0],
        lShoulderRot: [-lerp(0, 1.2, k), 0, 0.15],
        rShoulderRot: [-lerp(0, 1.2, k), 0, -0.15],
        showMat: true,
        phaseLabel: "Drop Squat Hands Down",
      };
    }
    if (cycle < 0.6) {
      const k = Math.sin(((cycle - 0.25) / 0.35) * Math.PI);
      return {
        ...base,
        pelvisPos: [0, lerp(0.42, 0.28, k), 0],
        pelvisRot: [1.4, 0, 0],
        headRot: [-0.8, 0, 0],
        lShoulderRot: [-1.25, 0, 0.2],
        rShoulderRot: [-1.25, 0, -0.2],
        lElbowRot: [-0.2 - k * 0.8, 0, 0],
        rElbowRot: [-0.2 - k * 0.8, 0, 0],
        showMat: true,
        phaseLabel: "Plank Kickback + Chest Drop",
      };
    }
    const j = Math.sin(((cycle - 0.6) / 0.4) * Math.PI);
    return {
      ...base,
      pelvisPos: [0, 0.94 + j * 0.32, 0],
      lShoulderRot: [0, 0, 0.2 + j * 2.6],
      rShoulderRot: [0, 0, -0.2 - j * 2.6],
      showMat: true,
      phaseLabel: "Explosive Vertical Reach",
    };
  }

  if (key.includes("bicep_curl")) {
    const flex = 0.2 + c01 * 1.95;
    return {
      ...base,
      lShoulderRot: [0.06, 0, 0.14],
      rShoulderRot: [0.06, 0, -0.14],
      lElbowRot: [-flex, 0, 0],
      rElbowRot: [-flex, 0, 0],
      useDumbbells: true,
      phaseLabel: c01 > 0.72 ? "Peak Bicep Contraction" : c01 < 0.2 ? "Controlled Extension" : "Strict Elbow Curl",
    };
  }

  if (key.includes("shoulder_press") || key.includes("overhead")) {
    return {
      ...base,
      lShoulderRot: [lerp(-0.5, -0.15, c01), 0, lerp(0.65, 2.75, c01)],
      rShoulderRot: [lerp(-0.5, -0.15, c01), 0, lerp(-0.65, -2.75, c01)],
      lElbowRot: [-lerp(1.75, 0.12, c01), 0, 0],
      rElbowRot: [-lerp(1.75, 0.12, c01), 0, 0],
      useDumbbells: true,
      phaseLabel: c01 > 0.75 ? "Overhead Lockout" : c01 < 0.2 ? "Shoulder Rack Start" : "Vertical Drive",
    };
  }

  if (key.includes("bench")) {
    return {
      ...base,
      pelvisPos: [0, 0.56, -0.1],
      pelvisRot: [-1.54, 0, 0], // supine lying face up on bench
      spineRot: [0, 0, 0],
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
      phaseLabel: c01 > 0.72 ? "Chest Touch & 45° Elbow Tuck" : "Press Above Chest",
    };
  }

  if (key.includes("crunch")) {
    const twist = s * 0.45;
    const altL = Math.max(0, s);
    const altR = Math.max(0, -s);
    return {
      ...base,
      pelvisPos: [0, 0.18, 0],
      pelvisRot: [-1.45, 0, 0],
      spineRot: [0.42, twist, 0],
      headRot: [0.3, 0, 0],
      lShoulderRot: [-2.1, 0, 0.65],
      rShoulderRot: [-2.1, 0, -0.65],
      lElbowRot: [-1.6, 0, 0],
      rElbowRot: [-1.6, 0, 0],
      lHipRot: [-0.85 - altL * 0.75, 0, 0.08],
      rHipRot: [-0.85 - altR * 0.75, 0, -0.08],
      lKneeRot: [0.4 + altL * 1.4, 0, 0],
      rKneeRot: [0.4 + altR * 1.4, 0, 0],
      showMat: true,
      phaseLabel: s >= 0 ? "Left Knee Oblique Rotation" : "Right Knee Oblique Rotation",
    };
  }

  if (key.includes("mountain")) {
    const altL = Math.max(0, s);
    const altR = Math.max(0, -s);
    return {
      ...base,
      pelvisPos: [0, 0.44, 0],
      pelvisRot: [1.4, 0, 0],
      headRot: [-0.8, 0, 0],
      lShoulderRot: [-1.25, 0, 0.12],
      rShoulderRot: [-1.25, 0, -0.12],
      lElbowRot: [-0.08, 0, 0],
      rElbowRot: [-0.08, 0, 0],
      lHipRot: [-altL * 1.45, 0, 0.04],
      rHipRot: [-altR * 1.45, 0, -0.04],
      lKneeRot: [altL * 1.75, 0, 0],
      rKneeRot: [altR * 1.75, 0, 0],
      showMat: true,
      phaseLabel: s >= 0 ? "Left Knee Chest Drive" : "Right Knee Chest Drive",
    };
  }

  if (key.includes("deadlift")) {
    const hinge = c01 * 1.12;
    return {
      ...base,
      pelvisPos: [0, 0.94 - c01 * 0.08, -c01 * 0.14],
      pelvisRot: [hinge * 0.45, 0, 0],
      spineRot: [hinge * 0.65, 0, 0],
      headRot: [-hinge * 0.55, 0, 0],
      lShoulderRot: [-hinge * 0.9, 0, 0.08],
      rShoulderRot: [-hinge * 0.9, 0, -0.08],
      lHipRot: [-hinge * 0.55, 0, 0.04],
      rHipRot: [-hinge * 0.55, 0, -0.04],
      lKneeRot: [c01 * 0.34, 0, 0],
      rKneeRot: [c01 * 0.34, 0, 0],
      useDumbbells: true,
      phaseLabel: c01 > 0.72 ? "Mid-Shin Hamstring Stretch" : cycle < 0.5 ? "Hip Hinge Descent" : "Glute Lockout Top",
    };
  }

  if (key.includes("yoga") || key.includes("recovery") || key.includes("stretch")) {
    const fold = c01;
    return {
      ...base,
      pelvisPos: [0, 0.94 - fold * 0.05, 0],
      spineRot: [fold * 1.05, 0, 0],
      lShoulderRot: [lerp(-2.5, -0.9, fold), 0, lerp(0.3, 0.15, fold)],
      rShoulderRot: [lerp(-2.5, -0.9, fold), 0, lerp(-0.3, -0.15, fold)],
      lHipRot: [-fold * 0.6, 0, 0.05],
      rHipRot: [-fold * 0.6, 0, -0.05],
      lKneeRot: [fold * 0.22, 0, 0],
      rKneeRot: [fold * 0.22, 0, 0],
      showMat: true,
      phaseLabel: fold < 0.28 ? "Inhale Upward Reach" : "Exhale Soft Mobility Fold",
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

  const matBase = "#334155";
  const matJoint = "#94a3b8";
  const matSkin = "#cbd5e1";
  const matAccent = "#10b981";

  useFrame((_, delta) => {
    if (playing) {
      cycleRef.current = (cycleRef.current + delta * 0.42 * speed) % 1;
    }
    const pose = evaluatePose(clipKey, cycleRef.current);

    if (pose.phaseLabel !== lastPhaseRef.current) {
      lastPhaseRef.current = pose.phaseLabel;
      onPhaseChange(pose.phaseLabel);
    }
    if (
      Boolean(pose.useDumbbells) !== flags.useDumbbells ||
      Boolean(pose.showBench) !== flags.showBench ||
      Boolean(pose.showMat) !== flags.showMat
    ) {
      setFlags({
        useDumbbells: Boolean(pose.useDumbbells),
        showBench: Boolean(pose.showBench),
        showMat: Boolean(pose.showMat),
      });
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

  const segColor = (highlighted: boolean) => (highlighted ? matAccent : matBase);
  const segEmissive = (highlighted: boolean) => (highlighted ? "#059669" : "#000000");

  return (
    <group>
      {/* Floor props */}
      {flags.showMat && (
        <mesh position={[0, 0.015, 0]} receiveShadow>
          <boxGeometry args={[1.1, 0.03, 2.0]} />
          <meshStandardMaterial color="#0f766e" roughness={0.85} />
        </mesh>
      )}
      {flags.showBench && (
        <group position={[0, 0.24, 0]}>
          <mesh position={[0, 0.16, 0]} castShadow>
            <boxGeometry args={[0.38, 0.08, 1.3]} />
            <meshStandardMaterial color="#1e293b" roughness={0.6} />
          </mesh>
          <mesh position={[0, -0.05, 0.45]}>
            <boxGeometry args={[0.25, 0.36, 0.08]} />
            <meshStandardMaterial color="#475569" metalness={0.5} />
          </mesh>
          <mesh position={[0, -0.05, -0.45]}>
            <boxGeometry args={[0.25, 0.36, 0.08]} />
            <meshStandardMaterial color="#475569" metalness={0.5} />
          </mesh>
        </group>
      )}

      {/* Pelvis Root */}
      <group ref={pelvisRef} position={[0, 0.94, 0]}>
        <mesh castShadow>
          <boxGeometry args={[0.3, 0.14, 0.18]} />
          <meshStandardMaterial color={segColor(highlightCore || highlightQuads)} emissive={segEmissive(highlightCore)} roughness={0.45} />
        </mesh>

        {/* Spine & Upper Torso */}
        <group ref={spineRef} position={[0, 0.08, 0]}>
          <mesh position={[0, 0.14, 0]} castShadow>
            <cylinderGeometry args={[0.125, 0.13, 0.24, 16]} />
            <meshStandardMaterial color={segColor(highlightCore)} emissive={segEmissive(highlightCore)} roughness={0.45} />
          </mesh>
          <mesh position={[0, 0.36, 0]} castShadow>
            <boxGeometry args={[0.36, 0.24, 0.2]} />
            <meshStandardMaterial color={segColor(highlightChest)} emissive={segEmissive(highlightChest)} roughness={0.4} />
          </mesh>

          {/* Head */}
          <group ref={headRef} position={[0, 0.56, 0]}>
            <mesh position={[0, 0.11, 0]} castShadow>
              <sphereGeometry args={[0.11, 20, 20]} />
              <meshStandardMaterial color={matSkin} roughness={0.35} />
            </mesh>
            {/* Visor indicating forward gaze */}
            <mesh position={[0, 0.12, 0.09]}>
              <boxGeometry args={[0.13, 0.035, 0.04]} />
              <meshStandardMaterial color="#0ea5e9" emissive="#0284c7" emissiveIntensity={0.4} />
            </mesh>
          </group>

          {/* Left Arm */}
          <group ref={lShRef} position={[0.22, 0.44, 0]}>
            <mesh>
              <sphereGeometry args={[0.065, 14, 14]} />
              <meshStandardMaterial color={segColor(highlightShoulders)} emissive={segEmissive(highlightShoulders)} />
            </mesh>
            <mesh position={[0, -0.15, 0]} castShadow>
              <capsuleGeometry args={[0.05, 0.22, 8, 12]} />
              <meshStandardMaterial color={segColor(highlightArms || highlightShoulders)} emissive={segEmissive(highlightArms)} />
            </mesh>
            <group ref={lElRef} position={[0, -0.3, 0]}>
              <mesh>
                <sphereGeometry args={[0.048, 12, 12]} />
                <meshStandardMaterial color={matJoint} />
              </mesh>
              <mesh position={[0, -0.13, 0]} castShadow>
                <capsuleGeometry args={[0.042, 0.2, 8, 12]} />
                <meshStandardMaterial color={segColor(highlightArms)} emissive={segEmissive(highlightArms)} />
              </mesh>
              {flags.useDumbbells && (
                <group position={[0, -0.27, 0.02]}>
                  <mesh rotation={[0, 0, Math.PI / 2]}>
                    <cylinderGeometry args={[0.018, 0.018, 0.18, 10]} />
                    <meshStandardMaterial color="#64748b" metalness={0.7} />
                  </mesh>
                  <mesh position={[-0.08, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
                    <cylinderGeometry args={[0.055, 0.055, 0.04, 14]} />
                    <meshStandardMaterial color="#0f172a" />
                  </mesh>
                  <mesh position={[0.08, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
                    <cylinderGeometry args={[0.055, 0.055, 0.04, 14]} />
                    <meshStandardMaterial color="#0f172a" />
                  </mesh>
                </group>
              )}
            </group>
          </group>

          {/* Right Arm */}
          <group ref={rShRef} position={[-0.22, 0.44, 0]}>
            <mesh>
              <sphereGeometry args={[0.065, 14, 14]} />
              <meshStandardMaterial color={segColor(highlightShoulders)} emissive={segEmissive(highlightShoulders)} />
            </mesh>
            <mesh position={[0, -0.15, 0]} castShadow>
              <capsuleGeometry args={[0.05, 0.22, 8, 12]} />
              <meshStandardMaterial color={segColor(highlightArms || highlightShoulders)} emissive={segEmissive(highlightArms)} />
            </mesh>
            <group ref={rElRef} position={[0, -0.3, 0]}>
              <mesh>
                <sphereGeometry args={[0.048, 12, 12]} />
                <meshStandardMaterial color={matJoint} />
              </mesh>
              <mesh position={[0, -0.13, 0]} castShadow>
                <capsuleGeometry args={[0.042, 0.2, 8, 12]} />
                <meshStandardMaterial color={segColor(highlightArms)} emissive={segEmissive(highlightArms)} />
              </mesh>
              {flags.useDumbbells && (
                <group position={[0, -0.27, 0.02]}>
                  <mesh rotation={[0, 0, Math.PI / 2]}>
                    <cylinderGeometry args={[0.018, 0.018, 0.18, 10]} />
                    <meshStandardMaterial color="#64748b" metalness={0.7} />
                  </mesh>
                  <mesh position={[-0.08, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
                    <cylinderGeometry args={[0.055, 0.055, 0.04, 14]} />
                    <meshStandardMaterial color="#0f172a" />
                  </mesh>
                  <mesh position={[0.08, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
                    <cylinderGeometry args={[0.055, 0.055, 0.04, 14]} />
                    <meshStandardMaterial color="#0f172a" />
                  </mesh>
                </group>
              )}
            </group>
          </group>
        </group>

        {/* Left Leg */}
        <group ref={lHipRef} position={[0.1, -0.06, 0]}>
          <mesh>
            <sphereGeometry args={[0.062, 12, 12]} />
            <meshStandardMaterial color={matJoint} />
          </mesh>
          <mesh position={[0, -0.21, 0]} castShadow>
            <capsuleGeometry args={[0.065, 0.3, 8, 14]} />
            <meshStandardMaterial color={segColor(highlightQuads)} emissive={segEmissive(highlightQuads)} />
          </mesh>
          <group ref={lKneeRef} position={[0, -0.43, 0]}>
            <mesh>
              <sphereGeometry args={[0.055, 12, 12]} />
              <meshStandardMaterial color={matJoint} />
            </mesh>
            <mesh position={[0, -0.2, 0]} castShadow>
              <capsuleGeometry args={[0.05, 0.3, 8, 14]} />
              <meshStandardMaterial color={segColor(highlightCalves)} emissive={segEmissive(highlightCalves)} />
            </mesh>
            <mesh position={[0, -0.42, 0.05]} castShadow>
              <boxGeometry args={[0.09, 0.055, 0.18]} />
              <meshStandardMaterial color="#0f172a" />
            </mesh>
          </group>
        </group>

        {/* Right Leg */}
        <group ref={rHipRef} position={[-0.1, -0.06, 0]}>
          <mesh>
            <sphereGeometry args={[0.062, 12, 12]} />
            <meshStandardMaterial color={matJoint} />
          </mesh>
          <mesh position={[0, -0.21, 0]} castShadow>
            <capsuleGeometry args={[0.065, 0.3, 8, 14]} />
            <meshStandardMaterial color={segColor(highlightQuads)} emissive={segEmissive(highlightQuads)} />
          </mesh>
          <group ref={rKneeRef} position={[0, -0.43, 0]}>
            <mesh>
              <sphereGeometry args={[0.055, 12, 12]} />
              <meshStandardMaterial color={matJoint} />
            </mesh>
            <mesh position={[0, -0.2, 0]} castShadow>
              <capsuleGeometry args={[0.05, 0.3, 8, 14]} />
              <meshStandardMaterial color={segColor(highlightCalves)} emissive={segEmissive(highlightCalves)} />
            </mesh>
            <mesh position={[0, -0.42, 0.05]} castShadow>
              <boxGeometry args={[0.09, 0.055, 0.18]} />
              <meshStandardMaterial color="#0f172a" />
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
    <div
      data-testid="trainer-3d-fallback"
      className="flex h-full w-full flex-col items-center justify-center rounded-xl bg-slate-900 text-slate-200 p-6 text-center"
    >
      <Sparkles className="h-8 w-8 text-emerald-400 mb-2" />
      <p className="text-sm font-semibold">{exerciseName || "3D Humanoid Trainer"}</p>
      <p className="text-xs text-slate-400 mt-1 max-w-sm">
        Interactive Three.js skeletal rig initialized for clip <code className="text-emerald-300">{effectiveClip}</code>.
        Enable hardware WebGL in your browser for real-time 3D viewport rendering.
      </p>
    </div>
  );

  if (isPlaceholder) {
    return (
      <div
        data-testid="trainer-3d-placeholder"
        className={`flex ${heightClass} flex-col items-center justify-center rounded-2xl border border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-800 p-6 text-center`}
      >
        <AlertTriangle className="h-9 w-9 text-amber-600 mb-2" />
        <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
          3D Animation Asset Marked Placeholder
        </p>
        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 max-w-md">
          This exercise currently has status <code>placeholder</code> in Admin Animation Management. Link a verified GLB mesh or active skeletal rig clip to enable full 3D playback.
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="humanoid-trainer-3d"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-white overflow-hidden shadow-sm"
    >
      {/* Top Overlay Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900/90 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-xs font-semibold tracking-wide text-slate-100">
            {exerciseName || effectiveClip.replace(/_/g, " ").toUpperCase()}
          </span>
          <span
            data-testid="trainer-phase-badge"
            className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 border border-emerald-500/30"
          >
            {phaseLabel}
          </span>
        </div>

        {/* Camera angle selector */}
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
              className={`rounded-lg px-2 py-1 font-medium transition-colors cursor-pointer ${
                viewMode === mode
                  ? "bg-emerald-600 text-white"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive 3D Viewport */}
      <div className={`relative w-full ${heightClass}`}>
        <CanvasErrorBoundary fallback={fallbackCanvas}>
          <Canvas shadows camera={{ position: [2.25, 1.55, 2.35], fov: 42 }}>
            <color attach="background" args={["#090d16"]} />
            <ambientLight intensity={0.7} />
            <directionalLight position={[4, 7, 4]} intensity={1.35} castShadow />
            <directionalLight position={[-4, 3, -3]} intensity={0.5} color="#38bdf8" />
            <Grid
              args={[10, 10]}
              cellSize={0.5}
              sectionSize={2.0}
              cellColor="#1e293b"
              sectionColor="#334155"
              fadeDistance={10}
              position={[0, 0, 0]}
            />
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

        {!compact && highlights.length > 0 && (
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-1.5">
            {highlights.map((m) => (
              <span
                key={m}
                className="rounded-md bg-slate-900/80 border border-emerald-500/40 px-2 py-0.5 text-[10px] font-medium text-emerald-300"
              >
                {m}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Transport & Speed Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900 border-t border-slate-800 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause animation" : "Play animation"}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 font-semibold text-white cursor-pointer"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {playing ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            onClick={() => {
              setResetNonce((n) => n + 1);
              setPlaying(true);
            }}
            aria-label="Replay animation"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 font-medium text-slate-200 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Replay
          </button>
          <button
            type="button"
            onClick={() => setShowHighlights((h) => !h)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium cursor-pointer ${
              showHighlights ? "bg-emerald-900/60 text-emerald-300 border border-emerald-700" : "bg-slate-800 text-slate-400"
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            {showHighlights ? "Muscles On" : "Muscles Off"}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <Gauge className="h-3.5 w-3.5 text-slate-400" />
          {[0.25, 0.5, 1, 1.5].map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => setSpeed(sp)}
              className={`rounded-md px-2 py-1 font-medium cursor-pointer ${
                speed === sp
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              {sp === 0.25 ? "0.25x Slow" : `${sp}x`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
