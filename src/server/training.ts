import type { Db } from "./db.ts";
import { readTest, testResult } from "./maxtest.ts";
import { dayNumber } from "./stats.ts";
import {
  DEFAULT_TARGET_PERCENT,
  ESTIMATE_DAYS,
  MOST_USED_COUNT,
  MOST_USED_DAYS,
  bestEstimate,
  recommendedWeight,
} from "../shared/strength.ts";

/**
 * 0.8: favorites, most used exercises, the estimated max and the target percent.
 * "N days" means today and the N-1 days before, in Swedish time (as in the muscle statistics).
 */

export const inWindow = (startedAt: number, now: number, days: number): boolean => dayNumber(startedAt) >= dayNumber(now) - (days - 1);
/** A safe lower bound for the database, so the exact Swedish calendar check only runs on a few rows. */
const coarseSince = (now: number, days: number): number => now - (days + 1) * 86_400;

// ---------- favorites ----------
export const favoriteIds = (db: Db, userId: number): Set<number> =>
  new Set((db.prepare("SELECT exercise_id FROM favorites WHERE user_id = ?").all(userId) as { exercise_id: number }[]).map((r) => r.exercise_id));

export function setFavorite(db: Db, userId: number, exerciseId: number, on: boolean): void {
  if (on) db.prepare("INSERT OR IGNORE INTO favorites (user_id, exercise_id) VALUES (?, ?)").run(userId, exerciseId);
  else db.prepare("DELETE FROM favorites WHERE user_id = ? AND exercise_id = ?").run(userId, exerciseId);
}

/** The user's favorites (visible exercises only), by name. */
export const favoriteRows = (db: Db, userId: number): Record<string, unknown>[] =>
  db
    .prepare(
      `SELECT e.* FROM exercises e JOIN favorites f ON f.exercise_id = e.id
       WHERE f.user_id = ? AND e.hidden = 0 ORDER BY e.name_sv COLLATE NOCASE`,
    )
    .all(userId) as Record<string, unknown>[];

/**
 * The most used exercises: finished workouts of the last 90 days that contain the exercise, counted once per workout.
 * Ties: the most recently used first, then by name.
 */
