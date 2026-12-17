import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import * as auth from "./auth.ts";
import * as wk from "./workouts.ts";
import * as cal from "./calories.ts";
import * as iv from "./intervals.ts";
import { muscleBalance, muscleStats } from "./stats.ts";
import * as tr from "./training.ts";
import * as plans from "./plans.ts";
import * as mins from "./minutes.ts";
import { isGoal, MAX_PLAN_PERCENT, MIN_PLAN_PERCENT } from "../shared/goals.ts";
import { MAX_REPS_LEFT, MAX_TARGET_PERCENT, MIN_TARGET_PERCENT } from "../shared/strength.ts";
import { MUSCLES_SV, EQUIPMENT_SV, equipmentLabels, muscleLabels } from "./translate.ts";
import { addTest, readTest, testOut } from "./maxtest.ts";
import { MAX_TEST_REPS, MIN_TEST_REPS } from "../shared/maxtest.ts";
import { displayNameFor } from "../shared/names.ts";
import { isLang, type Lang } from "../shared/lang.ts";
import { headerLang, userLang } from "./lang.ts";
import { translateMessage } from "./messages.ts";
import { isWarmupType, MAX_WARMUP_MINUTES, MAX_WINDOW_MINUTES, MIN_WINDOW_MINUTES } from "../shared/warmup.ts";

const nowSec = () => Math.floor(Date.now() / 1000);

class HttpError extends Error {
  status: number;
  /** Extra fields in the error answer (0.14: how many seconds until the next API call is allowed). */
  extra: Record<string, unknown>;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  params: string[];
  query: URLSearchParams;
  body: Record<string, unknown>;
  userId: number | null;
  isAdmin: boolean;
  /** 0.15: the language of the answer: the account, else the device (X-Language), else English. The admin pages are Swedish. */
  lang: Lang;
}
type Handler = (ctx: Ctx) => unknown;
// "key" (0.14): the personal key of the training-minutes API, sent in the Authorization header. A login cookie does not open it.
interface Route { method: string; re: RegExp; access: "public" | "user" | "admin" | "key"; handler: Handler }

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    // 0.8.1: a cookie from another service on the same domain may hold a value that cannot be decoded.
    // It is skipped instead of crashing the request ("Serverfel").
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      continue;
    }
  }
  return out;
}

const int = (v: unknown, min: number, max: number, what: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new HttpError(400, `Ogiltigt värde: ${what}`);
  return v;
};
const num = (v: unknown, min: number, max: number, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new HttpError(400, `Ogiltigt värde: ${what}`);
  return v;
};
const str = (v: unknown, max: number, what: string): string => {
  if (typeof v !== "string" || v.trim() === "" || v.length > max) throw new HttpError(400, `Ogiltigt värde: ${what}`);
  return v.trim();
};

export interface AppDeps {
  /** Used for the calls to Intervals.icu. Tests replace it so nothing goes out on the network. */
  fetch?: typeof fetch;
}

