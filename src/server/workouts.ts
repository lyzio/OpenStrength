import type { Db } from "./db.ts";
import { kcal, type Effort } from "./calories.ts";
import { heartFromRow, heartOut, type HeartOut, type HeartRow } from "./heart.ts";
import { trainingInfo, type TrainingInfo } from "./training.ts";
import { warmupKcal, type WarmupType } from "../shared/warmup.ts";
import type { Goal } from "../shared/goals.ts";
import type { PlanSet } from "./plans.ts";
import { readTest, testOut, type TestOut } from "./maxtest.ts";
import { displayNameFor } from "../shared/names.ts";
import { userLang } from "./lang.ts";

/** `repsLeft` is how many reps the user said were left after the set (0.8), or null when it was skipped. */
export interface SetOut { id: number; reps: number; weightKg: number; repsLeft: number | null }
/** What the app shows while logging sets on an exercise (0.8): last time, the estimated max and the recommended weight. */
export interface ExerciseHint extends TrainingInfo {
  last: { startedAt: number; sets: SetOut[] } | null;
}
export interface WorkoutExerciseOut {
  id: number;
  exerciseId: number;
  nameSv: string;
  sets: SetOut[];
  volume: number;
  /** Only for ongoing workouts; null for finished ones. */
  hint: ExerciseHint | null;
  /** 0.11: the training goal chosen for this exercise in this workout. */
  goal: Goal | null;
  /** 0.11: the sets from the plan the workout was started from, with kg worked out at the start. */
  planned: PlanSet[] | null;
  /** 0.12: set when this exercise is a max strength test. */
  maxtest: TestOut | null;
}
export interface WarmupOut {
  type: WarmupType;
  startedAt: number;
  /** The watch's length when it has been fetched, otherwise what the user entered. */
  lengthSec: number;
  enteredSec: number;
  effort: Effort | null;
  calories: number | null;
  caloriesSource: "watch" | "estimate" | null;
  watchStartedAt: number | null;
  heart: HeartOut | null;
}
export interface WorkoutOut {
  /** 0.11: the planned warm-up, to fill in the warm-up question with. */
  warmupPlan: { type: WarmupType; minutes: number } | null;
  /** 0.10: "ask" until the warm-up question is answered, "yes" with a warm-up, null without one. */
  warmupState: "ask" | "running" | "yes" | null;
  warmup: WarmupOut | null;
  /** 0.12: the warm-up stopwatch while it is going. */
  warmupRunning: { type: WarmupType; startedAt: number } | null;
  /** When the strength part started. Null while a warm-up is done and "Starta styrkan" is not pressed yet. */
  strengthStartedAt: number | null;
  id: number;
  startedAt: number;
  finishedAt: number | null;
  exercises: WorkoutExerciseOut[];
  totalVolume: number;
  /** Null for ongoing workouts and for workouts finished before 0.4. */
  effort: Effort | null;
  /** Trained time in seconds as saved when the workout was finished (null for workouts without one). */
  durationSec: number | null;
  /** The watch's calories when they have been fetched, otherwise the estimate. Null when neither exists. */
  calories: number | null;
  /** Where `calories` comes from. */
  caloriesSource: "watch" | "estimate" | null;
  /** Start time of the watch activity that was used (epoch seconds), or null. */
  watchStartedAt: number | null;
  /** Heart rate from the watch activity that was used (0.7), or null when there is none. */
  heart: HeartOut | null;
}

export const volumeOf = (sets: { reps: number; weightKg: number }[]): number =>
  sets.reduce((sum, s) => sum + s.reps * s.weightKg, 0);

