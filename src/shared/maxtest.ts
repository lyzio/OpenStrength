/**
 * Max strength test (0.12). Pure functions, used by the server.
 * "one": a ladder up to a real one-rep max. Percent and reps follow the End of Three Fitness ladder, the rest times
 * were decided by the project manager (12 December 2026). "reps": one heavy set of 3 to 10 reps, the max is estimated.
 */
import { WEIGHT_STEP_KG } from "./strength.ts";

export type MaxTestKind = "one" | "reps";
export const MIN_TEST_REPS = 3;
export const MAX_TEST_REPS = 10;

const LADDER = [
  { percent: 50, reps: 5, restSec: 60 },
  { percent: 60, reps: 3, restSec: 60 },
  { percent: 70, reps: 2, restSec: 120 },
  { percent: 80, reps: 1, restSec: 180 },
  { percent: 90, reps: 1, restSec: 240 },
  { percent: 95, reps: 1, restSec: 300 },
  { percent: 100, reps: 1, restSec: 300 },
];

export interface TestStep {
  /** 1 for the first step. */
  number: number;
  /** Null for the extra steps after 100 percent. */
  percent: number | null;
  reps: number;
  weightKg: number;
  restSec: number;
}

const round = (kg: number): number => Math.max(WEIGHT_STEP_KG, Math.round(kg / WEIGHT_STEP_KG) * WEIGHT_STEP_KG);

/** The ladder in kg. On light lifts two steps can round to the same weight; then only the later one is kept. */
export function ladderSteps(baseKg: number): TestStep[] {
  const steps: Omit<TestStep, "number">[] = [];
  for (const s of LADDER) {
    const weightKg = round((baseKg * s.percent) / 100);
    const prev = steps[steps.length - 1];
    if (prev && weightKg <= prev.weightKg) steps.pop();
    steps.push({ ...s, weightKg });
  }
  return steps.map((s, i) => ({ ...s, number: i + 1 }));
}

/** The next step after `done` successful lifts. After the ladder: 2.5 kg more for as long as the lift succeeds. */
export function nextStep(baseKg: number, done: number, lastKg: number | null): TestStep {
  const steps = ladderSteps(baseKg);
  const planned = steps[done];
  const above = lastKg === null ? 0 : lastKg + WEIGHT_STEP_KG;
  if (planned) return { ...planned, weightKg: Math.max(planned.weightKg, above) };
  return { number: done + 1, percent: null, reps: 1, weightKg: above || steps[steps.length - 1].weightKg, restSec: 300 };
}

/** The weight that should be manageable for `reps` reps, from the estimated max (the NASM formula the other way round). */
export const repsTestWeight = (baseKg: number, reps: number): number => round((baseKg * 30.48) / (30.48 + reps));
