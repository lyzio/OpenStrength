/**
 * Training goals (0.11): suggested percent of the estimated max, reps and rest time.
 * The table was given by the project manager (12 December 2026). Where it gives a range, the middle is used.
 * "Max strength" stays below 100 percent. Pure functions, used by both the server and the browser.
 */
export const GOALS = ["max", "heavy", "muscle", "endurance", "power"] as const;
export type Goal = (typeof GOALS)[number];
export const isGoal = (v: unknown): v is Goal => GOALS.includes(v as Goal);

export interface GoalRow {
  label: string;
  percent: number;
  reps: number;
  restSec: number;
  /** The reps this goal covers. */
  minReps: number;
  maxReps: number;
}

export const GOAL_ROWS: Record<Goal, GoalRow> = {
  max: { label: "Maxstyrka", percent: 95, reps: 2, restSec: 240, minReps: 1, maxReps: 3 },
  heavy: { label: "Tung styrka", percent: 85, reps: 5, restSec: 180, minReps: 3, maxReps: 6 },
  muscle: { label: "Muskeltillväxt", percent: 75, reps: 9, restSec: 90, minReps: 6, maxReps: 12 },
  endurance: { label: "Uthållighet", percent: 60, reps: 16, restSec: 60, minReps: 12, maxReps: Infinity },
  power: { label: "Explosivitet", percent: 45, reps: 4, restSec: 150, minReps: 3, maxReps: 5 },
};

/** The row for a number of reps when the goal does not decide. "Explosivitet" is only used when it is chosen. */
export const goalForReps = (reps: number): Goal => (reps <= 2 ? "max" : reps <= 6 ? "heavy" : reps <= 12 ? "muscle" : "endurance");

/** The chosen goal while the reps are within it; otherwise the row that matches the reps. */
export function effectiveGoal(goal: Goal | null, reps: number | null): Goal | null {
  if (reps === null || !Number.isFinite(reps) || reps < 1) return goal;
  if (goal && reps >= GOAL_ROWS[goal].minReps && reps <= GOAL_ROWS[goal].maxReps) return goal;
  return goalForReps(reps);
}

/** Lowest and highest percent that can be planned for a set. */
export const MIN_PLAN_PERCENT = 30;
export const MAX_PLAN_PERCENT = 95;

export const fmtRest = (sec: number): string => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
