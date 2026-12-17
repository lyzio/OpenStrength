import { createHash, randomBytes } from "node:crypto";
import type { Db } from "./db.ts";

/**
 * 0.14: training minutes per day for other programs (the training-minutes API), and the personal key that opens it.
 * Days are counted in Swedish time, as in the rest of the app.
 */

export type DayMode = "sum" | "each";
export const isDayMode = (v: unknown): v is DayMode => v === "sum" || v === "each";

/** One call may cover at most this many days (decided 17 December 2026: "one month"). */
export const MAX_RANGE_DAYS = 31;
/** Without a start date a call gets this many days, counted back from today. */
export const DEFAULT_RANGE_DAYS = 30;

// ---------- the personal key ----------
const KEY_RE = /^os_[0-9a-f]{48}$/;
const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

/** Makes a new key and keeps only its hash. The key itself is returned once and cannot be read again. A new key replaces the old one. */
export function makeKey(db: Db, userId: number, now: number): string {
  const key = `os_${randomBytes(24).toString("hex")}`;
  db.prepare("UPDATE users SET api_key_hash = ?, api_key_created_at = ? WHERE id = ?").run(hashKey(key), now, userId);
  return key;
}

export function removeKey(db: Db, userId: number): void {
  db.prepare("UPDATE users SET api_key_hash = NULL, api_key_created_at = NULL WHERE id = ?").run(userId);
}

/** The user the key belongs to, or null for an unknown key or a user who is switched off. */
export function userForKey(db: Db, key: string): number | null {
  if (!KEY_RE.test(key)) return null;
  const row = db.prepare("SELECT id FROM users WHERE api_key_hash = ? AND active = 1").get(hashKey(key)) as { id: number } | undefined;
  return row?.id ?? null;
}

export interface ApiStatus { hasKey: boolean; createdAt: number | null; mode: DayMode }

/** What the profile page shows. Never the key and never its hash. */
export function apiStatus(db: Db, userId: number): ApiStatus {
  const r = db.prepare("SELECT api_key_hash, api_key_created_at, api_mode FROM users WHERE id = ?").get(userId) as {
    api_key_hash: string | null;
    api_key_created_at: number | null;
    api_mode: string;
  };
  return { hasKey: r.api_key_hash !== null, createdAt: r.api_key_created_at, mode: isDayMode(r.api_mode) ? r.api_mode : "sum" };
}

export function setMode(db: Db, userId: number, mode: DayMode): void {
  db.prepare("UPDATE users SET api_mode = ? WHERE id = ?").run(mode, userId);
}

// ---------- days ----------
const swedishDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Stockholm",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
/** Calendar day number in Swedish time (days since 1970-01-01), so that two days can be subtracted. */
export const dayOf = (sec: number): number => Date.parse(swedishDate.format(new Date(sec * 1000))) / 86_400_000;
/** "2026-12-17" for a day number. */
export const dayText = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);

