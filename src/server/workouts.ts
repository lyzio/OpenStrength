import type { Db } from "./db.ts";
import { kcal, type Effort } from "./calories.ts";
import { heartFromRow, heartOut, type HeartOut, type HeartRow } from "./heart.ts";
import { trainingInfo, type TrainingInfo } from "./training.ts";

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
}
export interface WorkoutOut {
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
  const w = db.prepare("SELECT id, started_at, finished_at, effort, duration_sec, weight_kg, watch_calories, watch_started_at, watch_avg_hr, watch_max_hr, watch_zone_times, watch_zone_limits FROM workouts WHERE id = ? AND user_id = ?").get(workoutId, userId) as
    | ({
        id: number;
        started_at: number;
        finished_at: number | null;
        effort: Effort | null;
        duration_sec: number | null;
        weight_kg: number | null;
        watch_calories: number | null;
        watch_started_at: number | null;
      } & HeartRow)
    | undefined;
  if (!w) return null;
  const wes = db
    .prepare(
      `SELECT we.id, we.exercise_id, e.name_sv FROM workout_exercises we
       JOIN exercises e ON e.id = we.exercise_id WHERE we.workout_id = ? ORDER BY we.position`,
    )
    .all(workoutId) as { id: number; exercise_id: number; name_sv: string }[];
  const setStmt = db.prepare("SELECT id, reps, weight_kg, reps_left FROM sets WHERE workout_exercise_id = ? ORDER BY position");
  const ongoing = w.finished_at === null;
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
    return { id: we.id, exerciseId: we.exercise_id, nameSv: we.name_sv, sets, volume: volumeOf(sets), hint };
  });
  const estimate = w.effort && w.weight_kg !== null && w.duration_sec !== null ? kcal(w.effort, w.weight_kg, w.duration_sec) : null;
  const fromWatch = w.watch_calories !== null;
  const heart = fromWatch ? heartFromRow(w) : null;
  return {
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
  const r = db.prepare("INSERT INTO workouts (user_id, started_at) VALUES (?, ?)").run(userId, now);
  return Number(r.lastInsertRowid);
}

export function listHistory(db: Db, userId: number, limit = 100) {
  const rows = db
    .prepare(
      `SELECT w.id, w.started_at, w.finished_at,
        (SELECT COUNT(*) FROM workout_exercises we WHERE we.workout_id = w.id) AS exercise_count,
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
