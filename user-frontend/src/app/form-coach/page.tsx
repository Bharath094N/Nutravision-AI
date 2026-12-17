"use client";

import React, { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";
import { UserShell } from "@/components/UserShell";
import { AIFormCoach } from "@/components/AIFormCoach";
import { HumanoidTrainer3D } from "@/components/HumanoidTrainer3D";
import { Card, CardContent, Select } from "@/components/ui/primitives";

const DEFAULT_OPTIONS = [
  { clip_key: "squats", name: "Bodyweight Squats" },
  { clip_key: "push_ups", name: "Push-Ups" },
  { clip_key: "planks", name: "Forearm Plank" },
  { clip_key: "lunges", name: "Alternating Lunges" },
  { clip_key: "bicep_curls", name: "Dumbbell Bicep Curls" },
  { clip_key: "shoulder_press", name: "Overhead Shoulder Press" },
  { clip_key: "deadlifts", name: "Romanian Deadlifts" },
];

export default function FormCoachPage() {
  const [selectedKey, setSelectedKey] = useState("squats");
  const [selectedName, setSelectedName] = useState("Bodyweight Squats");
  const [options, setOptions] = useState(DEFAULT_OPTIONS);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search);
      const ex = p.get("exercise");
      const nm = p.get("name");
      if (ex) setSelectedKey(ex);
      if (nm) setSelectedName(nm);
    }
    void (async () => {
      try {
        const res = await apiRequest<{ items: Array<{ name: string; animation_clip_key: string }> }>("/fitness/exercises?limit=30");
        if (res.items?.length) {
          setOptions(res.items.map((x) => ({ clip_key: x.animation_clip_key, name: x.name })));
        }
      } catch {
        // fallback defaults
      }
    })();
  }, []);

  return (
    <UserShell
      title="AI Workout Form Coach"
      subtitle="Optional local computer-vision pose feedback & side-by-side 3D reference posture"
    >
      <div className="space-y-6">
        <Card>
          <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">Select Target Movement</p>
              <p className="text-xs text-slate-500">Rules check movement depth, joint alignment, torso angle, and keypoint confidence.</p>
            </div>
            <div className="w-full sm:w-72">
              <Select
                value={selectedKey}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  const match = options.find((o) => o.clip_key === nextKey);
                  setSelectedKey(nextKey);
                  setSelectedName(match?.name || nextKey);
                }}
              >
                {options.map((o) => (
                  <option key={`${o.clip_key}-${o.name}`} value={o.clip_key}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </div>
          </CardContent>
        </Card>

        <AIFormCoach exerciseKey={selectedKey} exerciseName={selectedName} />

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
            3D Reference Demonstration — Compare Side-by-Side
          </p>
          <HumanoidTrainer3D
            clipKey={selectedKey}
            exerciseName={selectedName}
            compact
            heightClass="h-[280px]"
          />
        </div>
      </div>
    </UserShell>
  );
}
