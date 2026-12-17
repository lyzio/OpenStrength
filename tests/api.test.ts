import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, seedExercises, type Db } from "../src/server/db.ts";
import { createApp } from "../src/server/app.ts";

let server: Server;
let base = "";
let db: Db;

// Intervals.icu is faked: nothing in the tests goes out on the network.
const watchCalls: { url: string; auth: string | null; method: string }[] = [];
let watchReply: { status: number; body: unknown } = { status: 200, body: [] };
const fakeFetch: typeof fetch = async (input, init) => {
  watchCalls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), method: init?.method ?? "GET" });
  return new Response(JSON.stringify(watchReply.body), { status: watchReply.status, headers: { "Content-Type": "application/json" } });
};

before(async () => {
  db = openDb(":memory:");
  seedExercises(db, "./data/exercises.json");
  server = createApp(db, {
    port: 0,
    dataDir: ":memory:",
    adminPassword: "correct-horse",
    secureCookies: false,
    clientDir: "./dist/client",
    sourceUrl: "https://example.org/source",
    apiLimitPerHour: 0,
  }, { fetch: fakeFetch });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const get = async (c: Client, id: number) => (await c.call("GET", `/api/workouts/${id}`)).data;

class Client {
  cookies = new Map<string, string>();
  async call(method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(";");
      const i = pair.indexOf("=");
      const v = pair.slice(i + 1);
      if (v) this.cookies.set(pair.slice(0, i), v);
      else this.cookies.delete(pair.slice(0, i));
    }
    return { status: res.status, data: (await res.json()) as any };
  }
}

test("admin area requires the admin password", async () => {
  const c = new Client();
  assert.equal((await c.call("GET", "/api/admin/users")).status, 401);
  assert.equal((await c.call("POST", "/api/admin/login", { password: "wrong" })).status, 401);
  assert.equal((await c.call("POST", "/api/admin/login", { password: "correct-horse" })).status, 200);
  assert.equal((await c.call("GET", "/api/admin/users")).status, 200);
});

test("full flow: admin adds user, user logs a workout and sees the volume", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  assert.equal((await admin.call("POST", "/api/admin/users", { username: "testuser", pin: "12345" })).status, 400);
  assert.equal((await admin.call("POST", "/api/admin/users", { username: "testuser", pin: "123456" })).status, 200);
  assert.equal((await admin.call("POST", "/api/admin/users", { username: "testuser", pin: "123456" })).status, 409);

  const u = new Client();
  assert.equal((await u.call("GET", "/api/workouts")).status, 401);
  assert.equal((await u.call("POST", "/api/login", { username: "testuser", pin: "000000" })).status, 401);
  assert.equal((await u.call("POST", "/api/login", { username: "testuser", pin: "123456" })).status, 200);

  const list = (await u.call("GET", "/api/exercises?q=bench")).data as { id: number }[];
  assert.ok(list.length > 0);

  const w = (await u.call("POST", "/api/workouts")).data;
  const w2 = (await u.call("POST", `/api/workouts/${w.id}/exercises`, { exerciseId: list[0].id })).data;
  const weId = w2.exercises[0].id;
  await u.call("POST", `/api/workout-exercises/${weId}/sets`, { reps: 10, weightKg: 60 });
  const w3 = (await u.call("POST", `/api/workout-exercises/${weId}/sets`, { reps: 8, weightKg: 62.5 })).data;
  assert.equal(w3.totalVolume, 10 * 60 + 8 * 62.5);
  assert.equal((await u.call("POST", `/api/workout-exercises/${weId}/sets`, { reps: 0, weightKg: 10 })).status, 400);

  const done = (await u.call("POST", `/api/workouts/${w.id}/finish`)).data;
  assert.ok(done.finishedAt);
  const hist = (await u.call("GET", "/api/workouts")).data;
  assert.equal(hist.length, 1);
  assert.equal(hist[0].totalVolume, 1100);
  // 0.6: finished workouts can be changed
  const changed = (await u.call("POST", `/api/workout-exercises/${weId}/sets`, { reps: 5, weightKg: 5 })).data;
  assert.equal(changed.totalVolume, 1125);
});

test("users cannot see each other's workouts", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "anna", pin: "654321" });
  const a = new Client();
  await a.call("POST", "/api/login", { username: "anna", pin: "654321" });
  const w = (await a.call("POST", "/api/workouts")).data;
  const o = new Client();
  await o.call("POST", "/api/login", { username: "testuser", pin: "123456" });
  assert.equal((await o.call("GET", `/api/workouts/${w.id}`)).status, 404);
});

test("admin can hide an exercise, rename it and add a custom one", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  const all = (await admin.call("GET", "/api/admin/exercises?q=bench")).data as { id: number }[];
  await admin.call("PATCH", `/api/admin/exercises/${all[0].id}`, { hidden: true, nameSv: "Min bänkpress" });
  await admin.call("POST", "/api/admin/exercises", { nameSv: "Egen övning", primaryMuscles: ["chest", "bogus"] });

  const u = new Client();
  await u.call("POST", "/api/login", { username: "testuser", pin: "123456" });
  const visible = (await u.call("GET", "/api/exercises?q=bench")).data as { id: number }[];
  assert.ok(!visible.some((e) => e.id === all[0].id));
  const custom = (await u.call("GET", "/api/exercises?q=Egen")).data;
  assert.equal(custom[0].custom, true);
  assert.deepEqual(custom[0].primaryMuscles, ["chest"]);
});

test("deactivated users are logged out", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "temp", pin: "111111" });
  const t = new Client();
  await t.call("POST", "/api/login", { username: "temp", pin: "111111" });
  assert.equal((await t.call("GET", "/api/me")).status, 200);
  const users = (await admin.call("GET", "/api/admin/users")).data as { id: number; username: string }[];
  await admin.call("PATCH", `/api/admin/users/${users.find((x) => x.username === "temp")!.id}`, { active: false });
  assert.equal((await t.call("GET", "/api/me")).status, 401);
});

test("statistics and exercise page need a login and answer for a logged-in user", async () => {
  const anon = new Client();
  for (const path of ["/api/stats", "/api/balance", "/api/exercises/1"]) assert.equal((await anon.call("GET", path)).status, 401);
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "statsuser", pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: "statsuser", pin: "123456" });
  assert.equal((await u.call("GET", "/api/stats?period=30")).data.length, 17);
  assert.equal((await u.call("GET", "/api/stats?period=2")).status, 400);
  assert.equal((await u.call("GET", "/api/balance")).data, null);
  assert.equal((await u.call("GET", "/api/exercises/1")).data.last, null);
  assert.equal((await u.call("GET", "/api/exercises/999999")).status, 404);
});