export function getWorkout(db: Db, userId: number, workoutId: number, now = Math.floor(Date.now() / 1000)): WorkoutOut | null {
  const w = db.prepare("SELECT id, started_at, finished_at, effort, duration_sec, weight_kg, watch_calories, watch_started_at, watch_avg_hr, watch_max_hr, watch_zone_times, watch_zone_limits, warmup_state, warmup_type, warmup_length_sec, warmup_started_at, warmup_effort, strength_started_at, warmup_watch_calories, warmup_watch_started_at, warmup_watch_length_sec, warmup_watch_avg_hr, warmup_watch_max_hr, warmup_watch_zone_times, warmup_watch_zone_limits FROM workouts WHERE id = ? AND user_id = ?").get(workoutId, userId) as
    | ({
        id: number;
        started_at: number;
        finished_at: number | null;
        effort: Effort | null;
        duration_sec: number | null;
        weight_kg: number | null;
        watch_calories: number | null;
        watch_started_at: number | null;
        warmup_state: "ask" | "running" | "yes" | null;
        warmup_type: WarmupType | null;
        warmup_length_sec: number | null;
        warmup_started_at: number | null;
        warmup_effort: Effort | null;
        strength_started_at: number | null;
        warmup_watch_calories: number | null;
        warmup_watch_started_at: number | null;
        warmup_watch_length_sec: number | null;
        warmup_watch_avg_hr: number | null;
        warmup_watch_max_hr: number | null;
        warmup_watch_zone_times: string | null;
        warmup_watch_zone_limits: string | null;
      } & HeartRow)
    | undefined;
  if (!w) return null;
  const wes = db
    .prepare(
      `SELECT we.id, we.exercise_id, we.goal, we.planned, we.maxtest, e.name_sv, e.name_en FROM workout_exercises we
       JOIN exercises e ON e.id = we.exercise_id WHERE we.workout_id = ? ORDER BY we.position`,
    )
    .all(workoutId) as { id: number; exercise_id: number; goal: Goal | null; planned: string | null; maxtest: string | null; name_sv: string; name_en: string | null }[];
  const setStmt = db.prepare("SELECT id, reps, weight_kg, reps_left FROM sets WHERE workout_exercise_id = ? ORDER BY position");
  const ongoing = w.finished_at === null;
  const lang = userLang(db, userId);
  const exercises = wes.map((we) => {
    const sets = (setStmt.all(we.id) as { id: number; reps: number; weight_kg: number; reps_left: number | null }[]).map((s) => ({
      id: s.id,
      reps: s.reps,
      weightKg: s.weight_kg,
      repsLeft: s.reps_left,
    }));
    const hint = ongoing
      ? { last: lastPerformed(db, userId, we.exercise_id), ...trainingInfo(db, userId, we.exercise_id, now) }
      : null;
    return { id: we.id, exerciseId: we.exercise_id, nameSv: displayNameFor(lang, we.name_sv, we.name_en), sets, volume: volumeOf(sets), hint,
      goal: we.goal, planned: we.planned ? (JSON.parse(we.planned) as PlanSet[]) : null,
      maxtest: we.maxtest ? testOut(readTest(we.maxtest)!, sets) : null };
  });
  const estimate = w.effort && w.weight_kg !== null && w.duration_sec !== null ? kcal(w.effort, w.weight_kg, w.duration_sec) : null;
  const fromWatch = w.watch_calories !== null;
  const heart = fromWatch ? heartFromRow(w) : null;
  let warmup: WarmupOut | null = null;
  if (w.warmup_state === "yes" && w.warmup_type && w.warmup_length_sec !== null && w.warmup_started_at !== null) {
    const watch = w.warmup_watch_calories !== null;
    const lengthSec = (watch ? w.warmup_watch_length_sec : null) ?? w.warmup_length_sec;
    const guess = w.warmup_effort && w.weight_kg !== null ? warmupKcal(w.warmup_type, w.warmup_effort, w.weight_kg, lengthSec) : null;
    const wHeart = watch
      ? heartFromRow({
          watch_avg_hr: w.warmup_watch_avg_hr,
          watch_max_hr: w.warmup_watch_max_hr,
          watch_zone_times: w.warmup_watch_zone_times,
          watch_zone_limits: w.warmup_watch_zone_limits,
        })
      : null;
    warmup = {
      type: w.warmup_type,
      startedAt: w.warmup_started_at,
      lengthSec,
      enteredSec: w.warmup_length_sec,
      effort: w.warmup_effort,
      calories: watch ? w.warmup_watch_calories : guess,
      caloriesSource: watch ? "watch" : guess !== null ? "estimate" : null,
      watchStartedAt: watch ? w.warmup_watch_started_at : null,
      heart: wHeart ? heartOut(wHeart) : null,
    };
  }
  return {
    warmupPlan:
      w.warmup_state === "ask" && w.warmup_type && w.warmup_length_sec
        ? { type: w.warmup_type, minutes: Math.round(w.warmup_length_sec / 60) }
        : null,
    warmupState: w.warmup_state,
    warmup,
    warmupRunning:
      w.warmup_state === "running" && w.warmup_type && w.warmup_started_at !== null ? { type: w.warmup_type, startedAt: w.warmup_started_at } : null,
    strengthStartedAt: w.strength_started_at ?? ((w.warmup_state === "yes" || w.warmup_state === "running") && ongoing ? null : w.started_at),
    id: w.id,
    startedAt: w.started_at,
    finishedAt: w.finished_at,
    exercises,
    totalVolume: exercises.reduce((s, e) => s + e.volume, 0),
    effort: w.effort,
    durationSec: w.duration_sec,
    calories: fromWatch ? w.watch_calories : estimate,
    caloriesSource: fromWatch ? "watch" : estimate !== null ? "estimate" : null,
    watchStartedAt: fromWatch ? w.watch_started_at : null,
    heart: heart ? heartOut(heart) : null,
  };
}

