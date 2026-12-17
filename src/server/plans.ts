import { displayNameFor } from "../shared/names.ts";
import { userLang } from "./lang.ts";
import type { Db } from "./db.ts";
import { activeWorkoutId } from "./workouts.ts";
import { estimatedMaxFor, targetPercent } from "./training.ts";
import { recommendedWeight } from "../shared/strength.ts";
import type { Goal } from "../shared/goals.ts";
import type { WarmupType } from "../shared/warmup.ts";

/** 0.11: planned workouts. A plan is set up now and started later. */

export interface PlanSet { reps: number; percent: number | null; weightKg: number | null }
export interface PlanInput {
  name: string;
  /** "YYYY-MM-DD" or null. */
  date: string | null;
  keep: boolean;
  warmup: { type: WarmupType; minutes: number } | null;
  exercises: { exerciseId: number; goal: Goal | null; sets: PlanSet[] }[];
}

interface PlanRow { id: number; name: string; date: string | null; keep: number; warmup_type: WarmupType | null; warmup_length_sec: number | null }

const warmupOf = (p: PlanRow) =>
  p.warmup_type && p.warmup_length_sec ? { type: p.warmup_type, minutes: Math.round(p.warmup_length_sec / 60) } : null;

/** By date (plans without a date last), then in the order they were made. */
export function listPlans(db: Db, userId: number) {
  const rows = db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM plan_exercises pe WHERE pe.plan_id = p.id) AS n
       FROM plans p WHERE p.user_id = ? ORDER BY p.date IS NULL, p.date, p.id`,
    )
    .all(userId) as unknown as (PlanRow & { n: number })[];
  return rows.map((p) => ({ id: p.id, name: p.name, date: p.date, keep: !!p.keep, warmup: warmupOf(p), exerciseCount: p.n }));
}

const planExercises = (db: Db, planId: number) =>
  db
    .prepare(
      `SELECT pe.id, pe.exercise_id, pe.goal, e.name_sv, e.name_en FROM plan_exercises pe
       JOIN exercises e ON e.id = pe.exercise_id WHERE pe.plan_id = ? ORDER BY pe.position`,
    )
    .all(planId) as { id: number; exercise_id: number; goal: Goal | null; name_sv: string; name_en: string | null }[];

const planSets = (db: Db, planExerciseId: number): PlanSet[] =>
  (
    db.prepare("SELECT reps, percent, weight_kg FROM plan_sets WHERE plan_exercise_id = ? ORDER BY position").all(planExerciseId) as {
      reps: number;
      percent: number | null;
      weight_kg: number | null;
    }[]
  ).map((s) => ({ reps: s.reps, percent: s.percent, weightKg: s.weight_kg }));

const planRow = (db: Db, userId: number, id: number) =>
  db.prepare("SELECT * FROM plans WHERE id = ? AND user_id = ?").get(id, userId) as PlanRow | undefined;

export function getPlan(db: Db, userId: number, id: number, now: number) {
  const p = planRow(db, userId, id);
  if (!p) return null;
  return {
    id: p.id,
    name: p.name,
    date: p.date,
    keep: !!p.keep,
    warmup: warmupOf(p),
    exercises: planExercises(db, id).map((pe) => ({
      exerciseId: pe.exercise_id,
      nameSv: displayNameFor(userLang(db, userId), pe.name_sv, pe.name_en),
      goal: pe.goal,
      estimatedMax: estimatedMaxFor(db, userId, pe.exercise_id, now),
      targetPercent: targetPercent(db, userId, pe.exercise_id).percent,
      sets: planSets(db, pe.id),
    })),
  };
}

function transaction<T>(db: Db, work: () => T): T {
  db.exec("BEGIN");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Creates a plan (id null) or replaces the content of one. Returns null when the plan is not the user's. */
export function savePlan(db: Db, userId: number, id: number | null, input: PlanInput, now: number): number | null {
  if (id !== null && !planRow(db, userId, id)) return null;
  return transaction(db, () => {
    const values = [input.name, input.date, input.keep ? 1 : 0, input.warmup?.type ?? null, input.warmup ? input.warmup.minutes * 60 : null];
    let planId = id;
    if (planId === null) {
      planId = Number(
        db
          .prepare("INSERT INTO plans (name, date, keep, warmup_type, warmup_length_sec, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(...values, userId, now).lastInsertRowid,
      );
    } else {
      db.prepare("UPDATE plans SET name = ?, date = ?, keep = ?, warmup_type = ?, warmup_length_sec = ? WHERE id = ?").run(...values, planId);
      db.prepare("DELETE FROM plan_exercises WHERE plan_id = ?").run(planId);
    }
    input.exercises.forEach((e, position) => {
      const pe = Number(
        db.prepare("INSERT INTO plan_exercises (plan_id, exercise_id, position, goal) VALUES (?, ?, ?, ?)").run(planId, e.exerciseId, position, e.goal)
          .lastInsertRowid,
      );
      e.sets.forEach((s, i) =>
        db
          .prepare("INSERT INTO plan_sets (plan_exercise_id, position, reps, percent, weight_kg) VALUES (?, ?, ?, ?, ?)")
          .run(pe, i, s.reps, s.percent, s.percent === null ? s.weightKg : null),
      );
    });
    return planId;
  });
}

export function deletePlan(db: Db, userId: number, id: number): boolean {
  if (!planRow(db, userId, id)) return false;
  // An ongoing workout must not point at the number: it can be given to a new plan.
  db.prepare("UPDATE workouts SET plan_id = NULL WHERE plan_id = ?").run(id);
  db.prepare("DELETE FROM plans WHERE id = ?").run(id);
  return true;
}

export type StartResult = { status: "missing" } | { status: "busy" } | { status: "started"; workoutId: number };

/**
 * Turns a plan into an ongoing workout. The start time is now, and percent of max is worked out in kg now.
 * A planned warm-up only fills in the warm-up question: the user can still change or skip it.
 */
export function startPlan(db: Db, userId: number, id: number, now: number): StartResult {
  const p = planRow(db, userId, id);
  if (!p) return { status: "missing" };
  if (activeWorkoutId(db, userId)) return { status: "busy" };
  return transaction(db, () => {
    const workoutId = Number(
      db
        .prepare(
          "INSERT INTO workouts (user_id, started_at, warmup_state, warmup_type, warmup_length_sec, plan_id) VALUES (?, ?, 'ask', ?, ?, ?)",
        )
        .run(userId, now, p.warmup_type, p.warmup_length_sec, id).lastInsertRowid,
    );
    planExercises(db, id).forEach((pe, position) => {
      const max = estimatedMaxFor(db, userId, pe.exercise_id, now);
      const planned = planSets(db, pe.id).map((s) => ({ ...s, weightKg: s.percent === null ? s.weightKg : recommendedWeight(max, s.percent) }));
      db.prepare("INSERT INTO workout_exercises (workout_id, exercise_id, position, goal, planned) VALUES (?, ?, ?, ?, ?)").run(
        workoutId,
        pe.exercise_id,
        position,
        pe.goal,
        JSON.stringify(planned),
      );
    });
    return { status: "started" as const, workoutId };
  });
}

/** When a started plan's workout is finished, the plan is removed unless it is marked to be kept. */
export function planUsed(db: Db, userId: number, workoutId: number): void {
  const p = db
    .prepare("SELECT p.id, p.keep FROM plans p JOIN workouts w ON w.plan_id = p.id WHERE w.id = ? AND p.user_id = ?")
    .get(workoutId, userId) as { id: number; keep: number } | undefined;
  if (p && !p.keep) deletePlan(db, userId, p.id);
}