test("calories: profile, finishing with an effort, and filling in a missing weight", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "caluser", pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: "caluser", pin: "123456" });
  assert.deepEqual((await u.call("GET", "/api/profile")).data, {
    weightKg: null,
    updatedAt: null,
    needsConfirm: false,
    intervals: { connected: false, athleteId: null },
    targetPercent: 75, // 0.8: the default target percent of the estimated max
    rirEnabled: true, // 0.8: the reps-left question is on until the user turns it off
    watchWindowMin: 10, // 0.10: the time setting for finding watch data
    api: { hasKey: false, createdAt: null, mode: "sum" }, // 0.14: no key for the training-minutes API yet
    language: "en", // 0.15: the starting language of every account
  });

  const finish = async (body?: unknown) => {
    const w = (await u.call("POST", "/api/workouts")).data;
    // pretend the workout has been open for one hour
    db.prepare("UPDATE workouts SET started_at = started_at - 3600 WHERE id = ?").run(w.id);
    return u.call("POST", `/api/workouts/${w.id}/finish`, body);
  };
  const get = async (id: number) => (await u.call("GET", `/api/workouts/${id}`)).data;

  const before = (await finish({ effort: "hard" })).data;
  assert.equal(before.calories, null);
  const noEffort = (await finish()).data;
  assert.equal((await u.call("PUT", "/api/profile", { weightKg: 5 })).status, 400);
  assert.equal((await u.call("PUT", "/api/profile", { weightKg: 80 })).status, 200);
  assert.equal(Math.round((await get(before.id)).calories), 400); // 5.0 x 80 x 1 h, filled in
  assert.equal((await get(noEffort.id)).calories, null);

  const normal = (await finish({ effort: "normal" })).data;
  assert.equal(Math.round(normal.calories), 280);
  await u.call("PUT", "/api/profile", { weightKg: 100 });
  assert.equal(Math.round((await get(normal.id)).calories), 280); // keeps its own weight

  const confirmed = (await finish({ effort: "light", weightKg: 90 })).data;
  assert.equal(Math.round(confirmed.calories), 252);
  assert.equal((await u.call("GET", "/api/profile")).data.weightKg, 90);
});

test("calories: a workout open over 3 hours needs the trained minutes", async () => {
  const u = new Client();
  await u.call("POST", "/api/login", { username: "caluser", pin: "123456" });
  const w = (await u.call("POST", "/api/workouts")).data;
  db.prepare("UPDATE workouts SET started_at = started_at - 18000 WHERE id = ?").run(w.id);
  const url = `/api/workouts/${w.id}/finish`;
  assert.equal((await u.call("POST", url, { effort: "bogus" })).status, 400);
  assert.equal((await u.call("POST", url, { effort: "normal" })).status, 400);
  assert.equal((await u.call("POST", url, { effort: "normal", minutes: 999 })).status, 400);
  const done = (await u.call("POST", url, { effort: "normal", minutes: 60 })).data;
  assert.equal(Math.round(done.calories), 315); // 3.5 x 90 x 1 h
});

test("watch: the Intervals.icu key is saved per user and never sent back", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "keyuser", pin: "123456" });
  await admin.call("POST", "/api/admin/users", { username: "otherkey", pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: "keyuser", pin: "123456" });
  const put = (body: unknown) => u.call("PUT", "/api/profile/intervals", body);

  assert.equal((await put({ apiKey: "secretkey123", athleteId: "123456" })).status, 400); // no leading i
  assert.equal((await put({ apiKey: "secretkey123", athleteId: "i12/../x" })).status, 400);
  assert.equal((await put({ apiKey: "has space", athleteId: "i123456" })).status, 400);
  assert.equal((await put({ athleteId: "i123456" })).status, 400); // no key saved yet
  const saved = await put({ apiKey: "secretkey123", athleteId: "I123456" });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.intervals, { connected: true, athleteId: "i123456" });
  assert.ok(!JSON.stringify((await u.call("GET", "/api/profile")).data).includes("secretkey123"));

  // a blank key keeps the saved one, a new athlete ID is stored
  assert.deepEqual((await put({ apiKey: "", athleteId: "i999" })).data.intervals, { connected: true, athleteId: "i999" });
  assert.equal(db.prepare("SELECT intervals_key FROM users WHERE username = 'keyuser'").get()!.intervals_key, "secretkey123");

  // other users do not see it
  const o = new Client();
  await o.call("POST", "/api/login", { username: "otherkey", pin: "123456" });
  assert.deepEqual((await o.call("GET", "/api/profile")).data.intervals, { connected: false, athleteId: null });

  const removed = await u.call("DELETE", "/api/profile/intervals");
  assert.deepEqual(removed.data.intervals, { connected: false, athleteId: null });
  assert.equal(db.prepare("SELECT intervals_key FROM users WHERE username = 'keyuser'").get()!.intervals_key, null);
});