export function activeWorkoutId(db: Db, userId: number): number | null {
  const r = db.prepare("SELECT id FROM workouts WHERE user_id = ? AND finished_at IS NULL ORDER BY id DESC LIMIT 1").get(userId) as
    | { id: number }
    | undefined;
  return r?.id ?? null;
}

export function startWorkout(db: Db, userId: number, now: number): number {
  const existing = activeWorkoutId(db, userId);
  if (existing) return existing;
  const r = db.prepare("INSERT INTO workouts (user_id, started_at, warmup_state) VALUES (?, ?, 'ask')").run(userId, now);
  return Number(r.lastInsertRowid);
}

export function listHistory(db: Db, userId: number, limit = 100) {
  const rows = db
    .prepare(
      `SELECT w.id, w.started_at, w.finished_at,
        (SELECT COUNT(DISTINCT we.exercise_id) FROM workout_exercises we WHERE we.workout_id = w.id) AS exercise_count,
        COALESCE((SELECT SUM(s.reps * s.weight_kg) FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
                  WHERE we.workout_id = w.id), 0) AS volume
       FROM workouts w WHERE w.user_id = ? AND w.finished_at IS NOT NULL ORDER BY w.started_at DESC LIMIT ?`,
    )
    .all(userId, limit) as { id: number; started_at: number; finished_at: number; exercise_count: number; volume: number }[];
  return rows.map((r) => ({
    id: r.id,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    exerciseCount: r.exercise_count,
    totalVolume: r.volume,
  }));
}

export function ownsWorkoutExercise(db: Db, userId: number, weId: number): { workoutId: number; finished: boolean } | null {
  const r = db
    .prepare(
      `SELECT w.id, w.finished_at FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id
       WHERE we.id = ? AND w.user_id = ?`,
    )
    .get(weId, userId) as { id: number; finished_at: number | null } | undefined;
  return r ? { workoutId: r.id, finished: r.finished_at !== null } : null;
}

/** The sets from the latest finished workout where the user logged this exercise. */
export function lastPerformed(db: Db, userId: number, exerciseId: number): { startedAt: number; sets: SetOut[] } | null {
  const w = db
    .prepare(
      `SELECT w.id, w.started_at FROM workouts w
       JOIN workout_exercises we ON we.workout_id = w.id
       JOIN sets s ON s.workout_exercise_id = we.id
       WHERE w.user_id = ? AND w.finished_at IS NOT NULL AND we.exercise_id = ?
       ORDER BY w.started_at DESC, w.id DESC LIMIT 1`,
    )
    .get(userId, exerciseId) as { id: number; started_at: number } | undefined;
  if (!w) return null;
  const sets = db
    .prepare(
      `SELECT s.id, s.reps, s.weight_kg AS weightKg, s.reps_left AS repsLeft FROM sets s
       JOIN workout_exercises we ON we.id = s.workout_exercise_id
       WHERE we.workout_id = ? AND we.exercise_id = ? ORDER BY we.position, s.position`,
    )
    .all(w.id, exerciseId) as unknown as SetOut[];
  return { startedAt: w.started_at, sets: sets.map((s) => ({ ...s })) };
}