export function mostUsedRows(db: Db, userId: number, now: number): Record<string, unknown>[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT w.id AS workout_id, w.started_at, we.exercise_id
       FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id
       WHERE w.user_id = ? AND w.finished_at IS NOT NULL AND w.started_at >= ?`,
    )
    .all(userId, coarseSince(now, MOST_USED_DAYS)) as { workout_id: number; started_at: number; exercise_id: number }[];
  const stats = new Map<number, { n: number; last: number }>();
  for (const r of rows) {
    if (!inWindow(r.started_at, now, MOST_USED_DAYS)) continue;
    const s = stats.get(r.exercise_id) ?? { n: 0, last: 0 };
    s.n += 1;
    s.last = Math.max(s.last, r.started_at);
    stats.set(r.exercise_id, s);
  }
  if (stats.size === 0) return [];
  const ids = [...stats.keys()];
  const visible = db
    .prepare(`SELECT * FROM exercises WHERE hidden = 0 AND id IN (${ids.map(() => "?").join(",")})`)
    .all(...ids) as Record<string, unknown>[];
  return visible
    .sort((a, b) => {
      const sa = stats.get(Number(a.id))!;
      const sb = stats.get(Number(b.id))!;
      return sb.n - sa.n || sb.last - sa.last || String(a.name_sv).localeCompare(String(b.name_sv), "sv");
    })
    .slice(0, MOST_USED_COUNT);
}

// ---------- target percent ----------
export function defaultPercent(db: Db, userId: number): number {
  const r = db.prepare("SELECT target_percent FROM users WHERE id = ?").get(userId) as { target_percent: number } | undefined;
  return r?.target_percent ?? DEFAULT_TARGET_PERCENT;
}

/** The target percent for one exercise: the user's own for it, otherwise the default from the profile. */
export function targetPercent(db: Db, userId: number, exerciseId: number): { percent: number; custom: boolean } {
  const r = db.prepare("SELECT percent FROM exercise_targets WHERE user_id = ? AND exercise_id = ?").get(userId, exerciseId) as
    | { percent: number }
    | undefined;
  return r ? { percent: r.percent, custom: true } : { percent: defaultPercent(db, userId), custom: false };
}

/** `percent` null removes the user's own value, so the exercise follows the default again. */
export function setTargetPercent(db: Db, userId: number, exerciseId: number, percent: number | null): void {
  if (percent === null) db.prepare("DELETE FROM exercise_targets WHERE user_id = ? AND exercise_id = ?").run(userId, exerciseId);
  else
    db.prepare(
      `INSERT INTO exercise_targets (user_id, exercise_id, percent) VALUES (?, ?, ?)
       ON CONFLICT (user_id, exercise_id) DO UPDATE SET percent = excluded.percent`,
    ).run(userId, exerciseId, percent);
}

// ---------- estimated max ----------
/** The best estimate from ordinary sets in finished workouts of the last 90 days, from sets of 10 reps or fewer. */
function ordinaryMaxFor(db: Db, userId: number, exerciseId: number, now: number): number | null {
  const rows = db
    .prepare(
      `SELECT w.started_at, s.reps, s.weight_kg AS weightKg
       FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN workouts w ON w.id = we.workout_id
       WHERE w.user_id = ? AND we.exercise_id = ? AND we.maxtest IS NULL AND w.finished_at IS NOT NULL AND w.started_at >= ?`,
    )
    .all(userId, exerciseId, coarseSince(now, ESTIMATE_DAYS)) as { started_at: number; reps: number; weightKg: number }[];
  return bestEstimate(rows.filter((r) => inWindow(r.started_at, now, ESTIMATE_DAYS)));
}

/** 0.12: the best result of the max tests in finished workouts of the last 90 days. */
export function testedMaxFor(db: Db, userId: number, exerciseId: number, now: number): number | null {
  const rows = db
    .prepare(
      `SELECT w.started_at, we.id, we.maxtest, s.reps, s.weight_kg AS weightKg
       FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN workouts w ON w.id = we.workout_id
       WHERE w.user_id = ? AND we.exercise_id = ? AND we.maxtest IS NOT NULL AND w.finished_at IS NOT NULL AND w.started_at >= ?`,
    )
    .all(userId, exerciseId, coarseSince(now, ESTIMATE_DAYS)) as
    { started_at: number; id: number; maxtest: string; reps: number; weightKg: number }[];
  const results = rows
    .filter((r) => inWindow(r.started_at, now, ESTIMATE_DAYS))
    .map((r) => testResult(readTest(r.maxtest)!.kind, [r]))
    .filter((n): n is number => n !== null);
  return results.length ? Math.max(...results) : null;
}

/** The max the suggestions use: the highest of the tested max and the estimate. Null for a new exercise. */
export function estimatedMaxFor(db: Db, userId: number, exerciseId: number, now: number): number | null {
  const all = [ordinaryMaxFor(db, userId, exerciseId, now), testedMaxFor(db, userId, exerciseId, now)].filter(
    (n): n is number => n !== null,
  );
  return all.length ? Math.max(...all) : null;
}

export interface TrainingInfo {
  /** The max in kg that the suggestions use, or null when there is nothing in the last 90 days. */
  estimatedMax: number | null;
  /** 0.12: true when that max comes from a max test. */
  maxIsTested: boolean;
  /** The target percent of the estimated max, and whether it is the user's own value for this exercise. */
  targetPercent: number;
  targetIsCustom: boolean;
  /** The target percent of the estimated max, rounded to the nearest 2.5 kg. Null without an estimate. */
  recommendedKg: number | null;
}

export function trainingInfo(db: Db, userId: number, exerciseId: number, now: number): TrainingInfo {
  const estimatedMax = estimatedMaxFor(db, userId, exerciseId, now);
  const maxIsTested = estimatedMax !== null && testedMaxFor(db, userId, exerciseId, now) === estimatedMax;
  const t = targetPercent(db, userId, exerciseId);
  return { estimatedMax, maxIsTested, targetPercent: t.percent, targetIsCustom: t.custom, recommendedKg: recommendedWeight(estimatedMax, t.percent) };
}