test("watch: fetching calories for a finished workout", async () => {
  const START = Date.parse("2026-12-05T17:00:00Z") / 1000;
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "watchuser", pin: "123456" });
  await admin.call("POST", "/api/admin/users", { username: "watchother", pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: "watchuser", pin: "123456" });
  const o = new Client();
  await o.call("POST", "/api/login", { username: "watchother", pin: "123456" });
  await u.call("PUT", "/api/profile", { weightKg: 80 }); // so that there is an estimate to fall back on

  const finished = async () => {
    const w = (await u.call("POST", "/api/workouts")).data;
    await u.call("POST", `/api/workouts/${w.id}/finish`, { effort: "normal" });
    db.prepare("UPDATE workouts SET started_at = ?, finished_at = ? WHERE id = ?").run(START, START + 3600, w.id);
    return w.id as number;
  };
  const activity = (id: string, type: string, startUtc: string, calories: number | null) => ({
    id, type, start_date: startUtc, start_date_local: startUtc.replace("Z", ""), calories,
  });
  const watch = (id: number, body?: unknown) => u.call("POST", `/api/workouts/${id}/watch`, body ?? {});

  // not connected, and workouts that are not finished or not yours
  const id1 = await finished();
  assert.equal((await watch(id1)).data.status, "not_connected");
  assert.equal(watchCalls.length, 0);
  const open = (await u.call("POST", "/api/workouts")).data;
  assert.equal((await watch(open.id)).status, 404);
  assert.equal((await o.call("POST", `/api/workouts/${id1}/watch`, {})).status, 404);
  await u.call("DELETE", `/api/workouts/${open.id}`);
  await u.call("PUT", "/api/profile/intervals", { apiKey: "secretkey123", athleteId: "i123456" });

  // nothing matching: runs, walks, calories missing, or too far away (11 minutes) are never used
  watchReply = {
    status: 200,
    body: [
      activity("a1", "Run", "2026-12-05T17:02:00Z", 500),
      activity("a2", "WeightTraining", "2026-12-05T17:11:00Z", 300),
      activity("a3", "WeightTraining", "2026-12-05T16:49:00Z", 300),
      activity("a4", "WeightTraining", "2026-12-05T17:03:00Z", null),
    ],
  };
  const none = (await watch(id1)).data;
  assert.equal(none.status, "none");
  assert.equal(none.workout.caloriesSource, "estimate");
  // read only: one GET to Intervals.icu with the key as Basic auth, a day either side of the workout
  assert.equal(watchCalls.length, 1);
  assert.equal(watchCalls[0].method, "GET");
  assert.equal(
    watchCalls[0].url,
    "https://intervals.icu/api/v1/athlete/i123456/activities?oldest=2026-12-04&newest=2026-12-06",
  );
  assert.equal(watchCalls[0].auth, `Basic ${Buffer.from("API_KEY:secretkey123").toString("base64")}`);

  // one match: used instead of the estimate, and the estimate stays underneath
  watchReply.body = [activity("b1", "WeightTraining", "2026-12-05T17:05:00Z", 312), activity("b2", "Run", "2026-12-05T17:00:00Z", 900)];
  const used = (await watch(id1)).data;
  assert.equal(used.status, "used");
  assert.equal(used.workout.calories, 312);
  assert.equal(used.workout.caloriesSource, "watch");
  assert.equal(used.workout.watchStartedAt, START + 300);
  assert.equal((await u.call("GET", `/api/workouts/${id1}`)).data.calories, 312);

  // two matches: the app does not choose, the user does; a made-up id is not accepted
  const id2 = await finished();
  watchReply.body = [activity("c2", "WeightTraining", "2026-12-05T17:08:00Z", 410), activity("c1", "WeightTraining", "2026-12-05T16:55:00Z", 150)];
  const two = (await watch(id2)).data;
  assert.equal(two.status, "choose");
  assert.deepEqual(two.candidates.map((c: { id: string }) => c.id), ["c1", "c2"]);
  assert.equal(two.workout.caloriesSource, "estimate");
  assert.equal((await watch(id2, { activityId: "nope" })).data.status, "choose");
  assert.equal((await watch(id2, { activityId: 5 })).status, 400);
  const picked = (await watch(id2, { activityId: "c2" })).data;
  assert.equal(picked.status, "used");
  assert.equal(picked.workout.calories, 410);

  // problems: wrong key, Intervals.icu down. The estimate stays and the key is never repeated.
  const id3 = await finished();
  watchReply = { status: 401, body: {} };
  const rejected = (await watch(id3)).data;
  assert.equal(rejected.status, "error");
  assert.ok(!JSON.stringify(rejected).includes("secretkey123"));
  assert.equal(rejected.workout.caloriesSource, "estimate");
  watchReply = { status: 503, body: {} };
  assert.equal((await watch(id3)).data.status, "error");
  watchReply = { status: 200, body: { not: "a list" } };
  assert.equal((await watch(id3)).data.status, "none");
});

test("watch: the latest weight comes from the Intervals.icu wellness records, read only", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "weightuser", pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: "weightuser", pin: "123456" });
  assert.equal((await u.call("GET", "/api/profile/intervals-weight")).data.status, "not_connected");
  await u.call("PUT", "/api/profile/intervals", { apiKey: "secretkey123", athleteId: "i123456" });
  watchCalls.length = 0;
  watchReply = { status: 200, body: [{ id: "2026-12-01", weight: 81 }, { id: "2026-12-03", weight: 80.5 }, { id: "2026-12-04", weight: null }] };
  const r = (await u.call("GET", "/api/profile/intervals-weight")).data;
  assert.deepEqual(r, { status: "found", weightKg: 80.5, date: "2026-12-03" });
  assert.equal(watchCalls.length, 1);
  assert.equal(watchCalls[0].method, "GET");
  assert.match(watchCalls[0].url, /^https:\/\/intervals\.icu\/api\/v1\/athlete\/i123456\/wellness\?oldest=\d{4}-\d{2}-\d{2}&newest=\d{4}-\d{2}-\d{2}$/);
  // reading it saves nothing
  assert.equal((await u.call("GET", "/api/profile")).data.weightKg, null);
  watchReply = { status: 200, body: [] };
  assert.equal((await u.call("GET", "/api/profile/intervals-weight")).data.status, "none");
  watchReply = { status: 403, body: {} };
  const bad = (await u.call("GET", "/api/profile/intervals-weight")).data;
  assert.equal(bad.status, "error");
  assert.ok(!JSON.stringify(bad).includes("secretkey123"));
});

