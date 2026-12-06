import type { Effort } from "./calories.ts";

/**
 * Lifting suggestion and reps in reserve (0.8). Pure functions, used by both the server and the browser.
 * All rules here were decided on 6 December 2026 (design document, version 0.8).
 */

/** Only sets with this many reps or fewer count for the estimated max (NASM: the estimate gets unreliable above it). */
export const MAX_REPS_FOR_ESTIMATE = 10;
/** The estimated max looks at the best set in this many days (today and the days before it, Swedish time). */
export const ESTIMATE_DAYS = 90;
/** "Mest använda" counts finished workouts in this many days, and shows this many exercises. */
export const MOST_USED_DAYS = 90;
export const MOST_USED_COUNT = 10;
/** Starting target percent of the estimated max. A user can change it on the profile page and per exercise. */
export const DEFAULT_TARGET_PERCENT = 75;
/** Claude's choice, not decided: the target percent must stay below 100 (the app never recommends the max itself). */
export const MIN_TARGET_PERCENT = 40;
export const MAX_TARGET_PERCENT = 95;
/** The recommended weight is rounded to the nearest 2.5 kg. */
export const WEIGHT_STEP_KG = 2.5;

/** NASM: weight + weight x reps / 30.48. Null for sets that do not count (more than 10 reps, no weight). */
export function estimateMax(weightKg: number, reps: number): number | null {
  if (!Number.isFinite(weightKg) || !Number.isFinite(reps)) return null;
  if (weightKg <= 0 || reps < 1 || reps > MAX_REPS_FOR_ESTIMATE) return null;
  return weightKg + (weightKg * reps) / 30.48;
}

/** The best estimate among sets, or null when no set counts. */
export function bestEstimate(sets: { reps: number; weightKg: number }[]): number | null {
  let best: number | null = null;
  for (const s of sets) {
    const e = estimateMax(s.weightKg, s.reps);
    if (e !== null && (best === null || e > best)) best = e;
  }
  return best;
}

/**
 * The recommended weight: the target percent of the estimated max, rounded to the nearest 2.5 kg.
 * It is never at or above the estimated max itself: if rounding would reach it, the next step below is used.
 * Null when there is no estimate or nothing sensible is left.
 */
export function recommendedWeight(max: number | null, percent: number): number | null {
  if (max === null || !(max > 0) || !Number.isFinite(percent) || percent <= 0 || percent >= 100) return null;
  let kg = Math.round(((max * percent) / 100) / WEIGHT_STEP_KG) * WEIGHT_STEP_KG;
  if (kg >= max) kg = (Math.ceil(max / WEIGHT_STEP_KG) - 1) * WEIGHT_STEP_KG;
  return kg > 0 ? kg : null;
}

/** The typed weight as a whole percent of the estimated max. Null without an estimate or a weight. */
export function percentOfMax(weightKg: number, max: number | null): number | null {
  if (max === null || !(max > 0) || !Number.isFinite(weightKg) || weightKg <= 0) return null;
  return Math.round((weightKg / max) * 100);
}

/** Reps left can be 0 to this many; the answer button "5+" is saved as 5 (the limit for "Lätt" is 5 anyway). */
export const MAX_REPS_LEFT = 10;

/**
 * Effort suggested from reps left: the average of the answered sets (skipped sets are not in `answers`).
 * Under 1.5 very hard, 1.5 to under 3 hard, 3 to under 5 normal, 5 or more light.
 * A starting guess, like the heart rate limits.
 */
export function suggestFromRepsLeft(answers: number[]): { average: number | null; suggestion: Effort | null } {
  if (answers.length === 0) return { average: null, suggestion: null };
  const average = answers.reduce((s, n) => s + n, 0) / answers.length;
  const suggestion: Effort = average < 1.5 ? "veryHard" : average < 3 ? "hard" : average < 5 ? "normal" : "light";
  return { average, suggestion };
}
