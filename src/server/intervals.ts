import type { Db } from "./db.ts";
import { heartToRow, parseHeart, shareAboveZone1, suggestEffort, type Heart } from "./heart.ts";
import type { Effort } from "../shared/calories.ts";

/**
 * Watch data through Intervals.icu (0.5). Read only: the app only fetches the activity list,
 * it never sends or changes anything there. The API key stays on the server.
 */

/** A watch activity counts when it starts at most this long before or after the workout. */
export const MATCH_WINDOW_SECONDS = 10 * 60;
/** The activity type Intervals.icu uses for weight training. */
export const WEIGHT_TRAINING = "WeightTraining";

const BASE = "https://intervals.icu/api/v1";
const TIMEOUT_MS = 10_000;

export interface Activity {
  id?: unknown;
  type?: unknown;
  start_date?: unknown;
  start_date_local?: unknown;
  calories?: unknown;
  average_heartrate?: unknown;
  max_heartrate?: unknown;
  icu_hr_zone_times?: unknown;
  icu_hr_zones?: unknown;
}
export interface Candidate { id: string; startedAt: number; calories: number; heart: Heart | null }

export class IntervalsError extends Error {
  /** "rejected": wrong key or athlete ID. "unavailable": network problem or an unexpected answer. */
  kind: "rejected" | "unavailable";
  constructor(kind: IntervalsError["kind"], message: string) {
    super(message);
    this.kind = kind;
  }
}

// ---------- input checks ----------
/** Athlete IDs look like i123456. Digits only, so the value is safe to put in the address. */
export const normalizeAthleteId = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const id = v.trim().toLowerCase();
  return /^i\d{1,12}$/.test(id) ? id : null;
};
/** Printable characters without spaces, so the value is safe in a header. */
export const normalizeApiKey = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const key = v.trim();
  return /^[\x21-\x7e]{1,200}$/.test(key) ? key : null;
};

// ---------- credentials per user ----------
export interface IntervalsStatus { connected: boolean; athleteId: string | null }

export function getStatus(db: Db, userId: number): IntervalsStatus {
  const u = db.prepare("SELECT intervals_key, intervals_athlete FROM users WHERE id = ?").get(userId) as {
    intervals_key: string | null;
    intervals_athlete: string | null;
  };
  return { connected: !!u.intervals_key && !!u.intervals_athlete, athleteId: u.intervals_athlete };
}

/** Saves the athlete ID and, when given, a new key. Without a key the saved one is kept (null if there is none). */
export function saveCredentials(db: Db, userId: number, athleteId: string, apiKey: string | null): boolean {
  if (apiKey === null) {
    const has = db.prepare("SELECT intervals_key FROM users WHERE id = ?").get(userId) as { intervals_key: string | null };
    if (!has.intervals_key) return false;
    db.prepare("UPDATE users SET intervals_athlete = ? WHERE id = ?").run(athleteId, userId);
  } else {
    db.prepare("UPDATE users SET intervals_key = ?, intervals_athlete = ? WHERE id = ?").run(apiKey, athleteId, userId);
  }
  return true;
}

export function clearCredentials(db: Db, userId: number): void {
  db.prepare("UPDATE users SET intervals_key = NULL, intervals_athlete = NULL WHERE id = ?").run(userId);
}

// ---------- time ----------
const stockholm = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Stockholm",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const stockholmOffset = (epochSec: number): number => {
  const p = Object.fromEntries(stockholm.formatToParts(new Date(epochSec * 1000)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) / 1000 - epochSec;
};
/** "2026-12-05T18:42:00" read as Swedish time. Used only when the activity has no UTC start time. */
function swedishLocalToEpoch(local: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000;
  return asUtc - stockholmOffset(asUtc - stockholmOffset(asUtc));
}