test("0.6: change a finished workout: start time, sets, exercises, effort, minutes and delete", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "edituser", pin: "123456" });
  const other = new Client();
  await admin.call("POST", "/api/admin/users", { username: "edituser2", pin: "123456" });
  await other.call("POST", "/api/login", { username: "edituser2", pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: "edituser", pin: "123456" });
  await u.call("PUT", "/api/profile", { weightKg: 80 });
  const exs = (await u.call("GET", "/api/exercises?q=bench")).data as { id: number }[];

  const w = (await u.call("POST", "/api/workouts")).data;
  const withEx = (await u.call("POST", `/api/workouts/${w.id}/exercises`, { exerciseId: exs[0].id })).data;
  const weId = withEx.exercises[0].id;
  await u.call("POST", `/api/workout-exercises/${weId}/sets`, { reps: 10, weightKg: 60 });
  // pretend it started 2 hours ago and ran for one hour
  const now = Math.floor(Date.now() / 1000);
  db.prepare("UPDATE workouts SET started_at = ? WHERE id = ?").run(now - 7200, w.id);
  db.prepare("UPDATE workouts SET finished_at = ?, effort = 'normal', duration_sec = 3600, weight_kg = 80 WHERE id = ?").run(now - 3600, w.id);
  db.prepare("UPDATE workouts SET watch_calories = 333, watch_activity_id = 'a1', watch_started_at = ? WHERE id = ?").run(now - 7100, w.id);
  const url = `/api/workouts/${w.id}`;

  // only the owner, only finished workouts
  assert.equal((await other.call("PATCH", url, { effort: "hard" })).status, 404);
  const open = (await u.call("POST", "/api/workouts")).data;
  assert.equal((await u.call("PATCH", `/api/workouts/${open.id}`, { effort: "hard" })).status, 404);
  assert.equal((await u.call("DELETE", `/api/workouts/${open.id}`)).status, 200);

  // start time: the finish time moves with it, watch calories are kept
  const moved = (await u.call("PATCH", url, { startedAt: now - 10_800 })).data;
  assert.equal(moved.startedAt, now - 10_800);
  assert.equal(moved.finishedAt, now - 7200);
  assert.equal(moved.calories, 333);
  assert.equal(moved.caloriesSource, "watch");
  // not in the future (the finish time moves too)
  assert.equal((await u.call("PATCH", url, { startedAt: now + 60 })).status, 400);
  assert.equal((await u.call("PATCH", url, { startedAt: now - 1800 })).status, 400);
  assert.equal((await u.call("PATCH", url, { startedAt: "x" })).status, 400);
  assert.equal((await get(u, w.id)).startedAt, now - 10_800);

  // effort and minutes: the estimate is recalculated (watch calories still shown until removed)
  db.prepare("UPDATE workouts SET watch_calories = NULL, watch_activity_id = NULL, watch_started_at = NULL WHERE id = ?").run(w.id);
  assert.equal(Math.round((await get(u, w.id)).calories), 280); // 3.5 x 80 x 1 h
  assert.equal(Math.round((await u.call("PATCH", url, { effort: "hard" })).data.calories), 400);
  assert.equal(Math.round((await u.call("PATCH", url, { minutes: 30 })).data.calories), 200);
  assert.equal((await u.call("PATCH", url, { effort: "nope" })).status, 400);
  assert.equal((await u.call("PATCH", url, { minutes: 0 })).status, 400);
  assert.equal((await u.call("PATCH", url, { minutes: 61 })).status, 400); // more than the workout lasted
  assert.equal((await u.call("PATCH", url, { effort: "veryHard", minutes: 60 })).data.effort, "veryHard");

  // sets and exercises
  const sets = (await get(u, w.id)).exercises[0].sets;
  const edited = (await u.call("PATCH", `/api/sets/${sets[0].id}`, { reps: 8, weightKg: 62.5 })).data;
  assert.equal(edited.totalVolume, 500);
  assert.equal((await u.call("PATCH", `/api/sets/${sets[0].id}`, { reps: 0, weightKg: 5 })).status, 400);
  assert.equal((await other.call("PATCH", `/api/sets/${sets[0].id}`, { reps: 1, weightKg: 1 })).status, 404);
  const added = (await u.call("POST", `${url}/exercises`, { exerciseId: exs[1].id })).data;
  assert.equal(added.exercises.length, 2);
  assert.equal((await u.call("POST", `/api/workout-exercises/${added.exercises[1].id}/sets`, { reps: 5, weightKg: 20 })).data.totalVolume, 600);
  const setId = (await get(u, w.id)).exercises[1].sets[0].id;
  assert.equal((await u.call("DELETE", `/api/sets/${setId}`)).data.totalVolume, 500);
  assert.equal((await u.call("DELETE", `/api/workout-exercises/${added.exercises[1].id}`)).data.exercises.length, 1);

  // muscle statistics follow the changed workout
  const stat = async () => ((await u.call("GET", "/api/stats?period=all")).data as { muscle: string; sets: number }[]).reduce((n, m) => n + m.sets, 0);
  const before = await stat();
  assert.ok(before > 0);
  await u.call("DELETE", `/api/sets/${sets[0].id}`);
  assert.equal(await stat(), 0);

  // delete the whole workout
  assert.equal((await other.call("DELETE", url)).status, 404);
  assert.equal((await u.call("DELETE", url)).status, 200);
  assert.equal((await u.call("GET", url)).status, 404);
});

test("0.6: an effort on a workout that had none uses its length and the profile weight", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "edituser3", pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: "edituser3", pin: "123456" });
  await u.call("PUT", "/api/profile", { weightKg: 100 });
  const w = (await u.call("POST", "/api/workouts")).data;
  const now = Math.floor(Date.now() / 1000);
  db.prepare("UPDATE workouts SET started_at = ?, finished_at = ? WHERE id = ?").run(now - 7200, now - 3600, w.id);
  assert.equal((await get(u, w.id)).calories, null);
  const r = (await u.call("PATCH", `/api/workouts/${w.id}`, { effort: "normal" })).data;
  assert.equal(Math.round(r.calories), 350); // 3.5 x 100 kg x 1 h
});

test("heart rate: saved with the watch activity, shown on the finished workout, suggested on the finish page", async () => {
  const START = Date.parse("2026-12-05T17:00:00Z") / 1000;
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "hruser", pin: "123456" });
  await admin.call("POST", "/api/admin/users", { username: "hrother", pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: "hruser", pin: "123456" });
  const o = new Client();
  await o.call("POST", "/api/login", { username: "hrother", pin: "123456" });
  await u.call("PUT", "/api/profile", { weightKg: 80 });

  const act = (id: string, startUtc: string, extra: Record<string, unknown> = {}) => ({
    id, type: "WeightTraining", start_date: startUtc, calories: 250, ...extra,
  });
  const hr = { average_heartrate: 112, max_heartrate: 141, icu_hr_zone_times: [1500, 400, 100, 0, 0, 0, 0], icu_hr_zones: [120, 140, 155, 165, 175, 185, 195] };
  const open = async () => {
    const w = (await u.call("POST", "/api/workouts")).data;
    db.prepare("UPDATE workouts SET started_at = ? WHERE id = ?").run(START, w.id);
    return w.id as number;
  };
  const suggest = (id: number, c: Client = u) => c.call("GET", `/api/workouts/${id}/effort-suggestion`);

  // not connected: nothing is fetched
  const id1 = await open();
  watchCalls.length = 0;
  assert.equal((await suggest(id1)).data.status, "not_connected");
  assert.equal(watchCalls.length, 0);
  await u.call("PUT", "/api/profile/intervals", { apiKey: "secretkey123", athleteId: "i123456" });

  // only your own open workout
  assert.equal((await suggest(id1, o)).data.status, "none");
  assert.equal((await suggest(999999)).data.status, "none");

  // nothing on the watch yet: no suggestion
  watchReply = { status: 200, body: [] };
  assert.deepEqual((await suggest(id1)).data, { status: "none" });

  // one activity with zone times: 500 of 2000 seconds in zone 2 or above = 25 % = normal. Nothing is saved.
  watchReply.body = [act("h1", "2026-12-05T17:03:00Z", hr)];
  watchCalls.length = 0;
  const s = (await suggest(id1)).data;
  assert.deepEqual(s, { status: "found", suggestion: "normal", share: 0.25, hasHeart: true });
  assert.equal(watchCalls.length, 1);
  assert.equal(watchCalls[0].method, "GET");
  const stillOpen = db.prepare("SELECT watch_calories, watch_avg_hr, effort, finished_at FROM workouts WHERE id = ?").get(id1)!;
  assert.deepEqual({ ...stillOpen }, { watch_calories: null, watch_avg_hr: null, effort: null, finished_at: null });

  // no suggestion when the activity has no zone times, or no heart rate at all
  watchReply.body = [act("h2", "2026-12-05T17:03:00Z", { average_heartrate: 100 })];
  assert.deepEqual((await suggest(id1)).data, { status: "found", suggestion: null, share: null, hasHeart: true });
  watchReply.body = [act("h3", "2026-12-05T17:03:00Z")];
  assert.deepEqual((await suggest(id1)).data, { status: "found", suggestion: null, share: null, hasHeart: false });

  // two activities: the app does not choose, so no suggestion
  watchReply.body = [act("h4", "2026-12-05T16:58:00Z", hr), act("h5", "2026-12-05T17:04:00Z", hr)];
  assert.deepEqual((await suggest(id1)).data, { status: "choose" });

  // problems: rejected key, Intervals.icu down. The key is never repeated.
  watchReply = { status: 401, body: {} };
  const rejected = (await suggest(id1)).data;
  assert.equal(rejected.status, "error");
  assert.ok(!JSON.stringify(rejected).includes("secretkey123"));
  watchReply = { status: 503, body: {} };
  assert.equal((await suggest(id1)).data.status, "error");

  // finishing, then fetching: the heart rate is saved and shown with the calories
  watchReply = { status: 200, body: [act("h1", "2026-12-05T17:03:00Z", hr)] };
  // (open for more than 3 hours, so the app asks for the trained minutes)
  assert.equal((await u.call("POST", `/api/workouts/${id1}/finish`, { effort: "hard", minutes: 60 })).status, 200);
  db.prepare("UPDATE workouts SET started_at = ?, finished_at = ? WHERE id = ?").run(START, START + 3600, id1);
  const used = (await u.call("POST", `/api/workouts/${id1}/watch`, {})).data;
  assert.equal(used.status, "used");
  assert.equal(used.workout.effort, "hard"); // the suggestion never changes the effort by itself
  assert.deepEqual(used.workout.heart, {
    avgBpm: 112,
    maxBpm: 141,
    zones: [1500, 400, 100, 0, 0, 0, 0].map((seconds, i) => ({ seconds, limitBpm: [120, 140, 155, 165, 175, 185, 195][i] })),
  });
  assert.deepEqual((await get(u, id1)).heart, used.workout.heart);
  // a finished workout is no longer asked about
  assert.deepEqual((await suggest(id1)).data, { status: "none" });

  // fetching again from an activity without heart rate clears the old numbers, so they never belong to another activity
  watchReply.body = [act("h3", "2026-12-05T17:03:00Z", { calories: 260 })];
  const again = (await u.call("POST", `/api/workouts/${id1}/watch`, {})).data;
  assert.equal(again.workout.calories, 260);
  assert.equal(again.workout.heart, null);

  // a workout without watch data has no heart rate
  const plain = (await u.call("POST", "/api/workouts")).data;
  assert.equal(plain.heart, null);
});

