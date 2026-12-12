import type { Effort } from "./calories.ts";

/** Warm-up (0.10): the types that can be chosen, and what is used to estimate and match each of them. */
export const WARMUP_TYPES = ["cycling", "running", "walking", "stairs", "elliptical", "rowing", "skiing"] as const;
export type WarmupType = (typeof WARMUP_TYPES)[number];
export const isWarmupType = (v: unknown): v is WarmupType => WARMUP_TYPES.includes(v as WarmupType);

export const WARMUP_LABELS: Record<WarmupType, string> = {
  cycling: "Cykel",
  running: "Löpning",
  walking: "Gång",
  stairs: "Trappmaskin",
  elliptical: "Crosstrainer",
  rowing: "Roddmaskin",
  skiing: "Skidmaskin",
};

/**
 * MET per type and effort level, from the Compendium of Physical Activities (pacompendium.com, read 12 December 2026).
 * Where the Compendium has fewer levels than the app, the same value is used twice.
 * Cycling: stationary 01210, 01216, 01200, 01228. Running: 12010, 12020, 12050, 12070. Walking: treadmill 17349, 17355, 17358, 17361.
 * Stair treadmill: 02065 (one value only). Elliptical: 02048, 02049. Rowing: 02071, 02072, 02073. Ski: 02080, 02082.
 */
export const WARMUP_MET: Record<WarmupType, Record<Effort, number>> = {
  cycling: { light: 3.5, normal: 5.0, hard: 6.8, veryHard: 8.0 },
  running: { light: 6.0, normal: 7.5, hard: 9.3, veryHard: 11.0 },
  walking: { light: 3.0, normal: 3.8, hard: 4.8, veryHard: 5.8 },
  stairs: { light: 9.3, normal: 9.3, hard: 9.3, veryHard: 9.3 },
  elliptical: { light: 5.0, normal: 5.0, hard: 9.0, veryHard: 9.0 },
  rowing: { light: 5.0, normal: 5.0, hard: 7.5, veryHard: 11.0 },
  skiing: { light: 6.8, normal: 6.8, hard: 10.5, veryHard: 10.5 },
};

export const warmupKcal = (type: WarmupType, effort: Effort, weightKg: number, seconds: number): number =>
  (WARMUP_MET[type][effort] * weightKg * seconds) / 3600;

/** Activity types in Intervals.icu that count as the same type. Not checked against a real account: another type makes the app ask. */
export const WARMUP_ACTIVITY_TYPES: Record<WarmupType, readonly string[]> = {
  cycling: ["Ride", "VirtualRide"],
  running: ["Run", "VirtualRun", "TrailRun"],
  walking: ["Walk", "Hike"],
  stairs: ["StairStepper"],
  elliptical: ["Elliptical"],
  rowing: ["Rowing", "VirtualRow"],
  skiing: ["NordicSki", "VirtualSki", "BackcountrySki", "RollerSki"],
};

export const MAX_WARMUP_MINUTES = 240;
/** The one time setting (minutes before and after the start time) used to find watch activities. */
export const MIN_WINDOW_MINUTES = 1;
export const MAX_WINDOW_MINUTES = 60;
