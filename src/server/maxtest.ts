import type { Db } from "./db.ts";
import { bestEstimate } from "../shared/strength.ts";
import { nextStep, repsTestWeight, type MaxTestKind, type TestStep } from "../shared/maxtest.ts";

/** Saved on the workout exercise (column `maxtest`). The lifts themselves are ordinary sets. */
export interface TestState {
  kind: MaxTestKind;
  /** The estimated max when the test started. The weights are worked out from it. */
  base: number;
  /** The chosen reps in a several-reps test. */
  reps: number | null;
  done: boolean;
}

export interface TestOut extends TestState {
  next: TestStep | null;
  /** What the test showed so far, or null. */
  resultKg: number | null;
}

/** One-rep test: the heaviest single. Several reps: the estimate from the set (10 reps or fewer). */
export function testResult(kind: MaxTestKind, sets: { reps: number; weightKg: number }[]): number | null {
  if (kind === "reps") return bestEstimate(sets);
  const singles = sets.filter((s) => s.reps === 1 && s.weightKg > 0).map((s) => s.weightKg);
  return singles.length ? Math.max(...singles) : null;
}

export function testOut(state: TestState, sets: { reps: number; weightKg: number }[]): TestOut {
  let next: TestStep | null = null;
  if (!state.done) {
    next =
      state.kind === "one"
        ? nextStep(state.base, sets.length, sets.length ? sets[sets.length - 1].weightKg : null)
        : { number: 1, percent: null, reps: state.reps!, weightKg: repsTestWeight(state.base, state.reps!), restSec: 0 };
  }
  return { ...state, next, resultKg: testResult(state.kind, sets) };
}

export const readTest = (json: string | null): TestState | null => (json ? (JSON.parse(json) as TestState) : null);

/** Starts a test as its own exercise in the workout. An active test of the same exercise is left as it is. */
export function addTest(db: Db, workoutId: number, exerciseId: number, state: TestState): void {
  const rows = db
    .prepare(
      `SELECT we.id, we.maxtest, we.planned, (SELECT COUNT(*) FROM sets s WHERE s.workout_exercise_id = we.id) AS n
       FROM workout_exercises we WHERE we.workout_id = ? AND we.exercise_id = ?`,
    )
    .all(workoutId, exerciseId) as { id: number; maxtest: string | null; planned: string | null; n: number }[];
  if (rows.some((r) => r.maxtest !== null && !readTest(r.maxtest)!.done)) return;
  const empty = rows.find((r) => r.maxtest === null && r.planned === null && r.n === 0);
  if (empty) {
    db.prepare("UPDATE workout_exercises SET maxtest = ? WHERE id = ?").run(JSON.stringify(state), empty.id);
    return;
  }
  db.prepare(
    `INSERT INTO workout_exercises (workout_id, exercise_id, position, maxtest)
     VALUES (?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM workout_exercises WHERE workout_id = ?), ?)`,
  ).run(workoutId, exerciseId, workoutId, JSON.stringify(state));
}