test("the public meta answer carries the source code link", async () => {
  const meta = (await new Client().call("GET", "/api/meta")).data;
  assert.equal(meta.sourceUrl, "https://example.org/source");
  assert.ok(meta.muscles && meta.equipment);
});

// ---------- 0.8: favorites, lifting suggestion and reps left ----------
async function newUser(name: string) {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: name, pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: name, pin: "123456" });
  const id = (db.prepare("SELECT id FROM users WHERE username = ?").get(name) as { id: number }).id;
  return { u, id };
}
/** A finished workout some days ago, written straight to the database. */
function oldWorkout(userId: number, daysAgo: number, exerciseId: number, sets: [number, number][]) {
  const started = Math.floor(Date.now() / 1000) - daysAgo * 86_400;
  const w = Number(db.prepare("INSERT INTO workouts (user_id, started_at, finished_at) VALUES (?, ?, ?)").run(userId, started, started + 3600).lastInsertRowid);
  const we = Number(db.prepare("INSERT INTO workout_exercises (workout_id, exercise_id, position) VALUES (?, ?, 0)").run(w, exerciseId).lastInsertRowid);
  sets.forEach(([reps, kg], i) => db.prepare("INSERT INTO sets (workout_exercise_id, reps, weight_kg, position) VALUES (?, ?, ?, ?)").run(we, reps, kg, i));
}
const someExercises = (n: number) => (db.prepare("SELECT id FROM exercises WHERE hidden = 0 ORDER BY id LIMIT ?").all(n) as { id: number }[]).map((r) => r.id);

test("0.8 favorites: star an exercise, see it first in the quick lists, and keep it private to the user", async () => {
  const { u } = await newUser("favuser");
  const other = (await newUser("favother")).u;
  const [a, b] = someExercises(2);
  assert.equal((await u.call("GET", "/api/exercises/quick")).status, 200);
  assert.deepEqual((await u.call("GET", "/api/exercises/quick")).data, { favorites: [], mostUsed: [] });

  assert.equal((await u.call("PUT", `/api/exercises/${a}/favorite`, { favorite: true })).status, 200);
  assert.equal((await u.call("PUT", `/api/exercises/${b}/favorite`, { favorite: true })).status, 200);
  assert.equal((await u.call("PUT", `/api/exercises/${a}/favorite`, { favorite: "yes" })).status, 400);
  assert.equal((await u.call("PUT", `/api/exercises/99999999/favorite`, { favorite: true })).status, 404);

  const quick = (await u.call("GET", "/api/exercises/quick")).data;
  assert.deepEqual(quick.favorites.map((e: any) => e.id).sort(), [a, b].sort());
  assert.ok(quick.favorites.every((e: any) => e.favorite === true));
  // The full list and the exercise page say it too
  const list = (await u.call("GET", "/api/exercises?q=")).data as { id: number; favorite: boolean }[];
  assert.equal(list.find((e) => e.id === a)!.favorite, true);
  assert.equal(list.filter((e) => e.favorite).length, 2);
  assert.equal((await u.call("GET", `/api/exercises/${a}`)).data.favorite, true);
  // Another user sees none
  assert.deepEqual((await other.call("GET", "/api/exercises/quick")).data.favorites, []);
  assert.equal((await other.call("GET", `/api/exercises/${a}`)).data.favorite, false);

  await u.call("PUT", `/api/exercises/${a}/favorite`, { favorite: false });
  assert.deepEqual((await u.call("GET", "/api/exercises/quick")).data.favorites.map((e: any) => e.id), [b]);
  assert.equal((await u.call("GET", `/api/exercises/${a}`)).data.favorite, false);
  // An exercise the admin hides disappears from the favorites
  db.prepare("UPDATE exercises SET hidden = 1 WHERE id = ?").run(b);
  assert.deepEqual((await u.call("GET", "/api/exercises/quick")).data.favorites, []);
  db.prepare("UPDATE exercises SET hidden = 0 WHERE id = ?").run(b);
  assert.equal((await new Client().call("GET", "/api/exercises/quick")).status, 401);
});