/** A day number for "ÅÅÅÅ-MM-DD", or null when the text is not a real date. */
export function parseDay(text: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const ms = Date.parse(`${text}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== text) return null;
  return ms / 86_400_000;
}

export type RangeResult = { ok: true; fromDay: number; toDay: number } | { ok: false; error: string };

/**
 * The days a call asks for. Without `to` it is today, without `from` it is 30 days ending at `to`.
 * At most 31 days, and the start may not be after the end.
 */
export function parseRange(from: string | null, to: string | null, today: number): RangeResult {
  let toDay = today;
  if (to !== null) {
    const d = parseDay(to);
    if (d === null) return { ok: false, error: "Ogiltigt värde: to (skriv ÅÅÅÅ-MM-DD)" };
    toDay = d;
  }
  let fromDay = toDay - (DEFAULT_RANGE_DAYS - 1);
  if (from !== null) {
    const d = parseDay(from);
    if (d === null) return { ok: false, error: "Ogiltigt värde: from (skriv ÅÅÅÅ-MM-DD)" };
    fromDay = d;
  }
  if (fromDay > toDay) return { ok: false, error: "Ogiltigt värde: from får inte vara efter to" };
  if (toDay - fromDay + 1 > MAX_RANGE_DAYS) return { ok: false, error: `Ogiltigt värde: ett anrop får täcka högst ${MAX_RANGE_DAYS} dagar` };
  return { ok: true, fromDay, toDay };
}

// ---------- minutes ----------
interface Row {
  id: number;
  started_at: number;
  finished_at: number;
  duration_sec: number | null;
  strength_started_at: number | null;
  warmup_state: string | null;
  warmup_length_sec: number | null;
  warmup_watch_calories: number | null;
  warmup_watch_length_sec: number | null;
}

export interface DayMinutes { date: string; strengthMin: number; warmupMin: number; totalMin: number }
export interface WorkoutMinutes extends DayMinutes { startedAt: number }

/**
 * Strength: the trained time saved when the workout was finished. Workouts without one (finished without an effort)
 * use the time from the start of the strength part to the finish.
 */
const strengthSeconds = (r: Row): number => r.duration_sec ?? Math.max(0, r.finished_at - (r.strength_started_at ?? r.started_at));
/** Warm-up: the watch's length when it was fetched, otherwise the entered one (as the workout page shows it). 0 without a warm-up. */
const warmupSeconds = (r: Row): number =>
  r.warmup_state === "yes" ? ((r.warmup_watch_calories !== null ? r.warmup_watch_length_sec : null) ?? r.warmup_length_sec ?? 0) : 0;

/** Finished workouts that started on a day from `fromDay` to `toDay` (Swedish days). Workouts still going on are not included. */
function workoutRows(db: Db, userId: number, fromDay: number, toDay: number): Row[] {
  // A day of margin on each side, then the exact Swedish day is checked.
  const rows = db
    .prepare(
      `SELECT id, started_at, finished_at, duration_sec, strength_started_at, warmup_state, warmup_length_sec, warmup_watch_calories, warmup_watch_length_sec
       FROM workouts WHERE user_id = ? AND finished_at IS NOT NULL AND started_at >= ? AND started_at < ? ORDER BY started_at, id`,
    )
    .all(userId, (fromDay - 1) * 86_400, (toDay + 2) * 86_400) as unknown as Row[];
  return rows.filter((r) => {
    const d = dayOf(r.started_at);
    return d >= fromDay && d <= toDay;
  });
}

const minutes = (sec: number) => Math.round(sec / 60);

/** Every workout on its own. A workout without a whole minute of training is left out. */
export function minutesPerWorkout(db: Db, userId: number, fromDay: number, toDay: number): WorkoutMinutes[] {
  const out: WorkoutMinutes[] = [];
  for (const r of workoutRows(db, userId, fromDay, toDay)) {
    const strengthMin = minutes(strengthSeconds(r));
    const warmupMin = minutes(warmupSeconds(r));
    if (strengthMin + warmupMin === 0) continue;
    out.push({ date: dayText(dayOf(r.started_at)), strengthMin, warmupMin, totalMin: strengthMin + warmupMin, startedAt: r.started_at });
  }
  return out;
}

/** One row per day, with the seconds of all workouts of the day added together before they are rounded. Days without training are left out. */
export function minutesPerDay(db: Db, userId: number, fromDay: number, toDay: number): DayMinutes[] {
  const perDay = new Map<number, { strength: number; warmup: number }>();
  for (const r of workoutRows(db, userId, fromDay, toDay)) {
    const d = dayOf(r.started_at);
    const sums = perDay.get(d) ?? { strength: 0, warmup: 0 };
    sums.strength += strengthSeconds(r);
    sums.warmup += warmupSeconds(r);
    perDay.set(d, sums);
  }
  const out: DayMinutes[] = [];
  for (const [d, s] of [...perDay].sort((a, b) => a[0] - b[0])) {
    const strengthMin = minutes(s.strength);
    const warmupMin = minutes(s.warmup);
    if (strengthMin + warmupMin === 0) continue;
    out.push({ date: dayText(d), strengthMin, warmupMin, totalMin: strengthMin + warmupMin });
  }
  return out;
}