export function createApp(db: Db, config: Config, deps: AppDeps = {}): Server {
  const fetchFn = deps.fetch ?? fetch;
  const limiter = new auth.AdminLimiter();
  const routes: Route[] = [];
  const add = (method: string, path: string, access: Route["access"], handler: Handler) => {
    routes.push({ method, re: new RegExp(`^${path.replace(/:id/g, "(\\d+)")}$`), access, handler });
  };

  /** The message of an Intervals.icu answer in the language of the user. */
  const inLang = <T>(r: T, lang: Lang): T => {
    const m = (r as { status?: string; message?: unknown }).message;
    return (r as { status?: string }).status === "error" && typeof m === "string" ? { ...r, message: translateMessage(m, lang) } : r;
  };

  const cookieOpts = (maxAge: number) =>
    `Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.secureCookies ? "; Secure" : ""}`;
  const setCookie = (res: ServerResponse, name: string, value: string, maxAge: number) => {
    const prev = res.getHeader("Set-Cookie");
    const list = Array.isArray(prev) ? prev : prev ? [String(prev)] : [];
    list.push(`${name}=${value}; ${cookieOpts(maxAge)}`);
    res.setHeader("Set-Cookie", list);
  };

  // ---------- user auth ----------
  add("POST", "/api/login", "public", (c) => {
    const username = typeof c.body.username === "string" ? c.body.username : "";
    const pin = typeof c.body.pin === "string" ? c.body.pin : "";
    const r = auth.attemptLogin(db, username, pin, nowSec());
    if (!r.ok) {
      if (r.reason === "locked") {
        throw new HttpError(429, `För många försök. Försök igen om ${Math.ceil(r.retryAfter / 60)} min.`);
      }
      throw new HttpError(401, "Fel användarnamn eller PIN.");
    }
    const token = auth.createSession(db, "user", r.user.id, nowSec());
    setCookie(c.res, "os_session", token, auth.USER_SESSION_SECONDS);
    return { username: r.user.username, language: userLang(db, r.user.id) };
  });
  add("POST", "/api/logout", "public", (c) => {
    auth.destroySession(db, parseCookies(c.req.headers.cookie).os_session);
    setCookie(c.res, "os_session", "", 0);
    return { ok: true };
  });
  add("GET", "/api/me", "user", (c) => {
    const u = db.prepare("SELECT username FROM users WHERE id = ?").get(c.userId) as { username: string };
    return { username: u.username, language: userLang(db, c.userId!) };
  });

  // ---------- exercises ----------
  const exerciseOut = (r: Record<string, unknown>) => ({
    id: r.id,
    nameSv: r.name_sv,
    nameEn: r.name_en,
    primaryMuscles: JSON.parse(String(r.primary_muscles)) as string[],
    secondaryMuscles: JSON.parse(String(r.secondary_muscles)) as string[],
    equipment: r.equipment,
    hidden: !!r.hidden,
    custom: !!r.custom,
  });
  const searchExercises = (q: string, muscle: string, includeHidden: boolean, lang: Lang = "sv") => {
    const where: string[] = [];
    const args: string[] = [];
    if (!includeHidden) where.push("hidden = 0");
    if (q) {
      where.push("(name_sv LIKE ? OR name_en LIKE ?)");
      args.push(`%${q}%`, `%${q}%`);
    }
    if (muscle) {
      where.push("primary_muscles LIKE ?");
      args.push(`%"${muscle.replace(/[^a-z ]/g, "")}"%`);
    }
    const sql = `SELECT * FROM exercises ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${lang === "en" ? "COALESCE(NULLIF(TRIM(name_en), ''), name_sv)" : "name_sv"} COLLATE NOCASE LIMIT 300`;
    return (db.prepare(sql).all(...args) as Record<string, unknown>[]).map(exerciseOut);
  };
  // 0.12: in the user app the English name is shown next to the Swedish one; the admin edits the Swedish name alone.
  // 0.15: in English the original English name is shown alone.
  const shown = <T extends { nameSv: unknown; nameEn: unknown }>(e: T, lang: Lang) => ({
    ...e,
    nameSv: displayNameFor(lang, String(e.nameSv), e.nameEn as string | null),
  });
  // 0.8: every exercise answer for a user says whether it is one of the user's favorites.
  const withFavorite = (userId: number, list: ReturnType<typeof exerciseOut>[], lang: Lang) => {
    const fav = tr.favoriteIds(db, userId);
    return list.map((e) => ({ ...shown(e, lang), favorite: fav.has(Number(e.id)) }));
  };
  add("GET", "/api/exercises", "user", (c) =>
    withFavorite(c.userId!, searchExercises(c.query.get("q") ?? "", c.query.get("muscle") ?? "", false, c.lang), c.lang),
  );
  // 0.8: "Favoriter" and "Mest använda" for the exercise picker.
  add("GET", "/api/exercises/quick", "user", (c) => ({
    favorites: withFavorite(c.userId!, tr.favoriteRows(db, c.userId!).map(exerciseOut), c.lang),
    mostUsed: withFavorite(c.userId!, tr.mostUsedRows(db, c.userId!, nowSec()).map(exerciseOut), c.lang),
  }));
  add("GET", "/api/exercises/:id", "user", (c) => {
    const id = Number(c.params[0]);
    const row = db.prepare("SELECT * FROM exercises WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row) throw new HttpError(404, "Övningen finns inte.");
    return {
      ...shown(exerciseOut(row), c.lang),
      // 0.15: in English the original English instructions are shown as they are, with no separate warning box.
      instructions: instructionsOf(row, c.lang),
      warning: c.lang === "en" ? null : ((row.warning_sv as string | null) ?? null),
      favorite: tr.favoriteIds(db, c.userId!).has(id),
      last: wk.lastPerformed(db, c.userId!, id),
      ...tr.trainingInfo(db, c.userId!, id, nowSec()),
    };
  });
  const instructionsOf = (row: Record<string, unknown>, lang: Lang): string[] => {
    const raw = lang === "en" ? row.instructions_en : row.instructions_sv;
    return raw ? (JSON.parse(String(raw)) as string[]) : [];
  };
  const visibleExercise = (id: number) => {
    if (!db.prepare("SELECT id FROM exercises WHERE id = ?").get(id)) throw new HttpError(404, "Övningen finns inte.");
  };
  add("PUT", "/api/exercises/:id/favorite", "user", (c) => {
    const id = Number(c.params[0]);
    visibleExercise(id);
    if (typeof c.body.favorite !== "boolean") throw new HttpError(400, "Ogiltigt värde: favorit");
    tr.setFavorite(db, c.userId!, id, c.body.favorite);
    return { favorite: c.body.favorite };
  });
  // The target percent of the estimated max for one exercise. `percent: null` goes back to the default from the profile.
  const targetPercentValue = (v: unknown, what: string) => int(v, MIN_TARGET_PERCENT, MAX_TARGET_PERCENT, what);
  add("PUT", "/api/exercises/:id/target", "user", (c) => {
    const id = Number(c.params[0]);
    visibleExercise(id);
    const percent = c.body.percent === null ? null : targetPercentValue(c.body.percent, "procent av max");
    tr.setTargetPercent(db, c.userId!, id, percent);
    return tr.trainingInfo(db, c.userId!, id, nowSec());
  });
  add("GET", "/api/meta", "public", (c) => ({
    muscles: muscleLabels(c.lang),
    equipment: equipmentLabels(db, c.lang),
    sourceUrl: config.sourceUrl,
  }));

  // ---------- statistics ----------
  add("GET", "/api/stats", "user", (c) => {
    const period = c.query.get("period") ?? "7";
    if (period !== "7" && period !== "30" && period !== "all") throw new HttpError(400, "Ogiltigt värde: period");
    return muscleStats(db, c.userId!, period, nowSec());
  });
  add("GET", "/api/balance", "user", (c) => muscleBalance(db, c.userId!, nowSec()));

  // ---------- profile ----------
  const bodyWeight = (v: unknown) => num(v, 20, 400, "kroppsvikt");
  // The Intervals.icu key is never part of the answer: only whether one is saved, and the athlete ID.
  const profileOut = (userId: number) => ({
    ...cal.getProfile(db, userId, nowSec()),
    intervals: iv.getStatus(db, userId),
    // 0.15: the language of the account.
    language: userLang(db, userId),
    // 0.8: the default target percent of the estimated max, and whether the reps-left question is asked after each set.
    targetPercent: tr.defaultPercent(db, userId),
    rirEnabled: (db.prepare("SELECT rir_enabled FROM users WHERE id = ?").get(userId) as { rir_enabled: number }).rir_enabled === 1,
    // 0.10: minutes before and after a start time in which watch data is looked for.
    watchWindowMin: (db.prepare("SELECT watch_window_min FROM users WHERE id = ?").get(userId) as { watch_window_min: number }).watch_window_min,
    // 0.14: whether the user has an API key (never the key itself), when it was made, and how several workouts on one day are returned.
    api: mins.apiStatus(db, userId),
  });
  add("GET", "/api/profile", "user", (c) => profileOut(c.userId!));
  add("PUT", "/api/profile", "user", (c) => {
    cal.saveWeight(db, c.userId!, bodyWeight(c.body.weightKg), nowSec());
    return profileOut(c.userId!);
  });
  add("PUT", "/api/profile/language", "user", (c) => {
    if (!isLang(c.body.language)) throw new HttpError(400, "Ogiltigt värde: språk");
    db.prepare("UPDATE users SET language = ? WHERE id = ?").run(c.body.language, c.userId!);
    // The answer is already in the new language.
    return profileOut(c.userId!);
  });
  add("PUT", "/api/profile/training", "user", (c) => {
    // Both values are checked before anything is saved.
    const percent = c.body.targetPercent === undefined ? null : targetPercentValue(c.body.targetPercent, "standardprocent av max");
    if (c.body.rirEnabled !== undefined && typeof c.body.rirEnabled !== "boolean") throw new HttpError(400, "Ogiltigt värde: reps kvar");
    if (percent !== null) db.prepare("UPDATE users SET target_percent = ? WHERE id = ?").run(percent, c.userId!);
    if (typeof c.body.rirEnabled === "boolean") db.prepare("UPDATE users SET rir_enabled = ? WHERE id = ?").run(c.body.rirEnabled ? 1 : 0, c.userId!);
    return profileOut(c.userId!);
  });
  add("PUT", "/api/profile/watch-window", "user", (c) => {
    const minutes = int(c.body.minutes, MIN_WINDOW_MINUTES, MAX_WINDOW_MINUTES, "minuter (1 till 60)");
    db.prepare("UPDATE users SET watch_window_min = ? WHERE id = ?").run(minutes, c.userId!);
    return profileOut(c.userId!);
  });
  add("PUT", "/api/profile/intervals", "user", (c) => {
    const athleteId = iv.normalizeAthleteId(c.body.athleteId);
    if (!athleteId) throw new HttpError(400, "Ogiltigt värde: athlete-ID (ser ut som i123456)");
    const keyGiven = typeof c.body.apiKey === "string" && c.body.apiKey.trim() !== "";
    const apiKey = keyGiven ? iv.normalizeApiKey(c.body.apiKey) : null;
    if (keyGiven && !apiKey) throw new HttpError(400, "Ogiltigt värde: API-nyckel");
    if (!iv.saveCredentials(db, c.userId!, athleteId, apiKey)) throw new HttpError(400, "Ange API-nyckel.");
    return profileOut(c.userId!);
  });
  // 0.14: the personal key of the training-minutes API. A new key replaces the old one, which stops working at once.
  // The key is in this one answer and is never shown again; only a hash is kept.
  add("POST", "/api/profile/api-key", "user", (c) => ({ key: mins.makeKey(db, c.userId!, nowSec()), ...profileOut(c.userId!) }));
  add("DELETE", "/api/profile/api-key", "user", (c) => {
    mins.removeKey(db, c.userId!);
    return profileOut(c.userId!);
  });
  add("PUT", "/api/profile/api-mode", "user", (c) => {
    if (!mins.isDayMode(c.body.mode)) throw new HttpError(400, "Ogiltigt värde: flera pass samma dag");
    mins.setMode(db, c.userId!, c.body.mode);
    return profileOut(c.userId!);
  });
  // The latest weight from Intervals.icu. Read only: nothing is saved until the user finishes a workout or saves the profile.
  add("GET", "/api/profile/intervals-weight", "user", async (c) => inLang(await iv.fetchWeight(db, c.userId!, nowSec(), fetchFn), c.lang));
  add("DELETE", "/api/profile/intervals", "user", (c) => {
    iv.clearCredentials(db, c.userId!);
    return profileOut(c.userId!);
  });

  // ---------- training minutes for other programs (0.14) ----------
  // At most `apiLimitPerHour` calls per key in a fixed hour counted from the first call. 0 = no limit.
  const apiWindows = new Map<number, { start: number; count: number }>();
  const checkApiLimit = (userId: number, now: number, res: ServerResponse) => {
    const limit = config.apiLimitPerHour;
    if (limit <= 0) return;
    const w = apiWindows.get(userId);
    if (!w || now - w.start >= 3600) {
      apiWindows.set(userId, { start: now, count: 1 });
      return;
    }
    if (w.count >= limit) {
      const wait = w.start + 3600 - now;
      res.setHeader("Retry-After", String(wait));
      throw new HttpError(429, `För många anrop. Försök igen om ${wait} sekunder.`, { retryAfter: wait });
    }
    w.count += 1;
  };
  // GET /api/v1/minutes?from=ÅÅÅÅ-MM-DD&to=ÅÅÅÅ-MM-DD, with the key as "Authorization: Bearer <key>".
  add("GET", "/api/v1/minutes", "key", (c) => {
    const r = mins.parseRange(c.query.get("from"), c.query.get("to"), mins.dayOf(nowSec()));
    if (!r.ok) throw new HttpError(400, r.error);
    const mode = mins.apiStatus(db, c.userId!).mode;
    const head = { mode, from: mins.dayText(r.fromDay), to: mins.dayText(r.toDay) };
    return mode === "each"
      ? { ...head, workouts: mins.minutesPerWorkout(db, c.userId!, r.fromDay, r.toDay) }
      : { ...head, days: mins.minutesPerDay(db, c.userId!, r.fromDay, r.toDay) };
  });

  // ---------- workouts ----------
  add("GET", "/api/workouts", "user", (c) => wk.listHistory(db, c.userId!));
  add("GET", "/api/workouts/active", "user", (c) => {
    const id = wk.activeWorkoutId(db, c.userId!);
    return id ? wk.getWorkout(db, c.userId!, id) : null;
  });
  add("POST", "/api/workouts", "user", (c) => {
    const id = wk.startWorkout(db, c.userId!, nowSec());
    return wk.getWorkout(db, c.userId!, id);
  });
  add("GET", "/api/workouts/:id", "user", (c) => {
    const w = wk.getWorkout(db, c.userId!, Number(c.params[0]));
    if (!w) throw new HttpError(404, "Passet finns inte.");
    return w;
  });
  add("POST", "/api/workouts/:id/finish", "user", (c) => {
    const id = Number(c.params[0]);
    const now = nowSec();
    const open = db
      .prepare("SELECT started_at, strength_started_at, warmup_state FROM workouts WHERE id = ? AND user_id = ? AND finished_at IS NULL")
      .get(id, c.userId!) as { started_at: number; strength_started_at: number | null; warmup_state: string | null } | undefined;
    if (!open) throw new HttpError(404, "Passet finns inte eller är redan avslutat.");

    // Without an effort (an app page loaded before the update) the workout gets no calories.
    let effort: cal.Effort | null = null;
    let duration: number | null = null;
    if (c.body.effort !== undefined) {
      if (!cal.isEffort(c.body.effort)) throw new HttpError(400, "Ogiltigt värde: ansträngning");
      effort = c.body.effort;
      // The trained time is the strength part; a warm-up has its own length.
      const openFor = now - (open.strength_started_at ?? open.started_at);
      duration = openFor;
      if (openFor > cal.ASK_DURATION_AFTER_SECONDS) {
        if (c.body.minutes === undefined) throw new HttpError(400, "Ange hur länge du tränade.");
        duration = int(c.body.minutes, 1, Math.ceil(openFor / 60), "minuter") * 60;
      }
    }
    if (open.warmup_state === "running") throw new HttpError(400, "Tryck Starta styrkan först.");
    let warmupEffort: cal.Effort | null = null;
    if (open.warmup_state === "yes" && effort) {
      const given = c.body.warmupEffort ?? "normal";
      if (!cal.isEffort(given)) throw new HttpError(400, "Ogiltigt värde: ansträngning för uppvärmningen");
      warmupEffort = given;
    }
    // All values are checked before anything is saved.
    if (c.body.weightKg !== undefined) cal.saveWeight(db, c.userId!, bodyWeight(c.body.weightKg), now);
    const weight = cal.getProfile(db, c.userId!, now).weightKg;
    // An unanswered warm-up question counts as skipped.
    db.prepare(
      "UPDATE workouts SET finished_at = ?, effort = ?, duration_sec = ?, weight_kg = ?, warmup_effort = ?, warmup_state = NULLIF(warmup_state, 'ask') WHERE id = ?",
    ).run(now, effort, duration, effort ? weight : null, warmupEffort, id);
    plans.planUsed(db, c.userId!, id);
    return wk.getWorkout(db, c.userId!, id);
  });
  // 0.6: change a finished workout: start time (the finish time moves with it), effort and trained minutes.
  // Sets and exercises have their own routes. Watch calories already fetched are kept.
  add("PATCH", "/api/workouts/:id", "user", (c) => {
    const id = Number(c.params[0]);
    const now = nowSec();
    const w = db
      .prepare(
        "SELECT started_at, finished_at, effort, duration_sec, weight_kg, strength_started_at, warmup_state, warmup_started_at, warmup_effort FROM workouts WHERE id = ? AND user_id = ? AND finished_at IS NOT NULL",
      )
      .get(id, c.userId!) as
      | {
          started_at: number;
          finished_at: number;
          effort: cal.Effort | null;
          duration_sec: number | null;
          weight_kg: number | null;
          strength_started_at: number | null;
          warmup_state: string | null;
          warmup_started_at: number | null;
          warmup_effort: cal.Effort | null;
        }
      | undefined;
    if (!w) throw new HttpError(404, "Passet finns inte eller är inte avslutat.");

    // All values are checked before anything is saved.
    let startedAt = w.started_at;
    let finishedAt = w.finished_at;
    if (c.body.startedAt !== undefined) {
      startedAt = int(c.body.startedAt, 1, Number.MAX_SAFE_INTEGER, "starttid");
      finishedAt = w.finished_at + (startedAt - w.started_at); // the workout keeps its length
      if (finishedAt > now) throw new HttpError(400, "Passet kan inte ligga i framtiden.");
    }
    // Moving the workout moves the warm-up and the strength start with it.
    const moved = startedAt - w.started_at;
    let strengthAt = w.strength_started_at === null ? null : w.strength_started_at + moved;
    const warmupAt = w.warmup_started_at === null ? null : w.warmup_started_at + moved;
    const oldLength = w.finished_at - (w.strength_started_at ?? w.started_at);
    if (c.body.strengthStartedAt !== undefined) {
      strengthAt = int(c.body.strengthStartedAt, finishedAt - 86_400, finishedAt, "styrkans starttid");
    }
    const length = finishedAt - (strengthAt ?? startedAt);

    let effort = w.effort;
    let duration = w.duration_sec;
    if (c.body.effort !== undefined) {
      if (!cal.isEffort(c.body.effort)) throw new HttpError(400, "Ogiltigt värde: ansträngning");
      effort = c.body.effort;
    }
    if (c.body.minutes !== undefined) duration = int(c.body.minutes, 1, Math.max(1, Math.ceil(length / 60)), "minuter") * 60;
    // A new strength start: minutes that were the whole strength part follow it, and are never longer than it.
    else if (c.body.strengthStartedAt !== undefined && duration !== null) {
      duration = duration === oldLength ? length : Math.min(duration, length);
    }
    // An effort on a workout that had none uses the whole length of the workout, unless minutes are given.
    if (effort && duration === null) duration = length;

    // The weight used is the one saved with the workout, otherwise the profile weight (as when a first weight is saved).
    let weight = w.weight_kg;
    if (effort && weight === null) weight = cal.getProfile(db, c.userId!, now).weightKg;

    let warmupEffort = w.warmup_effort;
    if (c.body.warmupEffort !== undefined) {
      if (!cal.isEffort(c.body.warmupEffort)) throw new HttpError(400, "Ogiltigt värde: ansträngning för uppvärmningen");
      warmupEffort = c.body.warmupEffort;
    }
    if (w.warmup_state === "yes" && effort && warmupEffort === null) warmupEffort = "normal";
    if (warmupEffort && weight === null) weight = cal.getProfile(db, c.userId!, now).weightKg;

    db.prepare(
      "UPDATE workouts SET started_at = ?, finished_at = ?, effort = ?, duration_sec = ?, weight_kg = ?, strength_started_at = ?, warmup_started_at = ?, warmup_effort = ? WHERE id = ?",
    ).run(startedAt, finishedAt, effort, effort ? duration : null, effort || warmupEffort ? weight : null, strengthAt, warmupAt, warmupEffort, id);
    return wk.getWorkout(db, c.userId!, id);
  });
  // 0.10: the warm-up. Saved on an ongoing or a finished workout; removing it on an unanswered workout means "skip".
  const ownedWorkout = (userId: number, id: number) => {
    const w = db.prepare("SELECT started_at, finished_at, effort, warmup_state FROM workouts WHERE id = ? AND user_id = ?").get(id, userId) as
      | { started_at: number; finished_at: number | null; effort: cal.Effort | null; warmup_state: string | null }
      | undefined;
    if (!w) throw new HttpError(404, "Passet finns inte.");
    return w;
  };
  add("PUT", "/api/workouts/:id/warmup", "user", (c) => {
    const id = Number(c.params[0]);
    const now = nowSec();
    const w = ownedWorkout(c.userId!, id);
    if (!isWarmupType(c.body.type)) throw new HttpError(400, "Välj typ av uppvärmning.");
    const minutes = int(c.body.minutes, 1, MAX_WARMUP_MINUTES, "uppvärmningens längd i minuter");
    // At most a day before the workout, and never in the future (one minute of leeway for the phone's clock).
    const startedAt = int(c.body.startedAt, w.started_at - 86_400, now + 60, "uppvärmningens starttid");
    db.prepare("UPDATE workouts SET warmup_state = 'yes', warmup_type = ?, warmup_length_sec = ?, warmup_started_at = ? WHERE id = ?").run(
      c.body.type,
      minutes * 60,
      startedAt,
      id,
    );
    // A warm-up added to a finished workout: the strength part is where the workout started, and it gets calories like the rest.
    if (w.finished_at !== null) {
      db.prepare("UPDATE workouts SET strength_started_at = COALESCE(strength_started_at, started_at) WHERE id = ?").run(id);
      if (w.effort) {
        db.prepare("UPDATE workouts SET warmup_effort = COALESCE(warmup_effort, 'normal'), weight_kg = COALESCE(weight_kg, ?) WHERE id = ?").run(
          cal.getProfile(db, c.userId!, now).weightKg,
          id,
        );
      }
    }
    return wk.getWorkout(db, c.userId!, id);
  });
  // 0.12: "Starta uppvärmning". The type can be changed while the stopwatch goes; the start time stays.
  add("POST", "/api/workouts/:id/warmup/start", "user", (c) => {
    const id = Number(c.params[0]);
    const w = ownedWorkout(c.userId!, id);
    if (w.finished_at !== null || (w.warmup_state !== "ask" && w.warmup_state !== "running")) {
      throw new HttpError(400, "Uppvärmningen kan inte startas nu.");
    }
    if (!isWarmupType(c.body.type)) throw new HttpError(400, "Välj typ av uppvärmning.");
    db.prepare(
      `UPDATE workouts SET warmup_started_at = CASE warmup_state WHEN 'running' THEN warmup_started_at ELSE ? END,
        warmup_state = 'running', warmup_type = ?, warmup_length_sec = NULL WHERE id = ?`,
    ).run(nowSec(), c.body.type, id);
    return wk.getWorkout(db, c.userId!, id);
  });
  add("DELETE", "/api/workouts/:id/warmup", "user", (c) => {
    const id = Number(c.params[0]);
    const w = ownedWorkout(c.userId!, id);
    // A pressed "Starta styrkan" is kept. Without one, strength starts where the workout started.
    db.prepare(
      `UPDATE workouts SET warmup_state = NULL, warmup_type = NULL, warmup_length_sec = NULL, warmup_started_at = NULL, warmup_effort = NULL,
        warmup_watch_calories = NULL, warmup_watch_activity_id = NULL, warmup_watch_started_at = NULL, warmup_watch_length_sec = NULL,
        warmup_watch_avg_hr = NULL, warmup_watch_max_hr = NULL, warmup_watch_zone_times = NULL, warmup_watch_zone_limits = NULL
        WHERE id = ?`,
    ).run(id);
    return wk.getWorkout(db, c.userId!, id);
  });
  add("POST", "/api/workouts/:id/strength-start", "user", (c) => {
    const id = Number(c.params[0]);
    const w = ownedWorkout(c.userId!, id);
    if (w.finished_at !== null) throw new HttpError(400, "Passet är redan avslutat.");
    const now = nowSec();
    // 0.12: a running warm-up stopwatch stops here and fills in the minutes (whole minutes, at least 1).
    db.prepare(
      `UPDATE workouts SET warmup_state = 'yes', warmup_length_sec = 60 * MIN(?, MAX(1, CAST(ROUND((? - warmup_started_at) / 60.0) AS INTEGER)))
       WHERE id = ? AND warmup_state = 'running'`,
    ).run(MAX_WARMUP_MINUTES, now, id);
    db.prepare("UPDATE workouts SET strength_started_at = COALESCE(strength_started_at, ?) WHERE id = ?").run(now, id);
    return wk.getWorkout(db, c.userId!, id);
  });
  // Fetches the watch's calories for a finished workout. "Nothing found yet" is a normal answer.
  add("POST", "/api/workouts/:id/watch", "user", async (c) => {
    const id = Number(c.params[0]);
    const w = wk.getWorkout(db, c.userId!, id);
    if (!w || !w.finishedAt) throw new HttpError(404, "Passet finns inte eller är inte avslutat.");
    const pick = c.body.activityId;
    if (pick !== undefined && (typeof pick !== "string" || pick.length > 64)) throw new HttpError(400, "Ogiltigt värde: aktivitet");
    const part = c.body.part === "warmup" ? "warmup" : "strength";
    const result = inLang(await iv.syncWatch(db, c.userId!, id, pick, fetchFn, part), c.lang);
    return { ...result, workout: wk.getWorkout(db, c.userId!, id) };
  });
  // 0.7: effort suggestion from the watch's heart rate, for the finish page. Read only: nothing is saved here.
  add("GET", "/api/workouts/:id/effort-suggestion", "user", async (c) =>
    inLang(await iv.suggestFromWatch(db, c.userId!, Number(c.params[0]), fetchFn, c.query.get("part") === "warmup" ? "warmup" : "strength"), c.lang),
  );
  add("DELETE", "/api/workouts/:id", "user", (c) => {
    const r = db.prepare("DELETE FROM workouts WHERE id = ? AND user_id = ?").run(Number(c.params[0]), c.userId!);
    if (r.changes === 0) throw new HttpError(404, "Passet finns inte.");
    return { ok: true };
  });
  add("POST", "/api/workouts/:id/exercises", "user", (c) => {
    const id = Number(c.params[0]);
    const w = wk.getWorkout(db, c.userId!, id);
    if (!w) throw new HttpError(404, "Passet finns inte.");
    const exId = int(c.body.exerciseId, 1, Number.MAX_SAFE_INTEGER, "övning");
    const ex = db.prepare("SELECT id FROM exercises WHERE id = ? AND hidden = 0").get(exId);
    if (!ex) throw new HttpError(404, "Övningen finns inte.");
    db.prepare("INSERT INTO workout_exercises (workout_id, exercise_id, position) VALUES (?, ?, ?)").run(id, exId, w.exercises.length);
    return wk.getWorkout(db, c.userId!, id);
  });
  add("DELETE", "/api/workout-exercises/:id", "user", (c) => {
    const own = wk.ownsWorkoutExercise(db, c.userId!, Number(c.params[0]));
    if (!own) throw new HttpError(404, "Hittades inte.");
    db.prepare("DELETE FROM workout_exercises WHERE id = ?").run(Number(c.params[0]));
    return wk.getWorkout(db, c.userId!, own.workoutId);
  });
  add("POST", "/api/workout-exercises/:id/sets", "user", (c) => {
    const weId = Number(c.params[0]);
    const own = wk.ownsWorkoutExercise(db, c.userId!, weId);
    if (!own) throw new HttpError(404, "Hittades inte.");
    const reps = int(c.body.reps, 1, 1000, "reps");
    const weight = num(c.body.weightKg, 0, 2000, "kg");
    // 0.8: reps left is optional; a skipped question leaves it empty.
    const repsLeft = c.body.repsLeft === undefined || c.body.repsLeft === null ? null : int(c.body.repsLeft, 0, MAX_REPS_LEFT, "reps kvar");
    const pos = (db.prepare("SELECT COUNT(*) AS n FROM sets WHERE workout_exercise_id = ?").get(weId) as { n: number }).n;
    db.prepare("INSERT INTO sets (workout_exercise_id, reps, weight_kg, position, reps_left) VALUES (?, ?, ?, ?, ?)").run(weId, reps, weight, pos, repsLeft);
    return wk.getWorkout(db, c.userId!, own.workoutId);
  });
  /** A set that belongs to the user, in an ongoing or a finished workout. */
  const ownedSet = (userId: number, setId: number) =>
    db
      .prepare(
        `SELECT s.id, we.id AS we_id FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
         JOIN workouts w ON w.id = we.workout_id WHERE s.id = ? AND w.user_id = ?`,
      )
      .get(setId, userId) as { id: number; we_id: number } | undefined;
  add("DELETE", "/api/sets/:id", "user", (c) => {
    const row = ownedSet(c.userId!, Number(c.params[0]));
    if (!row) throw new HttpError(404, "Hittades inte.");
    db.prepare("DELETE FROM sets WHERE id = ?").run(row.id);
    const own = wk.ownsWorkoutExercise(db, c.userId!, row.we_id)!;
    return wk.getWorkout(db, c.userId!, own.workoutId);
  });
  // 0.8: how many reps were left after a set. `repsLeft: null` clears the answer (the set counts as skipped).
  add("PUT", "/api/sets/:id/reps-left", "user", (c) => {
    const row = ownedSet(c.userId!, Number(c.params[0]));
    if (!row) throw new HttpError(404, "Hittades inte.");
    const repsLeft = c.body.repsLeft === null ? null : int(c.body.repsLeft, 0, MAX_REPS_LEFT, "reps kvar");
    db.prepare("UPDATE sets SET reps_left = ? WHERE id = ?").run(repsLeft, row.id);
    const own = wk.ownsWorkoutExercise(db, c.userId!, row.we_id)!;
    return wk.getWorkout(db, c.userId!, own.workoutId);
  });
  // 0.6: change the reps and kg of a logged set.
  add("PATCH", "/api/sets/:id", "user", (c) => {
    const row = ownedSet(c.userId!, Number(c.params[0]));
    if (!row) throw new HttpError(404, "Hittades inte.");
    const reps = int(c.body.reps, 1, 1000, "reps");
    const weight = num(c.body.weightKg, 0, 2000, "kg");
    db.prepare("UPDATE sets SET reps = ?, weight_kg = ? WHERE id = ?").run(reps, weight, row.id);
    const own = wk.ownsWorkoutExercise(db, c.userId!, row.we_id)!;
    return wk.getWorkout(db, c.userId!, own.workoutId);
  });

  // ---------- 0.12: max strength test ----------
  add("POST", "/api/maxtest", "user", (c) => {
    const exerciseId = int(c.body.exerciseId, 1, Number.MAX_SAFE_INTEGER, "övning");
    visibleExercise(exerciseId);
    const kind = c.body.kind;
    if (kind !== "one" && kind !== "reps") throw new HttpError(400, "Ogiltigt värde: sorts test");
    const reps = kind === "reps" ? int(c.body.reps, MIN_TEST_REPS, MAX_TEST_REPS, "reps") : null;
    const base = tr.estimatedMaxFor(db, c.userId!, exerciseId, nowSec());
    if (base === null) throw new HttpError(400, "Testet kräver en uppskattad max för övningen.");
    const workoutId = wk.startWorkout(db, c.userId!, nowSec());
    addTest(db, workoutId, exerciseId, { kind, base, reps, done: false });
    return wk.getWorkout(db, c.userId!, workoutId);
  });
  // "ok" logs the lift as a set; "miss" and "stop" end the test.
  add("POST", "/api/workout-exercises/:id/maxtest", "user", (c) => {
    const weId = Number(c.params[0]);
    const own = wk.ownsWorkoutExercise(db, c.userId!, weId);
    if (!own || own.finished) throw new HttpError(404, "Hittades inte.");
    const row = db.prepare("SELECT maxtest FROM workout_exercises WHERE id = ?").get(weId) as { maxtest: string | null };
    const state = readTest(row.maxtest);
    if (!state || state.done) throw new HttpError(400, "Inget test pågår.");
    const result = c.body.result;
    if (result !== "ok" && result !== "miss" && result !== "stop") throw new HttpError(400, "Ogiltigt värde: resultat");
    if (result === "ok") {
      const sets = db.prepare("SELECT reps, weight_kg AS weightKg FROM sets WHERE workout_exercise_id = ? ORDER BY position").all(weId) as
        { reps: number; weightKg: number }[];
      const reps = state.kind === "one" ? testOut(state, sets).next!.reps : int(c.body.reps, 1, 1000, "reps");
      const weight = num(c.body.weightKg, 0.5, 2000, "kg");
      db.prepare("INSERT INTO sets (workout_exercise_id, reps, weight_kg, position) VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM sets WHERE workout_exercise_id = ?))").run(weId, reps, weight, weId);
    }
    if (result !== "ok" || state.kind === "reps") {
      db.prepare("UPDATE workout_exercises SET maxtest = ? WHERE id = ?").run(JSON.stringify({ ...state, done: true }), weId);
    }
    return wk.getWorkout(db, c.userId!, own.workoutId);
  });

  // ---------- 0.11: training goal and planned workouts ----------
  const goalValue = (v: unknown) => {
    if (v === null || v === undefined) return null;
    if (!isGoal(v)) throw new HttpError(400, "Ogiltigt värde: träningsmål");
    return v;
  };
  add("PUT", "/api/workout-exercises/:id/goal", "user", (c) => {
    const weId = Number(c.params[0]);
    const own = wk.ownsWorkoutExercise(db, c.userId!, weId);
    if (!own || own.finished) throw new HttpError(404, "Hittades inte.");
    db.prepare("UPDATE workout_exercises SET goal = ? WHERE id = ?").run(goalValue(c.body.goal), weId);
    return wk.getWorkout(db, c.userId!, own.workoutId);
  });
  const record = (v: unknown, what: string): Record<string, unknown> => {
    if (v === null || typeof v !== "object" || Array.isArray(v)) throw new HttpError(400, `Ogiltigt värde: ${what}`);
    return v as Record<string, unknown>;
  };
  const list = (v: unknown, max: number, what: string): unknown[] => {
    if (!Array.isArray(v) || v.length > max) throw new HttpError(400, `Ogiltigt värde: ${what}`);
    return v;
  };
  const planInput = (b: Record<string, unknown>): plans.PlanInput => {
    const name = str(b.name, 60, "namn på passet");
    let date: string | null = null;
    if (b.date !== null && b.date !== undefined && b.date !== "") {
      const d = typeof b.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? new Date(`${b.date}T00:00:00Z`) : null;
      if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== b.date) throw new HttpError(400, "Ogiltigt värde: datum");
      date = b.date as string;
    }
    let warmup: plans.PlanInput["warmup"] = null;
    if (b.warmup !== null && b.warmup !== undefined) {
      const w = record(b.warmup, "uppvärmning");
      if (!isWarmupType(w.type)) throw new HttpError(400, "Välj typ av uppvärmning.");
      warmup = { type: w.type, minutes: int(w.minutes, 1, MAX_WARMUP_MINUTES, "uppvärmningens längd i minuter") };
    }
    const exercises = list(b.exercises, 30, "övningar").map((raw) => {
      const e = record(raw, "övning");
      const exerciseId = int(e.exerciseId, 1, Number.MAX_SAFE_INTEGER, "övning");
      visibleExercise(exerciseId);
      const sets = list(e.sets, 30, "set").map((rawSet) => {
        const s = record(rawSet, "set");
        return {
          reps: int(s.reps, 1, 1000, "reps"),
          percent: s.percent === null || s.percent === undefined ? null : int(s.percent, MIN_PLAN_PERCENT, MAX_PLAN_PERCENT, "procent av max"),
          weightKg: s.weightKg === null || s.weightKg === undefined ? null : num(s.weightKg, 0, 2000, "kg"),
        };
      });
      return { exerciseId, goal: goalValue(e.goal), sets };
    });
    return { name, date, keep: b.keep === true, warmup, exercises };
  };
  const planOr404 = (userId: number, id: number) => {
    const p = plans.getPlan(db, userId, id, nowSec());
    if (!p) throw new HttpError(404, "Planen finns inte.");
    return p;
  };
  add("GET", "/api/plans", "user", (c) => plans.listPlans(db, c.userId!));
  add("GET", "/api/plans/:id", "user", (c) => planOr404(c.userId!, Number(c.params[0])));
  add("POST", "/api/plans", "user", (c) => {
    const id = plans.savePlan(db, c.userId!, null, planInput(c.body), nowSec())!;
    return planOr404(c.userId!, id);
  });
  add("PUT", "/api/plans/:id", "user", (c) => {
    const id = Number(c.params[0]);
    planOr404(c.userId!, id);
    plans.savePlan(db, c.userId!, id, planInput(c.body), nowSec());
    return planOr404(c.userId!, id);
  });
  add("DELETE", "/api/plans/:id", "user", (c) => {
    if (!plans.deletePlan(db, c.userId!, Number(c.params[0]))) throw new HttpError(404, "Planen finns inte.");
    return { ok: true };
  });
  add("POST", "/api/plans/:id/start", "user", (c) => {
    const r = plans.startPlan(db, c.userId!, Number(c.params[0]), nowSec());
    if (r.status === "missing") throw new HttpError(404, "Planen finns inte.");
    if (r.status === "busy") throw new HttpError(409, "Du har redan ett pågående pass. Avsluta eller släng det först.");
    return wk.getWorkout(db, c.userId!, r.workoutId);
  });

  // ---------- admin ----------
  add("POST", "/api/admin/login", "public", (c) => {
    const wait = limiter.check(nowSec());
    if (wait > 0) throw new HttpError(429, `För många försök. Försök igen om ${Math.ceil(wait / 60)} min.`);
    const pw = typeof c.body.password === "string" ? c.body.password : "";
    if (!auth.passwordMatches(pw, config.adminPassword)) {
      limiter.fail(nowSec());
      throw new HttpError(401, "Fel lösenord.");
    }
    limiter.succeed();
    const token = auth.createSession(db, "admin", null, nowSec());
    setCookie(c.res, "os_admin", token, auth.ADMIN_SESSION_SECONDS);
    return { ok: true };
  });
  add("POST", "/api/admin/logout", "public", (c) => {
    auth.destroySession(db, parseCookies(c.req.headers.cookie).os_admin);
    setCookie(c.res, "os_admin", "", 0);
    return { ok: true };
  });
  add("GET", "/api/admin/session", "admin", () => ({ ok: true }));

  const userOut = (r: Record<string, unknown>) => ({
    id: r.id,
    username: r.username,
    active: !!r.active,
    locked: Number(r.locked_until) > nowSec(),
    createdAt: r.created_at,
  });
  add("GET", "/api/admin/users", "admin", () =>
    (db.prepare("SELECT id, username, active, locked_until, created_at FROM users ORDER BY username").all() as Record<string, unknown>[]).map(userOut),
  );
  add("POST", "/api/admin/users", "admin", (c) => {
    if (!auth.isValidUsername(c.body.username)) throw new HttpError(400, "Användarnamn: 2–32 tecken (bokstäver, siffror, _ . -).");
    if (!auth.isValidPin(c.body.pin)) throw new HttpError(400, "PIN måste vara exakt 6 siffror.");
    try {
      db.prepare("INSERT INTO users (username, pin_hash, created_at) VALUES (?, ?, ?)").run(c.body.username, auth.hashPin(c.body.pin), nowSec());
    } catch {
      throw new HttpError(409, "Användarnamnet finns redan.");
    }
    return { ok: true };
  });
  add("PATCH", "/api/admin/users/:id", "admin", (c) => {
    const id = Number(c.params[0]);
    if (!db.prepare("SELECT id FROM users WHERE id = ?").get(id)) throw new HttpError(404, "Användaren finns inte.");
    if (c.body.pin !== undefined) {
      if (!auth.isValidPin(c.body.pin)) throw new HttpError(400, "PIN måste vara exakt 6 siffror.");
      db.prepare("UPDATE users SET pin_hash = ?, failed_attempts = 0, locked_until = 0 WHERE id = ?").run(auth.hashPin(c.body.pin), id);
    }
    if (c.body.active !== undefined) {
      db.prepare("UPDATE users SET active = ? WHERE id = ?").run(c.body.active ? 1 : 0, id);
      if (!c.body.active) db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    }
    if (c.body.unlock === true) db.prepare("UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE id = ?").run(id);
    return { ok: true };
  });

  add("GET", "/api/admin/exercises", "admin", (c) => searchExercises(c.query.get("q") ?? "", "", true));
  const muscleList = (v: unknown): string[] => {
    if (!Array.isArray(v)) return [];
    return v.filter((m): m is string => typeof m === "string" && m in MUSCLES_SV);
  };
  add("POST", "/api/admin/exercises", "admin", (c) => {
    const nameSv = str(c.body.nameSv, 120, "svenskt namn");
    const nameEn = typeof c.body.nameEn === "string" && c.body.nameEn.trim() ? c.body.nameEn.trim().slice(0, 120) : null;
    db.prepare(
      "INSERT INTO exercises (name_sv, name_en, primary_muscles, secondary_muscles, equipment, custom) VALUES (?, ?, ?, ?, ?, 1)",
    ).run(
      nameSv,
      nameEn,
      JSON.stringify(muscleList(c.body.primaryMuscles)),
      JSON.stringify(muscleList(c.body.secondaryMuscles)),
      typeof c.body.equipment === "string" ? c.body.equipment.slice(0, 40) : null,
    );
    return { ok: true };
  });
  add("PATCH", "/api/admin/exercises/:id", "admin", (c) => {
    const id = Number(c.params[0]);
    if (!db.prepare("SELECT id FROM exercises WHERE id = ?").get(id)) throw new HttpError(404, "Övningen finns inte.");
    if (c.body.nameSv !== undefined) db.prepare("UPDATE exercises SET name_sv = ? WHERE id = ?").run(str(c.body.nameSv, 120, "svenskt namn"), id);
    if (c.body.hidden !== undefined) db.prepare("UPDATE exercises SET hidden = ? WHERE id = ?").run(c.body.hidden ? 1 : 0, id);
    if (c.body.primaryMuscles !== undefined)
      db.prepare("UPDATE exercises SET primary_muscles = ? WHERE id = ?").run(JSON.stringify(muscleList(c.body.primaryMuscles)), id);
    if (c.body.secondaryMuscles !== undefined)
      db.prepare("UPDATE exercises SET secondary_muscles = ? WHERE id = ?").run(JSON.stringify(muscleList(c.body.secondaryMuscles)), id);
    return { ok: true };
  });

  // ---------- static files ----------
  const clientRoot = resolve(config.clientDir);
  // 0.8.1: the browser may keep a file, but must ask the server before using it. The file's version tag (ETag) lets the
  // server answer "unchanged" without sending the file again. After an update the phone therefore gets the new code at once.
  const sameTag = (header: string | undefined, etag: string) =>
    header !== undefined && header.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
  const serveStatic = (urlPath: string, req: IncomingMessage, res: ServerResponse) => {
    let rel = normalize(decodeURIComponent(urlPath)).replace(/^([/\\])+/, "");
    let file = join(clientRoot, rel);
    if (!file.startsWith(clientRoot) || !existsSync(file) || !statSync(file).isFile()) {
      file = join(clientRoot, "index.html"); // SPA fallback (also serves /admin)
    }
    if (!existsSync(file)) {
      res.writeHead(404).end("Klienten är inte byggd (kör npm run build).");
      return;
    }
    const body = readFileSync(file);
    const etag = `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
    if (sameTag(req.headers["if-none-match"], etag)) {
      res.writeHead(304, { "Cache-Control": "no-cache", ETag: etag }).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-cache",
      ETag: etag,
    });
    res.end(body);
  };

  const readBody = (req: IncomingMessage): Promise<Record<string, unknown>> =>
    new Promise((resolveBody, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (ch: Buffer) => {
        size += ch.length;
        if (size > 100_000) {
          reject(new HttpError(413, "För stor förfrågan."));
          req.destroy();
          return;
        }
        chunks.push(ch);
      });
      req.on("end", () => {
        if (size === 0) return resolveBody({});
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error();
          resolveBody(v as Record<string, unknown>);
        } catch {
          reject(new HttpError(400, "Ogiltig JSON."));
        }
      });
      req.on("error", reject);
    });

  const sendJson = (res: ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
  };

  return createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    const url = new URL(req.url ?? "/", "http://localhost");
    // 0.15: the language of the answer. The device decides until the account is known; the admin pages are Swedish.
    let lang: Lang = url.pathname.startsWith("/api/admin/") ? "sv" : headerLang(req.headers["x-language"]);
    try {
      if (!url.pathname.startsWith("/api/")) {
        if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Metoden tillåts inte.");
        serveStatic(url.pathname, req, res);
        return;
      }
      const route = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!route) throw new HttpError(404, "Hittades inte.");
      const cookies = parseCookies(req.headers.cookie);
      const now = nowSec();
      let userId: number | null = null;
      let isAdmin = false;
      if (route.access === "admin") lang = "sv";
      if (route.access === "user") {
        const s = auth.lookupSession(db, cookies.os_session, "user", now);
        const active = s?.userId ? (db.prepare("SELECT active FROM users WHERE id = ?").get(s.userId) as { active: number } | undefined) : undefined;
        if (!s || !active?.active) throw new HttpError(401, "Inte inloggad.");
        userId = s.userId;
        lang = userLang(db, s.userId!);
      } else if (route.access === "admin") {
        if (!auth.lookupSession(db, cookies.os_admin, "admin", now)) throw new HttpError(401, "Inte inloggad som admin.");
        isAdmin = true;
      } else if (route.access === "key") {
        const given = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? "");
        const keyUser = given ? mins.userForKey(db, given[1]) : null;
        if (keyUser === null) {
          res.setHeader("WWW-Authenticate", "Bearer");
          throw new HttpError(401, "Ogiltig eller saknad nyckel.");
        }
        lang = userLang(db, keyUser);
        checkApiLimit(keyUser, now, res);
        userId = keyUser;
      }
      let body: Record<string, unknown> = {};
      if (req.method !== "GET" && req.method !== "DELETE") {
        if (!(req.headers["content-type"] ?? "").startsWith("application/json") && Number(req.headers["content-length"] ?? 0) > 0) {
          throw new HttpError(415, "Förväntade JSON.");
        }
        body = await readBody(req);
      }
      const m = route.re.exec(url.pathname)!;
      const result = await route.handler({ req, res, params: m.slice(1), query: url.searchParams, body, userId, isAdmin, lang });
      sendJson(res, 200, result);
    } catch (err) {
      if (err instanceof HttpError) sendJson(res, err.status, { error: translateMessage(err.message, lang), ...err.extra });
      else {
        console.error(err);
        sendJson(res, 500, { error: translateMessage("Serverfel.", lang) });
      }
    }
  });
}