test("0.8 most used: counted from finished workouts, ten at most", async () => {
  const { u, id } = await newUser("usedcounter");
  const ex = someExercises(12);
  oldWorkout(id, 3, ex[0], [[5, 50]]);
  oldWorkout(id, 6, ex[0], [[5, 50]]);
  oldWorkout(id, 4, ex[1], [[5, 50]]);
  for (let i = 2; i < 12; i++) oldWorkout(id, 20 + i, ex[i], [[5, 50]]);
  oldWorkout(id, 200, ex[1], [[5, 50]]); // too old to count
  const used = (await u.call("GET", "/api/exercises/quick")).data.mostUsed as { id: number }[];
  assert.equal(used.length, 10);
  assert.equal(used[0].id, ex[0]); // two workouts
  assert.equal(used[1].id, ex[1]); // one workout in the last 90 days, the most recent of the single ones
});

test("0.8 estimated max, last time and recommended weight while logging a set", async () => {
  const { u, id } = await newUser("maxuser");
  const [ex] = someExercises(1);
  // No history yet: nothing is shown
  const w0 = (await u.call("POST", "/api/workouts")).data;
  const added0 = (await u.call("POST", `/api/workouts/${w0.id}/exercises`, { exerciseId: ex })).data;
  assert.deepEqual(added0.exercises[0].hint, { last: null, estimatedMax: null, targetPercent: 75, targetIsCustom: false, recommendedKg: null, maxIsTested: false });
  await u.call("DELETE", `/api/workouts/${w0.id}`);

  oldWorkout(id, 5, ex, [[10, 60], [12, 100]]); // the 12 reps do not count: estimate 60 + 60 x 10 / 30.48
  oldWorkout(id, 100, ex, [[2, 200]]); // too old
  const w = (await u.call("POST", "/api/workouts")).data;
  const added = (await u.call("POST", `/api/workouts/${w.id}/exercises`, { exerciseId: ex })).data;
  const hint = added.exercises[0].hint;
  assert.ok(Math.abs(hint.estimatedMax - (60 + 600 / 30.48)) < 1e-9);
  assert.equal(hint.recommendedKg, 60);
  assert.equal(hint.targetPercent, 75);
  assert.deepEqual(hint.last.sets.map((s: any) => [s.reps, s.weightKg]), [[10, 60], [12, 100]]);
  // Sets logged in the ongoing workout are not part of the estimate until it is finished
  const logged = (await u.call("POST", `/api/workout-exercises/${added.exercises[0].id}/sets`, { reps: 3, weightKg: 150 })).data;
  assert.ok(Math.abs(logged.exercises[0].hint.estimatedMax - (60 + 600 / 30.48)) < 1e-9);
  // The exercise page gives the same numbers
  const page = (await u.call("GET", `/api/exercises/${ex}`)).data;
  assert.equal(page.estimatedMax, hint.estimatedMax);
  assert.equal(page.recommendedKg, 60);
  // A finished workout has no hint
  const done = (await u.call("POST", `/api/workouts/${w.id}/finish`, { effort: "normal" })).data;
  assert.equal(done.exercises[0].hint, null);
  // ... and now the 3 x 150 kg set counts
  assert.ok(Math.abs((await u.call("GET", `/api/exercises/${ex}`)).data.estimatedMax - (150 + 450 / 30.48)) < 1e-9);
});

test("0.8 target percent: a default on the profile, an own value per exercise, the same in both places", async () => {
  const { u, id } = await newUser("pctuser");
  const [ex, ex2] = someExercises(2);
  oldWorkout(id, 5, ex, [[10, 60]]);
  oldWorkout(id, 5, ex2, [[10, 100]]);

  assert.equal((await u.call("GET", "/api/profile")).data.targetPercent, 75);
  // Changing the default
  assert.equal((await u.call("PUT", "/api/profile/training", { targetPercent: 80 })).data.targetPercent, 80);
  assert.equal((await u.call("GET", `/api/exercises/${ex}`)).data.targetPercent, 80);
  // Own value for one exercise, from the exercise page
  const set = (await u.call("PUT", `/api/exercises/${ex}/target`, { percent: 70 })).data;
  assert.deepEqual([set.targetPercent, set.targetIsCustom], [70, true]);
  assert.equal(set.recommendedKg, 55); // 70 % of 79.69 = 55.8 -> 55
  // ... seen while logging a set
  const w = (await u.call("POST", "/api/workouts")).data;
  const withBoth = (await u.call("POST", `/api/workouts/${w.id}/exercises`, { exerciseId: ex })).data;
  const both = (await u.call("POST", `/api/workouts/${w.id}/exercises`, { exerciseId: ex2 })).data;
  assert.deepEqual([both.exercises[0].hint.targetPercent, both.exercises[0].hint.targetIsCustom], [70, true]);
  assert.deepEqual([both.exercises[1].hint.targetPercent, both.exercises[1].hint.targetIsCustom], [80, false]); // follows the default
  assert.equal(withBoth.exercises[0].hint.recommendedKg, 55);
  // Changing it again from the exercise page changes it for the workout too
  await u.call("PUT", `/api/exercises/${ex}/target`, { percent: 60 });
  assert.equal(((await u.call("GET", `/api/workouts/${w.id}`)).data).exercises[0].hint.targetPercent, 60);
  // Back to the default
  const reset = (await u.call("PUT", `/api/exercises/${ex}/target`, { percent: null })).data;
  assert.deepEqual([reset.targetPercent, reset.targetIsCustom], [80, false]);
  // Only values below 100 percent
  for (const bad of [100, 99, 96, 39, 0, 72.5, "75", -5]) {
    assert.equal((await u.call("PUT", `/api/exercises/${ex}/target`, { percent: bad })).status, 400, String(bad));
  }
  assert.equal((await u.call("PUT", `/api/exercises/99999999/target`, { percent: 70 })).status, 404);
  assert.equal((await u.call("PUT", "/api/profile/training", { targetPercent: 100 })).status, 400);
  assert.equal((await u.call("GET", "/api/profile")).data.targetPercent, 80); // the failed save changed nothing
});

