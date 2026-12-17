import React, { useEffect, useRef, useState } from "react";
import { PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { ExpoWebGLRenderingContext, GLView } from "expo-gl";
import * as THREE from "three";
import { useThemeStore } from "@/store/themeStore";
import type { ExerciseAnimationMeta } from "@/types/api";

export type CameraViewMode = "front" | "side" | "three_quarter";

interface JointPose {
  pelvisPos: [number, number, number];
  pelvisRot: [number, number, number];
  spineRot: [number, number, number];
  headRot: [number, number, number];
  lShRot: [number, number, number];
  rShRot: [number, number, number];
  lElRot: [number, number, number];
  rElRot: [number, number, number];
  lHipRot: [number, number, number];
  rHipRot: [number, number, number];
  lKneeRot: [number, number, number];
  rKneeRot: [number, number, number];
  phaseLabel: string;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function evaluateMobileHumanoidPose(clipKey: string, cycle: number): JointPose {
  const s = Math.sin(cycle * Math.PI * 2);
  const c01 = 0.5 - 0.5 * Math.cos(cycle * Math.PI * 2);
  const key = (clipKey || "squats").toLowerCase().replace(/[-\s]+/g, "_");

  const base: JointPose = {
    pelvisPos: [0, 0.94, 0],
    pelvisRot: [0, 0, 0],
    spineRot: [0, 0, 0],
    headRot: [0, 0, 0],
    lShRot: [0.08, 0, 0.14],
    rShRot: [0.08, 0, -0.14],
    lElRot: [-0.15, 0, 0],
    rElRot: [-0.15, 0, 0],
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
      lShRot: [-c01 * 1.2, 0, 0.12],
      rShRot: [-c01 * 1.2, 0, -0.12],
      lHipRot: [-c01 * 1.28, 0, 0.08],
      rHipRot: [-c01 * 1.28, 0, -0.08],
      lKneeRot: [c01 * 1.48, 0, 0],
      rKneeRot: [c01 * 1.48, 0, 0],
      phaseLabel: c01 > 0.75 ? "Parallel Depth" : c01 < 0.2 ? "Tall Stance" : "Squat Descent/Drive",
    };
  }
  if (key.includes("push_up") || key.includes("pushup")) {
    return {
      ...base,
      pelvisPos: [0, 0.42 - c01 * 0.24, 0],
      pelvisRot: [1.38, 0, 0],
      headRot: [-0.7, 0, 0],
      lShRot: [-1.15 - c01 * 0.35, 0, 0.45],
      rShRot: [-1.15 - c01 * 0.35, 0, -0.45],
      lElRot: [-0.15 - c01 * 1.45, 0, 0],
      rElRot: [-0.15 - c01 * 1.45, 0, 0],
      phaseLabel: c01 > 0.75 ? "Bottom Chest Hover" : "Push-Up Plank Line",
    };
  }
  if (key.includes("lunge")) {
    const mag = Math.abs(s);
    const leftForward = s >= 0;
    return {
      ...base,
      pelvisPos: [0, 0.94 - mag * 0.26, 0],
      lElRot: [-0.8, 0, 0],
      rElRot: [-0.8, 0, 0],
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
      lShRot: [-1.35, 0, 0.1],
      rShRot: [-1.35, 0, -0.1],
      lElRot: [-1.45, 0, 0],
      rElRot: [-1.45, 0, 0],
      phaseLabel: "Isometric Core Hold",
    };
  }
  if (key.includes("jumping_jack")) {
    return {
      ...base,
      pelvisPos: [0, 0.94 + c01 * 0.14, 0],
      lShRot: [0, 0, 0.12 + c01 * 2.55],
      rShRot: [0, 0, -0.12 - c01 * 2.55],
      lHipRot: [0, 0, 0.04 + c01 * 0.42],
      rHipRot: [0, 0, -0.04 - c01 * 0.42],
      phaseLabel: c01 > 0.65 ? "Overhead Jump" : "Center Landing",
    };
  }
  if (key.includes("burpee")) {
    const j = Math.sin(cycle * Math.PI);
    return {
      ...base,
      pelvisPos: [0, cycle < 0.5 ? lerp(0.94, 0.34, c01) : 0.94 + j * 0.25, 0],
      pelvisRot: [cycle > 0.25 && cycle < 0.6 ? 1.35 : 0, 0, 0],
      lShRot: [cycle > 0.25 && cycle < 0.6 ? -1.25 : 0, 0, cycle >= 0.6 ? 2.2 * j : 0.18],
      rShRot: [cycle > 0.25 && cycle < 0.6 ? -1.25 : 0, 0, cycle >= 0.6 ? -2.2 * j : -0.18],
      phaseLabel: cycle < 0.25 ? "Squat Drop" : cycle < 0.6 ? "Plank Phase" : "Vertical Hop",
    };
  }
  if (key.includes("bicep_curl")) {
    const flex = 0.2 + c01 * 1.95;
    return { ...base, lElRot: [-flex, 0, 0], rElRot: [-flex, 0, 0], phaseLabel: "Strict Elbow Curl" };
  }
  if (key.includes("shoulder_press") || key.includes("overhead")) {
    return {
      ...base,
      lShRot: [lerp(-0.5, -0.15, c01), 0, lerp(0.65, 2.75, c01)],
      rShRot: [lerp(-0.5, -0.15, c01), 0, lerp(-0.65, -2.75, c01)],
      lElRot: [-lerp(1.75, 0.12, c01), 0, 0],
      rElRot: [-lerp(1.75, 0.12, c01), 0, 0],
      phaseLabel: c01 > 0.75 ? "Overhead Lockout" : "Press Drive",
    };
  }
  if (key.includes("bench")) {
    return {
      ...base,
      pelvisPos: [0, 0.56, -0.1],
      pelvisRot: [-1.54, 0, 0],
      lShRot: [lerp(-1.45, -0.85, c01), 0, lerp(0.35, 1.05, c01)],
      rShRot: [lerp(-1.45, -0.85, c01), 0, lerp(-0.35, -1.05, c01)],
      lElRot: [-lerp(0.12, 1.55, c01), 0, 0],
      rElRot: [-lerp(0.12, 1.55, c01), 0, 0],
      lHipRot: [1.1, 0, 0.12],
      rHipRot: [1.1, 0, -0.12],
      lKneeRot: [1.25, 0, 0],
      rKneeRot: [1.25, 0, 0],
      phaseLabel: "Chest Press Cycle",
    };
  }
  if (key.includes("crunch")) {
    return {
      ...base,
      pelvisPos: [0, 0.18, 0],
      pelvisRot: [-1.45, 0, 0],
      spineRot: [0.42, s * 0.45, 0],
      lShRot: [-2.1, 0, 0.65],
      rShRot: [-2.1, 0, -0.65],
      lElRot: [-1.6, 0, 0],
      rElRot: [-1.6, 0, 0],
      lHipRot: [-0.85 - Math.max(0, s) * 0.75, 0, 0.08],
      rHipRot: [-0.85 - Math.max(0, -s) * 0.75, 0, -0.08],
      lKneeRot: [0.4 + Math.max(0, s) * 1.4, 0, 0],
      rKneeRot: [0.4 + Math.max(0, -s) * 1.4, 0, 0],
      phaseLabel: "Oblique Rotation",
    };
  }
  if (key.includes("mountain")) {
    return {
      ...base,
      pelvisPos: [0, 0.44, 0],
      pelvisRot: [1.4, 0, 0],
      headRot: [-0.8, 0, 0],
      lShRot: [-1.25, 0, 0.12],
      rShRot: [-1.25, 0, -0.12],
      lHipRot: [-Math.max(0, s) * 1.45, 0, 0.04],
      rHipRot: [-Math.max(0, -s) * 1.45, 0, -0.04],
      lKneeRot: [Math.max(0, s) * 1.75, 0, 0],
      rKneeRot: [Math.max(0, -s) * 1.75, 0, 0],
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
      lShRot: [-hinge * 0.9, 0, 0.08],
      rShRot: [-hinge * 0.9, 0, -0.08],
      lHipRot: [-hinge * 0.55, 0, 0.04],
      rHipRot: [-hinge * 0.55, 0, -0.04],
      lKneeRot: [c01 * 0.34, 0, 0],
      rKneeRot: [c01 * 0.34, 0, 0],
      phaseLabel: "Romanian Hip Hinge",
    };
  }
  if (key.includes("yoga") || key.includes("stretch") || key.includes("recovery")) {
    return {
      ...base,
      spineRot: [c01 * 1.05, 0, 0],
      lShRot: [lerp(-2.5, -0.9, c01), 0, lerp(0.3, 0.15, c01)],
      rShRot: [lerp(-2.5, -0.9, c01), 0, lerp(-0.3, -0.15, c01)],
      lHipRot: [-c01 * 0.6, 0, 0.05],
      rHipRot: [-c01 * 0.6, 0, -0.05],
      phaseLabel: "Mobility Flow",
    };
  }
  return base;
}

function matchMuscle(muscles: string[], keys: string[]): boolean {
  const joined = muscles.join(" ").toLowerCase();
  return keys.some((k) => joined.includes(k));
}

export function HumanoidTrainer3DMobile({
  clipKey,
  exerciseName,
  muscleGroups = [],
  animation,
  height = 290,
}: {
  clipKey: string;
  exerciseName: string;
  muscleGroups?: string[];
  animation?: ExerciseAnimationMeta | null;
  height?: number;
}) {
  const colors = useThemeStore((s) => s.colors);
  const effectiveClip = animation?.clip_key || clipKey || "squats";
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [viewMode, setViewMode] = useState<CameraViewMode>(animation?.default_camera_view || "three_quarter");
  const [showHighlights, setShowHighlights] = useState(true);
  const [phaseLabel, setPhaseLabel] = useState("Starting Position");
  const [glError, setGlError] = useState<string | null>(null);

  const playingRef = useRef(playing);
  const speedRef = useRef(speed);
  const viewRef = useRef(viewMode);
  const highlightsRef = useRef(showHighlights);
  const musclesRef = useRef(animation?.muscle_highlights?.length ? animation.muscle_highlights : muscleGroups);
  const clipRef = useRef(effectiveClip);
  const orbitYawRef = useRef(0);
  const orbitStartRef = useRef(0);
  const cycleRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const cleanupGlRef = useRef<(() => void) | null>(null);

  useEffect(() => { playingRef.current = playing; }, [playing]);
  useEffect(() => { speedRef.current = speed; }, [speed]);
  useEffect(() => { viewRef.current = viewMode; }, [viewMode]);
  useEffect(() => { highlightsRef.current = showHighlights; }, [showHighlights]);
  useEffect(() => {
    musclesRef.current = animation?.muscle_highlights?.length ? animation.muscle_highlights : muscleGroups;
  }, [animation, muscleGroups]);
  useEffect(() => {
    clipRef.current = effectiveClip;
    cycleRef.current = 0;
  }, [effectiveClip]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      cleanupGlRef.current?.();
      cleanupGlRef.current = null;
    };
  }, []);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        orbitStartRef.current = orbitYawRef.current;
      },
      onPanResponderMove: (_, gestureState) => {
        orbitYawRef.current = orbitStartRef.current + gestureState.dx * 0.012;
      },
    })
  ).current;

  if (animation?.status === "placeholder") {
    return (
      <View
        testID="mobile-3d-placeholder"
        style={[
          styles.placeholderBox,
          { height, backgroundColor: colors.amberBg, borderColor: colors.amber },
        ]}
      >
        <Text style={{ fontWeight: "700", fontSize: 14, color: colors.amber }}>
          3D Animation Marked Placeholder
        </Text>
        <Text style={{ fontSize: 12, color: colors.text, textAlign: "center", marginTop: 6 }}>
          Admin marked this asset as placeholder pending custom rig/GLB activation. Follow step-by-step form instructions below.
        </Text>
      </View>
    );
  }

  const onContextCreate = async (gl: ExpoWebGLRenderingContext) => {
    try {
      cleanupGlRef.current?.();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      const width = gl.drawingBufferWidth || 640;
      const heightPx = gl.drawingBufferHeight || 480;
      const canvasShim = {
        width,
        height: heightPx,
        style: {},
        addEventListener: () => {},
        removeEventListener: () => {},
        clientWidth: width,
        clientHeight: heightPx,
      } as unknown as HTMLCanvasElement;

      const renderer = new THREE.WebGLRenderer({ canvas: canvasShim, context: gl as unknown as WebGLRenderingContext, antialias: true });
      renderer.setSize(width, heightPx, false);
      renderer.setClearColor(0x090d16, 1);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, width / heightPx, 0.1, 40);

      const ambient = new THREE.AmbientLight(0xffffff, 0.75);
      const dir1 = new THREE.DirectionalLight(0xffffff, 1.35);
      dir1.position.set(4, 7, 4);
      const dir2 = new THREE.DirectionalLight(0x38bdf8, 0.5);
      dir2.position.set(-4, 3, -3);
      scene.add(ambient, dir1, dir2);

      const grid = new THREE.GridHelper(8, 12, 0x334155, 0x1e293b);
      scene.add(grid);

      const matNormal = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45 });
      const matHighlight = new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x059669, roughness: 0.35 });
      const matSkin = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35 });
      const matVisor = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7 });

      const highlightTargets: Array<{ mesh: THREE.Mesh; keys: string[] }> = [];
      const regMesh = (geom: THREE.BufferGeometry, keys?: string[]) => {
        const useHl = keys ? highlightsRef.current && matchMuscle(musclesRef.current, keys) : false;
        const mesh = new THREE.Mesh(geom, useHl ? matHighlight : matNormal);
        if (keys) highlightTargets.push({ mesh, keys });
        return mesh;
      };

      // Build articulated humanoid rig
      const pelvis = new THREE.Group();
      const pelvisMesh = regMesh(new THREE.BoxGeometry(0.3, 0.14, 0.18), ["core", "abs", "glute", "leg"]);
      pelvis.add(pelvisMesh);

      const spine = new THREE.Group();
      spine.position.set(0, 0.08, 0);
      const waistMesh = regMesh(new THREE.CylinderGeometry(0.125, 0.13, 0.24, 14), ["core", "abs", "back"]);
      waistMesh.position.set(0, 0.14, 0);
      const chestMesh = regMesh(new THREE.BoxGeometry(0.36, 0.24, 0.2), ["chest", "pec"]);
      chestMesh.position.set(0, 0.36, 0);
      spine.add(waistMesh, chestMesh);

      const head = new THREE.Group();
      head.position.set(0, 0.56, 0);
      const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 16), matSkin);
      headMesh.position.set(0, 0.11, 0);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.035, 0.04), matVisor);
      visor.position.set(0, 0.12, 0.09);
      head.add(headMesh, visor);
      spine.add(head);

      const makeArm = (sideSign: number) => {
        const sh = new THREE.Group();
        sh.position.set(0.22 * sideSign, 0.44, 0);
        const upper = regMesh(new THREE.CapsuleGeometry(0.05, 0.22, 6, 10), ["arm", "shoulder", "bicep", "tricep"]);
        upper.position.set(0, -0.15, 0);
        const el = new THREE.Group();
        el.position.set(0, -0.3, 0);
        const fore = regMesh(new THREE.CapsuleGeometry(0.042, 0.2, 6, 10), ["arm", "bicep", "forearm"]);
        fore.position.set(0, -0.13, 0);
        el.add(fore);
        sh.add(upper, el);
        return { sh, el };
      };
      const lArm = makeArm(1);
      const rArm = makeArm(-1);
      spine.add(lArm.sh, rArm.sh);
      pelvis.add(spine);

      const makeLeg = (sideSign: number) => {
        const hip = new THREE.Group();
        hip.position.set(0.1 * sideSign, -0.06, 0);
        const thigh = regMesh(new THREE.CapsuleGeometry(0.065, 0.3, 6, 10), ["quad", "glute", "leg", "hamstring", "full body"]);
        thigh.position.set(0, -0.21, 0);
        const knee = new THREE.Group();
        knee.position.set(0, -0.43, 0);
        const shin = regMesh(new THREE.CapsuleGeometry(0.05, 0.3, 6, 10), ["calv", "cardio", "leg", "full body"]);
        shin.position.set(0, -0.2, 0);
        knee.add(shin);
        hip.add(thigh, knee);
        return { hip, knee };
      };
      const lLeg = makeLeg(1);
      const rLeg = makeLeg(-1);
      pelvis.add(lLeg.hip, rLeg.hip);
      scene.add(pelvis);

      let disposed = false;
      cleanupGlRef.current = () => {
        disposed = true;
        scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry?.dispose();
          }
        });
        matNormal.dispose();
        matHighlight.dispose();
        matSkin.dispose();
        matVisor.dispose();
        grid.dispose();
        renderer.dispose();
      };

      let lastTime = Date.now();
      let lastPhase = "";
      let lastHighlightState = highlightsRef.current;
      let lastMuscleSig = musclesRef.current.join(",");

      const renderLoop = () => {
        if (disposed) return;
        const now = Date.now();
        const dt = Math.min(0.1, (now - lastTime) / 1000);
        lastTime = now;

        const nextMuscleSig = musclesRef.current.join(",");
        if (highlightsRef.current !== lastHighlightState || nextMuscleSig !== lastMuscleSig) {
          lastHighlightState = highlightsRef.current;
          lastMuscleSig = nextMuscleSig;
          for (const item of highlightTargets) {
            item.mesh.material =
              lastHighlightState && matchMuscle(musclesRef.current, item.keys) ? matHighlight : matNormal;
          }
        }

        if (playingRef.current) {
          cycleRef.current = (cycleRef.current + dt * 0.42 * speedRef.current) % 1;
        }
        const pose = evaluateMobileHumanoidPose(clipRef.current, cycleRef.current);
        if (pose.phaseLabel !== lastPhase) {
          lastPhase = pose.phaseLabel;
          setPhaseLabel(pose.phaseLabel);
        }

        pelvis.position.set(...pose.pelvisPos);
        pelvis.rotation.set(...pose.pelvisRot);
        spine.rotation.set(...pose.spineRot);
        head.rotation.set(...pose.headRot);
        lArm.sh.rotation.set(...pose.lShRot);
        rArm.sh.rotation.set(...pose.rShRot);
        lArm.el.rotation.set(...pose.lElRot);
        rArm.el.rotation.set(...pose.rElRot);
        lLeg.hip.rotation.set(...pose.lHipRot);
        rLeg.hip.rotation.set(...pose.rHipRot);
        lLeg.knee.rotation.set(...pose.lKneeRot);
        rLeg.knee.rotation.set(...pose.rKneeRot);

        const baseAngle =
          viewRef.current === "front" ? 0 : viewRef.current === "side" ? Math.PI / 2 : Math.PI / 4;
        const yaw = baseAngle + orbitYawRef.current;
        const dist = 3.2;
        camera.position.set(Math.sin(yaw) * dist, 1.4, Math.cos(yaw) * dist);
        camera.lookAt(0, 0.88, 0);

        renderer.render(scene, camera);
        gl.endFrameEXP();
        rafRef.current = requestAnimationFrame(renderLoop);
      };
      renderLoop();
    } catch (e) {
      setGlError(e instanceof Error ? e.message : "OpenGL 3D rendering unavailable on this device.");
    }
  };

  return (
    <View testID="humanoid-trainer-mobile" style={styles.container}>
      {/* Top Overlay Header */}
      <View style={styles.topBar}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
          <View style={styles.liveDot} />
          <Text numberOfLines={1} style={styles.titleText}>
            {exerciseName}
          </Text>
          <View style={styles.phasePill}>
            <Text style={styles.phaseText}>{phaseLabel}</Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 4 }}>
          {(
            [
              ["front", "Front"],
              ["side", "Side"],
              ["three_quarter", "3/4"],
            ] as [CameraViewMode, string][]
          ).map(([mode, lbl]) => (
            <Pressable
              key={mode}
              onPress={() => {
                setViewMode(mode);
                orbitYawRef.current = 0;
              }}
              style={[styles.chipBtn, viewMode === mode && { backgroundColor: "#059669" }]}
            >
              <Text style={styles.chipText}>{lbl}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* GLView 3D Viewport */}
      <View {...panResponder.panHandlers} style={{ height, backgroundColor: "#090d16" }}>
        {glError ? (
          <View style={styles.fallbackCenter}>
            <Text style={{ color: "#10b981", fontWeight: "700", fontSize: 13 }}>
              3D WebGL Context Fallback ({effectiveClip})
            </Text>
            <Text style={{ color: "#cbd5e1", fontSize: 11, textAlign: "center", marginTop: 4 }}>
              {glError}
            </Text>
          </View>
        ) : (
          <GLView style={{ flex: 1 }} onContextCreate={onContextCreate} />
        )}
      </View>

      {/* Bottom Transport Controls */}
      <View style={styles.bottomBar}>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Pressable
            accessibilityLabel={playing ? "Pause 3D" : "Play 3D"}
            onPress={() => setPlaying((p) => !p)}
            style={[styles.chipBtn, { backgroundColor: "#059669", paddingHorizontal: 12 }]}
          >
            <Text style={[styles.chipText, { fontWeight: "700" }]}>{playing ? "Pause" : "Play"}</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Replay 3D"
            onPress={() => {
              cycleRef.current = 0;
              setPlaying(true);
            }}
            style={styles.chipBtn}
          >
            <Text style={styles.chipText}>Replay</Text>
          </Pressable>
          <Pressable
            onPress={() => setShowHighlights((h) => !h)}
            style={[styles.chipBtn, showHighlights && { backgroundColor: "#064e3b" }]}
          >
            <Text style={styles.chipText}>{showHighlights ? "Muscles On" : "Muscles Off"}</Text>
          </Pressable>
        </View>
        <View style={{ flexDirection: "row", gap: 4 }}>
          {[0.25, 0.5, 1, 1.5].map((sp) => (
            <Pressable
              key={sp}
              onPress={() => setSpeed(sp)}
              style={[styles.chipBtn, speed === sp && { backgroundColor: "#4f46e5" }]}
            >
              <Text style={styles.chipText}>{sp === 0.25 ? "0.25x" : `${sp}x`}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: "#090d16",
    borderWidth: 1,
    borderColor: "#1e293b",
  },
  placeholderBox: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#0f172a",
    gap: 8,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#34d399",
  },
  titleText: {
    color: "#ffffff",
    fontWeight: "700",
    fontSize: 12,
    flexShrink: 1,
  },
  phasePill: {
    backgroundColor: "#064e3b",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  phaseText: {
    color: "#6ee7b7",
    fontSize: 10,
    fontWeight: "700",
  },
  bottomBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#0f172a",
  },
  chipBtn: {
    backgroundColor: "#1e293b",
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  chipText: {
    color: "#f8fafc",
    fontSize: 11,
    fontWeight: "600",
  },
  fallbackCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
});
