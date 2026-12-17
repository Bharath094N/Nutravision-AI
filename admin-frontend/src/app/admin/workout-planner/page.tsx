"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Globe, GripVertical, Plus, Save, Trash2 } from "lucide-react";
import { adminApiRequest, ApiError } from "@/lib/api";
import { AdminShell } from "@/components/AdminShell";
import { Alert, Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from "@/components/ui/primitives";

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

interface CatalogExercise {
  id: string;
  name: string;
  category: string;
  difficulty: string;
}

interface PlanExercise {
  exercise_id: string;
  exercise_name: string;
  sets: number;
  reps: string;
  rest_seconds: number;
  order_index: number;
  section: "warmup" | "main" | "cooldown";
}

interface DayState {
  day_of_week: string;
  title: string;
  focus_area: string;
  is_rest_day: boolean;
  warmup_notes: string;
  cooldown_notes: string;
  exercises: PlanExercise[];
}

interface WorkoutPlanDoc {
  id: string;
  title: string;
  description: string;
  goal_type: string;
  difficulty: "beginner" | "intermediate" | "advanced";
  is_published: boolean;
  is_default: boolean;
  days: Array<{
    day_of_week: string;
    title: string;
    focus_area?: string;
    is_rest_day?: boolean;
    warmup_notes?: string;
    cooldown_notes?: string;
    exercises: Array<{
      exercise_id: string;
      sets: number;
      reps: string;
      rest_seconds: number;
      section?: "warmup" | "main" | "cooldown";
      exercise?: { name: string };
    }>;
  }>;
}

function makeEmptyDays(): DayState[] {
  return DAYS.map((d) => ({
    day_of_week: d,
    title: d === "sunday" ? "Recovery & Stretching" : `${d.charAt(0).toUpperCase() + d.slice(1)} Training`,
    focus_area: d === "sunday" ? "Recovery" : "Full Body",
    is_rest_day: d === "sunday",
    warmup_notes: "5 min dynamic warm-up.",
    cooldown_notes: "5 min stretching & hydration.",
    exercises: [],
  }));
}

export default function AdminWorkoutPlannerPage() {
  const [plans, setPlans] = useState<WorkoutPlanDoc[]>([]);
  const [catalog, setCatalog] = useState<CatalogExercise[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [title, setTitle] = useState("New Weekly Workout Plan");
  const [description, setDescription] = useState("");
  const [difficulty, setDifficulty] = useState<"beginner" | "intermediate" | "advanced">("beginner");
  const [isDefault, setIsDefault] = useState(true);
  const [isPublished, setIsPublished] = useState(false);
  const [days, setDays] = useState<DayState[]>(makeEmptyDays());
  const [activeDay, setActiveDay] = useState<string>("monday");
  const [dragCatalogEx, setDragCatalogEx] = useState<CatalogExercise | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadPlanIntoEditor = useCallback((p: WorkoutPlanDoc) => {
    setSelectedPlanId(p.id);
    setTitle(p.title);
    setDescription(p.description || "");
    setDifficulty(p.difficulty || "beginner");
    setIsDefault(Boolean(p.is_default));
    setIsPublished(Boolean(p.is_published));
    const mapped = DAYS.map((dow) => {
      const found = p.days?.find((x) => x.day_of_week === dow);
      return {
        day_of_week: dow,
        title: found?.title || `${dow.charAt(0).toUpperCase() + dow.slice(1)} Workout`,
        focus_area: found?.focus_area || "Strength",
        is_rest_day: Boolean(found?.is_rest_day),
        warmup_notes: found?.warmup_notes || "5 min dynamic warm-up.",
        cooldown_notes: found?.cooldown_notes || "5 min static stretch.",
        exercises: (found?.exercises || []).map((ex, idx) => ({
          exercise_id: ex.exercise_id,
          exercise_name: ex.exercise?.name || "Exercise",
          sets: ex.sets || 3,
          reps: ex.reps || "10-12",
          rest_seconds: ex.rest_seconds ?? 45,
          order_index: idx,
          section: ex.section || "main",
        })),
      };
    });
    setDays(mapped);
  }, []);

  const initialLoadedRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const [pRes, eRes] = await Promise.all([
        adminApiRequest<{ items: WorkoutPlanDoc[] }>("/admin/workout-plans"),
        adminApiRequest<{ items: CatalogExercise[] }>("/admin/exercises"),
      ]);
      setPlans(pRes.items || []);
      setCatalog(eRes.items || []);
      if (!initialLoadedRef.current && pRes.items?.length) {
        initialLoadedRef.current = true;
        loadPlanIntoEditor(pRes.items[0]);
      } else {
        initialLoadedRef.current = true;
      }
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Could not load workout planner data.");
    }
  }, [loadPlanIntoEditor]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const addExerciseToDay = (dow: string, ex: CatalogExercise) => {
    setDays((prev) =>
      prev.map((d) =>
        d.day_of_week === dow
          ? {
              ...d,
              is_rest_day: false,
              exercises: [
                ...d.exercises,
                {
                  exercise_id: ex.id,
                  exercise_name: ex.name,
                  sets: 3,
                  reps: "10-12",
                  rest_seconds: 45,
                  order_index: d.exercises.length,
                  section: "main",
                },
              ],
            }
          : d
      )
    );
  };

  const moveExercise = (dow: string, index: number, dir: -1 | 1) => {
    setDays((prev) =>
      prev.map((d) => {
        if (d.day_of_week !== dow) return d;
        const target = index + dir;
        if (target < 0 || target >= d.exercises.length) return d;
        const nextEx = [...d.exercises];
        const tmp = nextEx[index];
        nextEx[index] = nextEx[target];
        nextEx[target] = tmp;
        return { ...d, exercises: nextEx.map((x, i) => ({ ...x, order_index: i })) };
      })
    );
  };

  const handleSavePlan = async () => {
    setErr(null);
    setMsg(null);
    const payload = {
      title,
      description,
      goal_type: "general_fitness",
      difficulty,
      duration_weeks: 4,
      is_default: isDefault,
      days: days.map((d) => ({
        ...d,
        exercises: d.exercises.map((x, idx) => ({
          exercise_id: x.exercise_id,
          sets: Number(x.sets) || 3,
          reps: x.reps || "10-12",
          rest_seconds: Number(x.rest_seconds) || 45,
          order_index: idx,
          section: x.section,
        })),
      })),
    };
    try {
      if (selectedPlanId) {
        const res = await adminApiRequest<{ plan: WorkoutPlanDoc }>(`/admin/workout-plans/${selectedPlanId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setMsg(`Saved Monday–Sunday schedule for '${res.plan.title}'.`);
      } else {
        const res = await adminApiRequest<{ plan: WorkoutPlanDoc }>("/admin/workout-plans", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setSelectedPlanId(res.plan.id);
        setMsg(`Created new weekly workout plan '${res.plan.title}'.`);
      }
      await refresh();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Could not save workout plan.");
    }
  };

  const handleTogglePublish = async () => {
    if (!selectedPlanId) return;
    try {
      const nextPub = !isPublished;
      await adminApiRequest(`/admin/workout-plans/${selectedPlanId}/publish?is_published=${nextPub}`, {
        method: "POST",
      });
      setIsPublished(nextPub);
      setMsg(nextPub ? "Workout plan published to users!" : "Workout plan unpublished.");
      await refresh();
    } catch (error) {
      setErr(error instanceof ApiError ? error.detail : "Could not toggle publish status.");
    }
  };

  const activeDayObj = days.find((d) => d.day_of_week === activeDay) || days[0];

  return (
    <AdminShell
      title="Weekly Workout Planner (Mon–Sun)"
      subtitle="Drag and drop exercises onto Monday through Sunday, tune sets/reps/rest, and publish live to users"
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSelectedPlanId(null);
              setTitle("New Custom 7-Day Plan");
              setIsPublished(false);
              setDays(makeEmptyDays());
            }}
          >
            <Plus className="h-4 w-4" /> New Plan
          </Button>
          <Button size="sm" onClick={handleSavePlan}>
            <Save className="h-4 w-4" /> Save Plan
          </Button>
          {selectedPlanId && (
            <Button size="sm" variant={isPublished ? "danger" : "secondary"} onClick={handleTogglePublish}>
              <Globe className="h-4 w-4" /> {isPublished ? "Unpublish" : "Publish to Users"}
            </Button>
          )}
        </div>
      }
    >
      {msg && <Alert tone="success" className="mb-4">{msg}</Alert>}
      {err && <Alert tone="error" className="mb-4">{err}</Alert>}

      {/* Plan selector & Metadata */}
      <Card className="mb-6">
        <CardContent className="p-4 grid gap-3 sm:grid-cols-4 items-end text-xs">
          <div>
            <label className="block font-medium text-slate-600 mb-1">Load Existing Plan</label>
            <Select
              value={selectedPlanId || ""}
              onChange={(e) => {
                const found = plans.find((p) => p.id === e.target.value);
                if (found) loadPlanIntoEditor(found);
              }}
            >
              <option value="">-- New Unsaved Plan --</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} {p.is_published ? "(Published)" : "(Draft)"}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block font-medium text-slate-600 mb-1">Plan Title</label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="block font-medium text-slate-600 mb-1">Difficulty</label>
            <Select value={difficulty} onChange={(e) => setDifficulty(e.target.value as WorkoutPlanDoc["difficulty"])}>
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-2 pb-2">
            <label className="flex items-center gap-2 font-medium text-slate-700">
              <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
              Default Global Plan
            </label>
            <Badge tone={isPublished ? "emerald" : "amber"}>{isPublished ? "Live" : "Draft"}</Badge>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Draggable Catalog Palette */}
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle>Exercise Palette</CardTitle>
            <CardDescription>Drag any exercise onto a day card, or click + to add to {activeDay}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 max-h-[600px] overflow-y-auto">
            {catalog.map((ex) => (
              <div
                key={ex.id}
                draggable
                onDragStart={() => setDragCatalogEx(ex)}
                className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing hover:border-indigo-400"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <GripVertical className="h-4 w-4 text-slate-400 shrink-0" />
                  <div className="truncate">
                    <p className="font-semibold text-slate-900 truncate">{ex.name}</p>
                    <p className="text-[11px] text-slate-500">{ex.category} · {ex.difficulty}</p>
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => addExerciseToDay(activeDay, ex)}>
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Mon-Sun Planner + Active Day Exercise Order */}
        <div className="lg:col-span-8 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {days.map((d) => (
              <div
                key={d.day_of_week}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragCatalogEx) {
                    addExerciseToDay(d.day_of_week, dragCatalogEx);
                    setActiveDay(d.day_of_week);
                    setDragCatalogEx(null);
                  }
                }}
                onClick={() => setActiveDay(d.day_of_week)}
                className={`rounded-xl border p-2.5 text-xs cursor-pointer transition ${
                  activeDay === d.day_of_week
                    ? "border-indigo-600 bg-indigo-50 ring-1 ring-indigo-500"
                    : "border-slate-200 bg-white hover:border-indigo-300"
                }`}
              >
                <p className="font-bold capitalize text-slate-900">{d.day_of_week.slice(0, 3)}</p>
                <p className="text-[11px] text-slate-600 line-clamp-1 mt-1">{d.title}</p>
                <Badge tone={d.is_rest_day ? "amber" : "emerald"} className="mt-1.5">
                  {d.is_rest_day && !d.exercises.length ? "Rest" : `${d.exercises.length} ex`}
                </Badge>
              </div>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="capitalize">{activeDayObj.day_of_week} Configuration</CardTitle>
              <CardDescription>Drop exercises here or reorder sequence</CardDescription>
            </CardHeader>
            <CardContent
              className="space-y-4 text-xs"
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragCatalogEx) {
                  addExerciseToDay(activeDayObj.day_of_week, dragCatalogEx);
                  setDragCatalogEx(null);
                }
              }}
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Day Title</label>
                  <Input
                    value={activeDayObj.title}
                    onChange={(e) =>
                      setDays((prev) =>
                        prev.map((d) => (d.day_of_week === activeDayObj.day_of_week ? { ...d, title: e.target.value } : d))
                      )
                    }
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Focus Area</label>
                  <Input
                    value={activeDayObj.focus_area}
                    onChange={(e) =>
                      setDays((prev) =>
                        prev.map((d) =>
                          d.day_of_week === activeDayObj.day_of_week ? { ...d, focus_area: e.target.value } : d
                        )
                      )
                    }
                  />
                </div>
                <label className="flex items-center gap-2 font-medium text-slate-700 pt-5">
                  <input
                    type="checkbox"
                    checked={activeDayObj.is_rest_day}
                    onChange={(e) =>
                      setDays((prev) =>
                        prev.map((d) =>
                          d.day_of_week === activeDayObj.day_of_week ? { ...d, is_rest_day: e.target.checked } : d
                        )
                      )
                    }
                  />
                  Mark as Rest / Recovery Day
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Warm-Up Notes</label>
                  <Input
                    value={activeDayObj.warmup_notes}
                    onChange={(e) =>
                      setDays((prev) =>
                        prev.map((d) =>
                          d.day_of_week === activeDayObj.day_of_week ? { ...d, warmup_notes: e.target.value } : d
                        )
                      )
                    }
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Cool-Down Notes</label>
                  <Input
                    value={activeDayObj.cooldown_notes}
                    onChange={(e) =>
                      setDays((prev) =>
                        prev.map((d) =>
                          d.day_of_week === activeDayObj.day_of_week ? { ...d, cooldown_notes: e.target.value } : d
                        )
                      )
                    }
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2">
                {activeDayObj.exercises.length === 0 ? (
                  <div className="rounded-xl border-2 border-dashed border-slate-200 py-8 text-center text-slate-400">
                    Drag an exercise here or click + from the Exercise Palette.
                  </div>
                ) : (
                  activeDayObj.exercises.map((item, idx) => (
                    <div key={`${item.exercise_id}-${idx}`} className="rounded-lg border border-slate-200 p-3 grid gap-2 sm:grid-cols-6 items-center">
                      <div className="sm:col-span-2 font-semibold text-slate-900 truncate">
                        #{idx + 1} {item.exercise_name}
                      </div>
                      <Input
                        type="number"
                        min={1}
                        value={item.sets}
                        onChange={(e) => {
                          const v = Number(e.target.value) || 3;
                          setDays((prev) =>
                            prev.map((d) =>
                              d.day_of_week === activeDayObj.day_of_week
                                ? { ...d, exercises: d.exercises.map((x, i) => (i === idx ? { ...x, sets: v } : x)) }
                                : d
                            )
                          );
                        }}
                        title="Sets"
                      />
                      <Input
                        value={item.reps}
                        onChange={(e) => {
                          const v = e.target.value;
                          setDays((prev) =>
                            prev.map((d) =>
                              d.day_of_week === activeDayObj.day_of_week
                                ? { ...d, exercises: d.exercises.map((x, i) => (i === idx ? { ...x, reps: v } : x)) }
                                : d
                            )
                          );
                        }}
                        title="Reps or duration"
                      />
                      <Input
                        type="number"
                        min={0}
                        value={item.rest_seconds}
                        onChange={(e) => {
                          const v = Number(e.target.value) || 0;
                          setDays((prev) =>
                            prev.map((d) =>
                              d.day_of_week === activeDayObj.day_of_week
                                ? { ...d, exercises: d.exercises.map((x, i) => (i === idx ? { ...x, rest_seconds: v } : x)) }
                                : d
                            )
                          );
                        }}
                        title="Rest seconds"
                      />
                      <div className="flex items-center justify-end gap-1">
                        <button type="button" onClick={() => moveExercise(activeDayObj.day_of_week, idx, -1)} className="p-1 rounded hover:bg-slate-100 cursor-pointer">
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => moveExercise(activeDayObj.day_of_week, idx, 1)} className="p-1 rounded hover:bg-slate-100 cursor-pointer">
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDays((prev) =>
                              prev.map((d) =>
                                d.day_of_week === activeDayObj.day_of_week
                                  ? { ...d, exercises: d.exercises.filter((_, i) => i !== idx) }
                                  : d
                              )
                            )
                          }
                          className="p-1 rounded text-rose-500 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}