test("0.8 reps left: asked after a set, saved, skipped, cleared, and never mixed up between users", async () => {
  const { u } = await newUser("rirkeep");
  const other = (await newUser("rirother")).u;
  const [ex] = someExercises(1);
  const w = (await u.call("POST", "/api/workouts")).data;
  const we = (await u.call("POST", `/api/workouts/${w.id}/exercises`, { exerciseId: ex })).data.exercises[0].id;
  const add = async (body: object) => (await u.call("POST", `/api/workout-exercises/${we}/sets`, { reps: 8, weightKg: 60, ...body })).data;

  // A skipped question leaves reps left empty
  let cur = await add({});
  const first = cur.exercises[0].sets[0];
  assert.equal(first.repsLeft, null);
  // Answered after the set
  cur = (await u.call("PUT", `/api/sets/${first.id}/reps-left`, { repsLeft: 2 })).data;
  assert.equal(cur.exercises[0].sets[0].repsLeft, 2);
  // Zero is an answer, not "skipped"
  cur = await add({ repsLeft: 0 });
  assert.equal(cur.exercises[0].sets[1].repsLeft, 0);
  // Changing reps and kg keeps the answer
  const second = cur.exercises[0].sets[1];
  cur = (await u.call("PATCH", `/api/sets/${second.id}`, { reps: 7, weightKg: 62.5 })).data;
  assert.deepEqual([cur.exercises[0].sets[1].reps, cur.exercises[0].sets[1].repsLeft], [7, 0]);
  // Clearing
  cur = (await u.call("PUT", `/api/sets/${first.id}/reps-left`, { repsLeft: null })).data;
  assert.equal(cur.exercises[0].sets[0].repsLeft, null);
  // Limits and ownership
  for (const bad of [-1, 11, 2.5, "3"]) assert.equal((await u.call("PUT", `/api/sets/${first.id}/reps-left`, { repsLeft: bad })).status, 400, String(bad));
  assert.equal((await add({ repsLeft: 12 }) as any).error !== undefined, true);
  assert.equal((await other.call("PUT", `/api/sets/${first.id}/reps-left`, { repsLeft: 1 })).status, 404);
  assert.equal((await u.call("PUT", `/api/sets/99999999/reps-left`, { repsLeft: 1 })).status, 404);
  // The answers come back on the finished workout and on "last time"
  await u.call("PUT", `/api/sets/${first.id}/reps-left`, { repsLeft: 3 });
  await u.call("POST", `/api/workouts/${w.id}/finish`, { effort: "normal" });
  const last = (await u.call("GET", `/api/exercises/${ex}`)).data.last;
  assert.deepEqual(last.sets.map((s: any) => s.repsLeft), [3, 0]);
});

test("0.8 profile: the reps-left question can be turned off, and bad values change nothing", async () => {
  const { u } = await newUser("rirswitch");
  assert.equal((await u.call("GET", "/api/profile")).data.rirEnabled, true);
  assert.equal((await u.call("PUT", "/api/profile/training", { rirEnabled: false })).data.rirEnabled, false);
  assert.equal((await u.call("GET", "/api/profile")).data.rirEnabled, false);
  assert.equal((await u.call("GET", "/api/profile")).data.targetPercent, 75); // the other setting is untouched
  // A bad percent next to a good switch: nothing is saved
  assert.equal((await u.call("PUT", "/api/profile/training", { targetPercent: 500, rirEnabled: true })).status, 400);
  assert.equal((await u.call("GET", "/api/profile")).data.rirEnabled, false);
  assert.equal((await u.call("PUT", "/api/profile/training", { rirEnabled: "yes" })).status, 400);
  assert.equal((await u.call("PUT", "/api/profile/training", { targetPercent: 65, rirEnabled: true })).status, 200);
  const p = (await u.call("GET", "/api/profile")).data;
  assert.deepEqual([p.targetPercent, p.rirEnabled], [65, true]);
});

// ---------- 0.10: warm-up ----------
const watchAct = (id: string, type: string, at: number, calories: number, extra: Record<string, unknown> = {}) => ({
  id,
  type,
  start_date: new Date(at * 1000).toISOString(),
  calories,
  ...extra,
});

test("0.10 warm-up: asked, saved, strength starts on the button, both parts get their own calories and watch data", async () => {
  const { u, id: userId } = await newUser("warm");
  await u.call("PUT", "/api/profile", { weightKg: 90 });
  const w = (await u.call("POST", "/api/workouts")).data;
  assert.equal(w.warmupState, "ask");
  const url = `/api/workouts/${w.id}`;
  for (const bad of [{ type: "swim", minutes: 10, startedAt: w.startedAt }, { type: "cycling", minutes: 0, startedAt: w.startedAt }, { type: "cycling", minutes: 10, startedAt: w.startedAt + 3600 }]) {
    assert.equal((await u.call("PUT", `${url}/warmup`, bad)).status, 400);
  }
  const saved = (await u.call("PUT", `${url}/warmup`, { type: "cycling", minutes: 10, startedAt: w.startedAt })).data;
  assert.equal(saved.warmupState, "yes");
  assert.equal(saved.strengthStartedAt, null);

  // one hour ago the workout and warm-up started; lifting started 45 minutes ago
  db.prepare("UPDATE workouts SET started_at = started_at - 3600, warmup_started_at = warmup_started_at - 3600 WHERE id = ?").run(w.id);
  const started = (await u.call("POST", `${url}/strength-start`)).data;
  assert.ok(started.strengthStartedAt);
  db.prepare("UPDATE workouts SET strength_started_at = strength_started_at - 2700 WHERE id = ?").run(w.id);

  const done = (await u.call("POST", `${url}/finish`, { effort: "hard", warmupEffort: "normal" })).data;
  assert.equal(Math.round(done.calories), 338); // strength only: 5.0 x 90 x 0.75 h
  assert.equal(Math.round(done.warmup.calories), 75); // cycling normal: 5.0 x 90 x 1/6 h
  assert.equal(done.warmup.caloriesSource, "estimate");

  await u.call("PUT", "/api/profile/intervals", { apiKey: "secretkey123", athleteId: "i123456" });
  const strengthAt = done.strengthStartedAt;
  const warmAt = done.warmup.startedAt;
  watchReply = {
    status: 200,
    body: [
      watchAct("walk", "Walk", warmAt + 60, 60, { elapsed_time: 700, average_heartrate: 110 }),
      watchAct("lift", "WeightTraining", strengthAt + 30, 250),
    ],
  };
  const strength = (await u.call("POST", `${url}/watch`, {})).data;
  assert.equal(strength.status, "used");
  assert.equal(strength.workout.calories, 250);
  // The type differs from "cycling": the user chooses, and the strength activity is not offered.
  const ask = (await u.call("POST", `${url}/watch`, { part: "warmup" })).data;
  assert.equal(ask.status, "choose");
  assert.deepEqual(ask.candidates.map((c: { id: string }) => c.id), ["walk"]);
  const picked = (await u.call("POST", `${url}/watch`, { part: "warmup", activityId: "walk" })).data;
  assert.equal(picked.status, "used");
  assert.equal(picked.workout.warmup.calories, 60);
  assert.equal(picked.workout.warmup.lengthSec, 700); // the watch's length replaces the entered one
  assert.equal(picked.workout.warmup.enteredSec, 600);
  assert.equal(picked.workout.warmup.heart.avgBpm, 110);
  assert.equal(picked.workout.calories, 250);

  // change and remove on the finished workout
  const moved = (await u.call("PATCH", url, { startedAt: done.startedAt - 600 })).data;
  assert.equal(moved.warmup.startedAt, warmAt - 600);
  assert.equal(moved.strengthStartedAt, strengthAt - 600);
  const later = (await u.call("PATCH", url, { strengthStartedAt: moved.strengthStartedAt + 300, warmupEffort: "hard" })).data;
  assert.equal(later.warmup.effort, "hard");
  assert.equal(later.durationSec, moved.durationSec - 300);
  const removed = (await u.call("DELETE", `${url}/warmup`)).data;
  assert.equal(removed.warmup, null);
  assert.equal(removed.warmupState, null);
  const added = (await u.call("PUT", `${url}/warmup`, { type: "rowing", minutes: 6, startedAt: removed.startedAt })).data;
  assert.equal(added.warmup.effort, "normal");
  assert.equal(Math.round(added.warmup.calories), 45); // 5.0 x 90 x 0.1 h
  assert.ok(userId);
});

