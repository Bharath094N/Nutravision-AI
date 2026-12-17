import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatValue(val: number | null | undefined, unit = "", decimals = 1): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "Unavailable";
  return `${Number(val.toFixed(decimals))}${unit ? ` ${unit}` : ""}`;
}
