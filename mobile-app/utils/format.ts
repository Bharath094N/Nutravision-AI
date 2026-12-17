export function todayISO(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Format nutrition metric while keeping null/undefined strictly labeled "Unavailable" (never "0").
 */
export function formatNutrientValue(
  value: number | null | undefined,
  unit: string = "",
  decimals: number = 1
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "Unavailable";
  }
  const rounded = Number(value.toFixed(decimals));
  return unit ? `${rounded} ${unit}` : `${rounded}`;
}

export function clampPct(value: number | null | undefined, max: number): number {
  if (!value || max <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((value / max) * 100)));
}
