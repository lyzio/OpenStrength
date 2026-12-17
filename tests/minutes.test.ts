import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, type Db } from "../src/server/db.ts";
import { createApp } from "../src/server/app.ts";
import { hashPin } from "../src/server/auth.ts";
import {
  dayOf, dayText, makeKey, minutesPerDay, minutesPerWorkout, parseDay, parseRange, userForKey, MAX_RANGE_DAYS,
} from "../src/server/minutes.ts";

// ---------- helpers ----------
const iso = (s: string) => Math.floor(Date.parse(s) / 1000);

function addUser(db: Db, name: string): number {
  const r = db.prepare("INSERT INTO users (username, pin_hash, created_at) VALUES (?, ?, 0)").run(name, hashPin("123456"));
  return Number(r.lastInsertRowid);
}

interface W {
  start: number;
  finish?: number | null;
  duration?: number | null;
  strengthStart?: number | null;
  warmup?: { lengthSec: number; watchLengthSec?: number } | "ask";
}
function addWorkout(db: Db, userId: number, w: W): void {
  const warm = w.warmup && w.warmup !== "ask" ? w.warmup : null;
  db.prepare(
    `INSERT INTO workouts (user_id, started_at, finished_at, duration_sec, strength_started_at, warmup_state, warmup_length_sec,
       warmup_watch_calories, warmup_watch_length_sec) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId,
    w.start,
    w.finish === undefined ? w.start + 3600 : w.finish,
    w.duration ?? null,
    w.strengthStart ?? null,
    w.warmup === "ask" ? "ask" : warm ? "yes" : null,
    warm ? warm.lengthSec : null,
    warm?.watchLengthSec !== undefined ? 100 : null,
    warm?.watchLengthSec ?? null,
  );
}

const day = (s: string) => parseDay(s)!;

// ---------- days and ranges ----------
test("a day is counted in Swedish time, in winter and in summer", () => {
  assert.equal(dayText(dayOf(iso("2026-12-16T23:30:00Z"))), "2026-12-17"); // 00:30 in Sweden (UTC+1)
  assert.equal(dayText(dayOf(iso("2026-12-17T22:59:00Z"))), "2026-12-17"); // 23:59
  assert.equal(dayText(dayOf(iso("2026-12-17T23:00:00Z"))), "2026-12-18"); // 00:00
  assert.equal(dayText(dayOf(iso("2026-06-30T21:59:00Z"))), "2026-06-30"); // 23:59 in summer (UTC+2)
  assert.equal(dayText(dayOf(iso("2026-06-30T22:00:00Z"))), "2026-07-01");
});

test("parseDay accepts only real dates written ÅÅÅÅ-MM-DD", () => {
  assert.equal(dayText(parseDay("2026-12-17")!), "2026-12-17");
  for (const bad of ["2026-02-30", "2026-13-01", "2026-1-5", "17-12-2026", "2026-12-17T10:00", "", "abc"]) {
    assert.equal(parseDay(bad), null, bad);
  }
});

test("range: 30 days ending today without choices, at most 31 days, start not after end", () => {
  const today = day("2026-12-17");
  const r = parseRange(null, null, today);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(dayText(r.toDay), "2026-12-17");
    assert.equal(r.toDay - r.fromDay + 1, 30);
  }
  const onlyFrom = parseRange("2026-12-01", null, today);
  assert.ok(onlyFrom.ok && onlyFrom.toDay === today);
  const onlyTo = parseRange(null, "2026-10-31", today);
  assert.ok(onlyTo.ok && dayText(onlyTo.fromDay) === "2026-10-02");
  assert.ok(parseRange("2026-11-17", "2026-12-17", today).ok); // 31 days
  const tooLong = parseRange("2026-11-16", "2026-12-17", today); // 32 days
  assert.ok(!tooLong.ok && tooLong.error.includes(String(MAX_RANGE_DAYS)));
  assert.ok(!parseRange("2026-12-17", "2026-12-16", today).ok);
  assert.ok(!parseRange("nonsense", null, today).ok);
  assert.ok(!parseRange(null, "2026-02-30", today).ok);
});

// ---------- the minutes ----------
test("per day: strength and warm-up minutes, days without training left out", () => {
  const db = openDb(":memory:");
  const u = addUser(db, "anna");
  // 16 December: 50 min strength (saved trained time) and a 10 min warm-up.
  addWorkout(db, u, { start: iso("2026-12-16T17:00:00Z"), finish: iso("2026-12-16T18:15:00Z"), duration: 50 * 60, warmup: { lengthSec: 10 * 60 } });
  // 18 December: no warm-up, 40 min.
  addWorkout(db, u, { start: iso("2026-12-18T17:00:00Z"), duration: 40 * 60 });
  const rows = minutesPerDay(db, u, day("2026-12-14"), day("2026-12-20"));
  assert.deepEqual(rows, [
    { date: "2026-12-16", strengthMin: 50, warmupMin: 10, totalMin: 60 },
    { date: "2026-12-18", strengthMin: 40, warmupMin: 0, totalMin: 40 },
  ]);
});

test("strength minutes without a saved time run from the start of the strength part to the finish", () => {
  const db = openDb(":memory:");
  const u = addUser(db, "bo");
  const start = iso("2026-12-10T10:00:00Z");
  // Warm-up 15 min, then strength from 10:15 to 11:00 = 45 min. No duration saved (finished without an effort).
  addWorkout(db, u, { start, finish: start + 3600, strengthStart: start + 900, warmup: { lengthSec: 900 } });
  // An old workout: no warm-up, no strength start, no duration: the whole workout, 30 min.
  addWorkout(db, u, { start: iso("2026-12-11T10:00:00Z"), finish: iso("2026-12-11T10:30:00Z") });
  const rows = minutesPerDay(db, u, day("2026-12-10"), day("2026-12-11"));
  assert.deepEqual(rows, [
    { date: "2026-12-10", strengthMin: 45, warmupMin: 15, totalMin: 60 },
    { date: "2026-12-11", strengthMin: 30, warmupMin: 0, totalMin: 30 },
  ]);
});

test("the watch's warm-up length replaces the entered one; an unanswered warm-up counts as none", () => {
  const db = openDb(":memory:");
  const u = addUser(db, "cia");
  addWorkout(db, u, { start: iso("2026-12-10T10:00:00Z"), duration: 1800, warmup: { lengthSec: 600, watchLengthSec: 780 } });
  addWorkout(db, u, { start: iso("2026-12-11T10:00:00Z"), duration: 1800, warmup: "ask" });
  const rows = minutesPerDay(db, u, day("2026-12-10"), day("2026-12-11"));
  assert.equal(rows[0].warmupMin, 13);
  assert.equal(rows[1].warmupMin, 0);
});

test("several workouts one day: added together before rounding, or each on its own", () => {
  const db = openDb(":memory:");
  const u = addUser(db, "dan");
  addWorkout(db, u, { start: iso("2026-12-12T08:00:00Z"), duration: 40 }); // 40 s
  addWorkout(db, u, { start: iso("2026-12-12T16:00:00Z"), duration: 40 }); // 40 s: 80 s = 1 min together
  assert.deepEqual(minutesPerDay(db, u, day("2026-12-12"), day("2026-12-12")), [{ date: "2026-12-12", strengthMin: 1, warmupMin: 0, totalMin: 1 }]);
  const own = minutesPerWorkout(db, u, day("2026-12-12"), day("2026-12-12"));
  assert.equal(own.length, 2);
  assert.deepEqual(own.map((w) => w.strengthMin), [1, 1]); // 40 s rounds to 1 min on its own
  assert.equal(own[0].startedAt, iso("2026-12-12T08:00:00Z"));
  assert.ok(own[0].startedAt < own[1].startedAt);
});

test("a workout over midnight counts on the day it started; the day is the Swedish day", () => {
  const db = openDb(":memory:");
  const u = addUser(db, "eva");
  // Starts 23:30 in Sweden on 12 December (22:30 UTC) and ends 00:30.
  addWorkout(db, u, { start: iso("2026-12-12T22:30:00Z"), finish: iso("2026-12-12T23:30:00Z"), duration: 3600 });
  // Starts 00:30 in Sweden on 14 December (23:30 UTC on the 13th).
  addWorkout(db, u, { start: iso("2026-12-13T23:30:00Z"), duration: 1800 });
  const rows = minutesPerDay(db, u, day("2026-12-12"), day("2026-12-14"));
  assert.deepEqual(rows.map((r) => [r.date, r.totalMin]), [["2026-12-12", 60], ["2026-12-14", 30]]);
});

test("only finished workouts of the user, and a workout with under half a minute is left out", () => {
  const db = openDb(":memory:");
  const u = addUser(db, "fia");
  const other = addUser(db, "gus");
  addWorkout(db, u, { start: iso("2026-12-12T10:00:00Z"), finish: null }); // still going on
  addWorkout(db, other, { start: iso("2026-12-12T10:00:00Z"), duration: 3000 });
  addWorkout(db, u, { start: iso("2026-12-13T10:00:00Z"), duration: 20 }); // 20 s
  assert.deepEqual(minutesPerDay(db, u, day("2026-12-12"), day("2026-12-13")), []);
  assert.deepEqual(minutesPerWorkout(db, u, day("2026-12-12"), day("2026-12-13")), []);
});

test("keys: only the hash is kept, a new key replaces the old, an inactive user's key does not work", () => {
  const db = openDb(":memory:");
  const u = addUser(db, "hugo");
  const key = makeKey(db, u, 100);
  assert.match(key, /^os_[0-9a-f]{48}$/);
  const row = db.prepare("SELECT api_key_hash FROM users WHERE id = ?").get(u) as { api_key_hash: string };
  assert.ok(!row.api_key_hash.includes(key));
  assert.equal(userForKey(db, key), u);
  const second = makeKey(db, u, 200);
  assert.notEqual(second, key);
  assert.equal(userForKey(db, key), null);
  assert.equal(userForKey(db, second), u);
  assert.equal(userForKey(db, "os_" + "0".repeat(48)), null);
  assert.equal(userForKey(db, "nonsense"), null);
  db.prepare("UPDATE users SET active = 0 WHERE id = ?").run(u);
  assert.equal(userForKey(db, second), null);
});

// ---------- the endpoint ----------
let server: Server;
let base = "";
let db: Db;
let limited: Server;
let limitedBase = "";
let limitedDb: Db;

const config = (apiLimitPerHour: number) => ({
  port: 0, dataDir: ":memory:", adminPassword: "correct-horse", secureCookies: false, clientDir: "./dist/client",
  sourceUrl: "https://example.org/source", apiLimitPerHour,
});
const listen = async (s: Server) => {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
};

before(async () => {
  db = openDb(":memory:");
  server = createApp(db, config(0));
  base = await listen(server);
  limitedDb = openDb(":memory:");
  limited = createApp(limitedDb, config(2));
  limitedBase = await listen(limited);
});
after(() => {
  server.close();
  limited.close();
});

/** Logs a user in with the PIN and returns the cookie header for the profile calls. */
async function login(url: string, name: string): Promise<string> {
  const res = await fetch(url + "/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: name, pin: "123456" }),
  });
  assert.equal(res.status, 200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}
const profile = async (url: string, cookie: string, method: string, path: string, body?: unknown) => {
  const res = await fetch(url + path, {
    method,
    headers: { cookie, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: (await res.json()) as any };
};
const minutesCall = (url: string, key: string | null, query = "") =>
  fetch(`${url}/api/v1/minutes${query}`, { headers: key === null ? {} : { Authorization: `Bearer ${key}` } });

test("the endpoint needs the key in the Authorization header", async () => {
  const u = addUser(db, "ida");
  const cookie = await login(base, "ida");
  const made = await profile(base, cookie, "POST", "/api/profile/api-key");
  assert.equal(made.status, 200);
  const key = made.data.key as string;
  assert.match(key, /^os_[0-9a-f]{48}$/);

  const none = await minutesCall(base, null);
  assert.equal(none.status, 401);
  assert.equal(none.headers.get("www-authenticate"), "Bearer");
  assert.equal((await minutesCall(base, "os_" + "1".repeat(48))).status, 401);
  // A login cookie alone does not open it, and a key in the address is not read.
  const withCookie = await fetch(base + "/api/v1/minutes", { headers: { cookie } });
  assert.equal(withCookie.status, 401);
  assert.equal((await fetch(`${base}/api/v1/minutes?key=${key}`)).status, 401);
  assert.equal((await minutesCall(base, key)).status, 200);
  assert.equal(u > 0, true);
});

test("the profile never shows the key, only that one exists; replacing and removing it works", async () => {
  addUser(db, "jon");
  const cookie = await login(base, "jon");
  const before = await profile(base, cookie, "GET", "/api/profile");
  assert.equal(before.data.api.hasKey, false);
  assert.equal(before.data.api.mode, "sum");
  const first = (await profile(base, cookie, "POST", "/api/profile/api-key")).data;
  assert.equal(first.api.hasKey, true);
  const again = await profile(base, cookie, "GET", "/api/profile");
  assert.equal(again.data.api.hasKey, true);
  assert.ok(!JSON.stringify(again.data).includes(first.key));
  assert.ok(!JSON.stringify(again.data).includes("api_key_hash"));

  const second = (await profile(base, cookie, "POST", "/api/profile/api-key")).data.key as string;
  assert.equal((await minutesCall(base, first.key)).status, 401);
  assert.equal((await minutesCall(base, second)).status, 200);
  const removed = await profile(base, cookie, "DELETE", "/api/profile/api-key");
  assert.equal(removed.data.api.hasKey, false);
  assert.equal((await minutesCall(base, second)).status, 401);
});

test("the answer: days by default, workouts on their own after switching on the profile page", async () => {
  const id = addUser(db, "kim");
  const cookie = await login(base, "kim");
  const key = (await profile(base, cookie, "POST", "/api/profile/api-key")).data.key as string;
  const now = Math.floor(Date.now() / 1000);
  addWorkout(db, id, { start: now - 7200, finish: now - 3600, duration: 30 * 60, warmup: { lengthSec: 5 * 60 } });
  addWorkout(db, id, { start: now - 40 * 86_400, duration: 30 * 60 }); // too old for the default 30 days
  const today = dayText(dayOf(now - 7200));

  const sum = (await (await minutesCall(base, key)).json()) as any;
  assert.equal(sum.mode, "sum");
  assert.equal(sum.to, dayText(dayOf(now)));
  assert.equal(dayOf(now) - parseDay(sum.from)! + 1, 30);
  assert.deepEqual(sum.days, [{ date: today, strengthMin: 30, warmupMin: 5, totalMin: 35 }]);
  assert.equal(sum.workouts, undefined);

  assert.equal((await profile(base, cookie, "PUT", "/api/profile/api-mode", { mode: "nonsense" })).status, 400);
  assert.equal((await profile(base, cookie, "PUT", "/api/profile/api-mode", { mode: "each" })).data.api.mode, "each");
  const each = (await (await minutesCall(base, key)).json()) as any;
  assert.equal(each.mode, "each");
  assert.equal(each.days, undefined);
  assert.equal(each.workouts.length, 1);
  assert.equal(each.workouts[0].startedAt, now - 7200);
  assert.equal(each.workouts[0].totalMin, 35);
});

test("a chosen range: checked dates and at most 31 days", async () => {
  const id = addUser(db, "lisa");
  const cookie = await login(base, "lisa");
  const key = (await profile(base, cookie, "POST", "/api/profile/api-key")).data.key as string;
  addWorkout(db, id, { start: iso("2026-11-20T10:00:00Z"), duration: 3000 });
  const ok = (await (await minutesCall(base, key, "?from=2026-11-01&to=2026-11-30")).json()) as any;
  assert.equal(ok.from, "2026-11-01");
  assert.equal(ok.to, "2026-11-30");
  assert.deepEqual(ok.days.map((d: any) => d.date), ["2026-11-20"]);
  for (const bad of ["?from=2026-11-01&to=2026-12-15", "?from=2026-12-15&to=2026-12-01", "?from=2026-02-30", "?to=hej"]) {
    const res = await minutesCall(base, key, bad);
    assert.equal(res.status, 400, bad);
    assert.ok(typeof ((await res.json()) as any).error === "string");
  }
});

test("users only see their own minutes", async () => {
  const a = addUser(db, "mats");
  const b = addUser(db, "nora");
  const ca = await login(base, "mats");
  const cb = await login(base, "nora");
  const ka = (await profile(base, ca, "POST", "/api/profile/api-key")).data.key as string;
  const kb = (await profile(base, cb, "POST", "/api/profile/api-key")).data.key as string;
  addWorkout(db, a, { start: iso("2026-11-20T10:00:00Z"), duration: 1200 });
  addWorkout(db, b, { start: iso("2026-11-20T10:00:00Z"), duration: 2400 });
  const q = "?from=2026-11-20&to=2026-11-20";
  assert.equal(((await (await minutesCall(base, ka, q)).json()) as any).days[0].totalMin, 20);
  assert.equal(((await (await minutesCall(base, kb, q)).json()) as any).days[0].totalMin, 40);
});

test("the call limit: the next call after the limit gets 429 with the seconds to wait; other keys are not affected", async () => {
  addUser(limitedDb, "olle");
  addUser(limitedDb, "pia");
  const ko = (await profile(limitedBase, await login(limitedBase, "olle"), "POST", "/api/profile/api-key")).data.key as string;
  const kp = (await profile(limitedBase, await login(limitedBase, "pia"), "POST", "/api/profile/api-key")).data.key as string;
  assert.equal((await minutesCall(limitedBase, ko)).status, 200);
  assert.equal((await minutesCall(limitedBase, ko)).status, 200);
  const over = await minutesCall(limitedBase, ko);
  assert.equal(over.status, 429);
  const wait = Number(over.headers.get("retry-after"));
  assert.ok(wait > 0 && wait <= 3600);
  const body = (await over.json()) as any;
  assert.equal(body.retryAfter, wait);
  // 0.15: the answer follows the language of the key owner; a new account starts in English.
  assert.match(body.error, /Too many calls/);
  assert.equal((await minutesCall(limitedBase, kp)).status, 200);
  // A wrong key does not use up anyone's calls.
  assert.equal((await minutesCall(limitedBase, "os_" + "2".repeat(48))).status, 401);
});

test("with the limit switched off (0) there is no limit", async () => {
  addUser(db, "qui");
  const key = (await profile(base, await login(base, "qui"), "POST", "/api/profile/api-key")).data.key as string;
  for (let i = 0; i < 6; i += 1) assert.equal((await minutesCall(base, key)).status, 200);
});