/** Start of an activity in epoch seconds: the UTC time when present, otherwise the local time read as Swedish time. */
export function activityStart(a: Activity): number | null {
  if (typeof a.start_date === "string" && /(Z|[+-]\d{2}:?\d{2})$/.test(a.start_date)) {
    const ms = Date.parse(a.start_date);
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return typeof a.start_date_local === "string" ? swedishLocalToEpoch(a.start_date_local) : null;
}

// ---------- matching ----------
/**
 * Weight training activities with calories that start within 10 minutes (before or after)
 * of the workout. Every other activity type is ignored.
 */
export function matchActivities(list: unknown, workoutStart: number): Candidate[] {
  if (!Array.isArray(list)) return [];
  const out = new Map<string, Candidate>();
  for (const raw of list) {
    if (raw === null || typeof raw !== "object") continue;
    const a = raw as Activity;
    if (a.type !== WEIGHT_TRAINING) continue;
    if (typeof a.id !== "string" && typeof a.id !== "number") continue;
    if (typeof a.calories !== "number" || !Number.isFinite(a.calories) || a.calories <= 0) continue;
    const start = activityStart(a);
    if (start === null || Math.abs(start - workoutStart) > MATCH_WINDOW_SECONDS) continue;
    out.set(String(a.id), { id: String(a.id), startedAt: start, calories: a.calories, heart: parseHeart(a) });
  }
  return [...out.values()].sort((x, y) => x.startedAt - y.startedAt);
}

// ---------- fetching ----------
const day = (epochSec: number) => new Date(epochSec * 1000).toISOString().slice(0, 10);

/** One read-only GET to Intervals.icu. The key goes only in the header and is never repeated in an error. */
async function getJson(path: string, apiKey: string, fetchFn: typeof fetch): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(`${BASE}${path}`, {
      method: "GET",
      headers: { Authorization: `Basic ${Buffer.from(`API_KEY:${apiKey}`).toString("base64")}`, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new IntervalsError("unavailable", "Kunde inte nå Intervals.icu just nu. Försök igen om en stund.");
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new IntervalsError("rejected", "Intervals.icu avvisade uppgifterna. Kontrollera API-nyckel och athlete-ID på profilsidan.");
  }
  if (!res.ok) throw new IntervalsError("unavailable", "Intervals.icu svarade med ett fel. Försök igen om en stund.");
  try {
    return await res.json();
  } catch {
    throw new IntervalsError("unavailable", "Intervals.icu gav ett svar som appen inte förstod.");
  }
}

/** Reads the activity list around the workout's start (one day either side, so time zones cannot hide it). */
export const fetchActivities = (apiKey: string, athleteId: string, workoutStart: number, fetchFn: typeof fetch): Promise<unknown> =>
  getJson(`/athlete/${athleteId}/activities?oldest=${day(workoutStart - 86_400)}&newest=${day(workoutStart + 86_400)}`, apiKey, fetchFn);

// ---------- body weight ----------
/** The latest weight is looked for this far back. */
export const WEIGHT_LOOKBACK_DAYS = 30;
export interface WeightFound { weightKg: number; date: string }

/** The newest daily record with a usable weight (20 to 400 kg, the same limits as the profile). */
export function latestWeight(list: unknown): WeightFound | null {
  if (!Array.isArray(list)) return null;
  let best: WeightFound | null = null;
  for (const r of list) {
    if (r === null || typeof r !== "object") continue;
    const { id, weight } = r as { id?: unknown; weight?: unknown };
    if (typeof id !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(id)) continue;
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 20 || weight > 400) continue;
    const date = id.slice(0, 10);
    if (!best || date > best.date) best = { weightKg: weight, date };
  }
  return best;
}

export type WeightResult =
  | { status: "found"; weightKg: number; date: string }
  | { status: "none" }
  | { status: "not_connected" }
  | { status: "error"; message: string };

export async function fetchWeight(db: Db, userId: number, now: number, fetchFn: typeof fetch): Promise<WeightResult> {
  const cred = db.prepare("SELECT intervals_key, intervals_athlete FROM users WHERE id = ?").get(userId) as {
    intervals_key: string | null;
    intervals_athlete: string | null;
  };
  if (!cred.intervals_key || !cred.intervals_athlete) return { status: "not_connected" };
  try {
    const list = await getJson(
      `/athlete/${cred.intervals_athlete}/wellness?oldest=${day(now - WEIGHT_LOOKBACK_DAYS * 86_400)}&newest=${day(now + 86_400)}`,
      cred.intervals_key,
      fetchFn,
    );
    const found = latestWeight(list);
    return found ? { status: "found", ...found } : { status: "none" };
  } catch (e) {
    if (e instanceof IntervalsError) return { status: "error", message: e.message };
    throw e;
  }
}

// ---------- the whole step for one finished workout ----------
export type WatchResult =
  | { status: "used" }
  | { status: "none" }
  | { status: "choose"; candidates: Candidate[] }
  | { status: "not_connected" }
  | { status: "error"; message: string };

/**
 * Looks for the watch's calories for a finished workout. One match is used. Two or more are
 * never chosen between by the app: the user picks (activityId). Nothing found is a normal answer,
 * the estimate then stays.
 */
export async function syncWatch(
  db: Db,
  userId: number,
  workoutId: number,
  activityId: string | undefined,
  fetchFn: typeof fetch,
): Promise<WatchResult> {
  const w = db.prepare("SELECT started_at FROM workouts WHERE id = ? AND user_id = ? AND finished_at IS NOT NULL").get(workoutId, userId) as
    | { started_at: number }
    | undefined;
  if (!w) return { status: "none" };
  const cred = db.prepare("SELECT intervals_key, intervals_athlete FROM users WHERE id = ?").get(userId) as {
    intervals_key: string | null;
    intervals_athlete: string | null;
  };
  if (!cred.intervals_key || !cred.intervals_athlete) return { status: "not_connected" };

  let candidates: Candidate[];
  try {
    candidates = matchActivities(await fetchActivities(cred.intervals_key, cred.intervals_athlete, w.started_at, fetchFn), w.started_at);
  } catch (e) {
    if (e instanceof IntervalsError) return { status: "error", message: e.message };
    throw e;
  }

  // The calories always come from this fresh read, never from the browser.
  const chosen = activityId === undefined ? undefined : candidates.find((c) => c.id === activityId);
  const pick = chosen ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (pick) {
    // The heart rate always follows the activity that was used: an activity without one clears an older one.
    const h = heartToRow(pick.heart);
    db.prepare(
      `UPDATE workouts SET watch_calories = ?, watch_activity_id = ?, watch_started_at = ?,
        watch_avg_hr = ?, watch_max_hr = ?, watch_zone_times = ?, watch_zone_limits = ? WHERE id = ? AND user_id = ?`,
    ).run(pick.calories, pick.id, pick.startedAt, h.watch_avg_hr, h.watch_max_hr, h.watch_zone_times, h.watch_zone_limits, workoutId, userId);
    return { status: "used" };
  }
  return candidates.length === 0 ? { status: "none" } : { status: "choose", candidates };
}

// ---------- effort suggestion on the finish page (0.7) ----------
export type SuggestionResult =
  | { status: "found"; suggestion: Effort | null; share: number | null; hasHeart: boolean }
  | { status: "none" }
  | { status: "choose" }
  | { status: "not_connected" }
  | { status: "error"; message: string };

/**
 * Looks for the watch activity of a workout that is still open and suggests an effort level from its heart rate.
 * Read only: nothing is saved (the workout is not finished yet). With two or more matching activities
 * the app does not choose, so there is no suggestion. The user picks after finishing, as before.
 */
export async function suggestFromWatch(db: Db, userId: number, workoutId: number, fetchFn: typeof fetch): Promise<SuggestionResult> {
  const w = db.prepare("SELECT started_at FROM workouts WHERE id = ? AND user_id = ? AND finished_at IS NULL").get(workoutId, userId) as
    | { started_at: number }
    | undefined;
  if (!w) return { status: "none" };
  const cred = db.prepare("SELECT intervals_key, intervals_athlete FROM users WHERE id = ?").get(userId) as {
    intervals_key: string | null;
    intervals_athlete: string | null;
  };
  if (!cred.intervals_key || !cred.intervals_athlete) return { status: "not_connected" };

  let candidates: Candidate[];
  try {
    candidates = matchActivities(await fetchActivities(cred.intervals_key, cred.intervals_athlete, w.started_at, fetchFn), w.started_at);
  } catch (e) {
    if (e instanceof IntervalsError) return { status: "error", message: e.message };
    throw e;
  }
  if (candidates.length === 0) return { status: "none" };
  if (candidates.length > 1) return { status: "choose" };
  const heart = candidates[0].heart;
  const share = shareAboveZone1(heart?.zoneSeconds ?? null);
  return { status: "found", suggestion: suggestEffort(share), share, hasHeart: heart !== null };
}