test("0.10 warm-up: skipping leaves the workout as before, others cannot touch it, and the time setting is checked", async () => {
  const { u } = await newUser("warmskip");
  const w = (await u.call("POST", "/api/workouts")).data;
  const other = (await newUser("warmother")).u;
  assert.equal((await other.call("PUT", `/api/workouts/${w.id}/warmup`, { type: "cycling", minutes: 5, startedAt: w.startedAt })).status, 404);
  assert.equal((await other.call("POST", `/api/workouts/${w.id}/strength-start`)).status, 404);
  assert.equal((await other.call("DELETE", `/api/workouts/${w.id}/warmup`)).status, 404);
  const skipped = (await u.call("DELETE", `/api/workouts/${w.id}/warmup`)).data;
  assert.equal(skipped.warmupState, null);
  assert.equal(skipped.strengthStartedAt, skipped.startedAt);
  assert.equal((await u.call("GET", "/api/profile")).data.watchWindowMin, 10);
  for (const minutes of [0, 61, 2.5, "10"]) assert.equal((await u.call("PUT", "/api/profile/watch-window", { minutes })).status, 400);
  assert.equal((await u.call("PUT", "/api/profile/watch-window", { minutes: 25 })).data.watchWindowMin, 25);
});

test("0.12 warm-up stopwatch: Starta styrkan stops the clock and fills in the minutes", async () => {
  const { u } = await newUser("clockuser");
  const w = (await u.call("POST", "/api/workouts")).data;
  assert.equal((await u.call("POST", `/api/workouts/${w.id}/warmup/start`, {})).status, 400);
  const running = (await u.call("POST", `/api/workouts/${w.id}/warmup/start`, { type: "running" })).data;
  assert.equal(running.warmupState, "running");
  assert.equal(running.strengthStartedAt, null);
  assert.equal((await u.call("POST", `/api/workouts/${w.id}/finish`, { effort: "normal" })).status, 400);
  db.prepare("UPDATE workouts SET warmup_started_at = warmup_started_at - 600 WHERE id = ?").run(w.id);
  const started = (await u.call("POST", `/api/workouts/${w.id}/strength-start`)).data;
  assert.equal(started.warmupState, "yes");
  assert.equal(started.warmup.lengthSec, 600);
  assert.ok(started.strengthStartedAt);
  assert.equal((await u.call("POST", `/api/workouts/${w.id}/warmup/start`, { type: "running" })).status, 400);
});

test("0.12 max test: needs history, runs as a ladder, and the tested max counts when it is highest", async () => {
  const { u, id } = await newUser("testmax");
  const [ex] = someExercises(1);
  assert.equal((await u.call("POST", "/api/maxtest", { exerciseId: ex, kind: "one" })).status, 400);
  oldWorkout(id, 5, ex, [[1, 100]]); // estimate 103.28
  const w = (await u.call("POST", "/api/maxtest", { exerciseId: ex, kind: "one" })).data;
  const weId = w.exercises[0].id;
  assert.equal(w.exercises[0].maxtest.next.weightKg, 52.5);
  const lift = async (body: object) => (await u.call("POST", `/api/workout-exercises/${weId}/maxtest`, body)).data.exercises[0];
  await lift({ result: "ok", weightKg: 52.5 });
  const after = await lift({ result: "ok", weightKg: 110 });
  assert.equal(after.maxtest.next.weightKg, 112.5);
  const ended = await lift({ result: "miss" });
  assert.equal(ended.maxtest.done, true);
  assert.equal((await u.call("POST", `/api/workout-exercises/${weId}/maxtest`, { result: "ok", weightKg: 120 })).status, 400);
  await u.call("POST", `/api/workouts/${w.id}/finish`, { effort: "normal" });
  // The second step was 3 reps, so it is not a tested max, and test sets are not part of the estimate.
  const page = (await u.call("GET", `/api/exercises/${ex}`)).data;
  assert.equal(page.maxIsTested, false);
  assert.ok(Math.abs(page.estimatedMax - (100 + 100 / 30.48)) < 1e-9);
});

test("0.12 max test with several reps: the set gives the tested max", async () => {
  const { u, id } = await newUser("testreps");
  const [ex] = someExercises(1);
  oldWorkout(id, 5, ex, [[5, 80]]);
  const w = (await u.call("POST", "/api/maxtest", { exerciseId: ex, kind: "reps", reps: 5 })).data;
  const done = (await u.call("POST", `/api/workout-exercises/${w.exercises[0].id}/maxtest`, { result: "ok", weightKg: 100, reps: 6 })).data;
  assert.equal(done.exercises[0].maxtest.done, true);
  await u.call("POST", `/api/workouts/${w.id}/finish`, { effort: "normal" });
  const page = (await u.call("GET", `/api/exercises/${ex}`)).data;
  assert.equal(page.maxIsTested, true);
  assert.ok(Math.abs(page.estimatedMax - (100 + 600 / 30.48)) < 1e-9);
});

test("the history counts different exercises, also when one is added twice", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "twice", pin: "123456" });
  const u = new Client();
  await u.call("POST", "/api/login", { username: "twice", pin: "123456" });
  const [a, b] = (await u.call("GET", "/api/exercises")).data;
  const w = (await u.call("POST", "/api/workouts")).data;
  for (const exerciseId of [a.id, b.id, a.id]) await u.call("POST", `/api/workouts/${w.id}/exercises`, { exerciseId });
  assert.equal((await get(u, w.id)).exercises.length, 3);
  await u.call("POST", `/api/workouts/${w.id}/finish`, {});
  assert.equal((await u.call("GET", "/api/workouts")).data[0].exerciseCount, 2);
});
