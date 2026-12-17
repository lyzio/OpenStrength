import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, type Db } from "../src/server/db.ts";
import { createApp } from "../src/server/app.ts";
import { hashPin } from "../src/server/auth.ts";
import { effectiveGoal, goalForReps, GOAL_ROWS } from "../src/shared/goals.ts";

let server: Server;
let base = "";
let db: Db;
let bench = 0;
let squat = 0;

before(async () => {
  db = openDb(":memory:");
  const ex = (name: string) => Number(db.prepare("INSERT INTO exercises (name_sv) VALUES (?)").run(name).lastInsertRowid);
  bench = ex("Bänkpress");
  squat = ex("Knäböj");
  for (const name of ["anna", "bo"]) db.prepare("INSERT INTO users (username, pin_hash, created_at) VALUES (?, ?, 0)").run(name, hashPin("123456"));
  server = createApp(db, {
    port: 0, dataDir: ":memory:", adminPassword: "correct-horse", secureCookies: false, clientDir: "./dist/client", sourceUrl: "https://example.org/source", apiLimitPerHour: 0,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

async function login(username: string) {
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), cookie },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie()[0];
    if (set) cookie = set.split(";")[0];
    return { status: res.status, data: (await res.json()) as any };
  };
  await call("POST", "/api/login", { username, pin: "123456" });
  return call;
}

const plan = (over: Record<string, unknown> = {}) => ({
  name: "Överkropp", date: "2026-12-14", keep: false, warmup: { type: "cycling", minutes: 10 },
  exercises: [
    { exerciseId: bench, goal: "muscle", sets: [{ reps: 9, percent: 75, weightKg: null }, { reps: 9, percent: null, weightKg: 50 }] },
    { exerciseId: squat, goal: null, sets: [{ reps: 5, percent: 80, weightKg: null }] },
  ],
  ...over,
});

test("the goal follows the reps: overlaps go to heavy and muscle, and explosive only when chosen", () => {
  assert.deepEqual([1, 2, 3, 6, 7, 12, 13, 30].map(goalForReps), ["max", "max", "heavy", "heavy", "muscle", "muscle", "endurance", "endurance"]);
  assert.equal(effectiveGoal(null, 4), "heavy");
  assert.equal(effectiveGoal("power", 4), "power");
  assert.equal(effectiveGoal("power", 9), "muscle");
  assert.equal(effectiveGoal("muscle", 6), "muscle");
  assert.equal(effectiveGoal("muscle", 5), "heavy");
  assert.equal(effectiveGoal("max", null), "max");
  assert.ok(Object.values(GOAL_ROWS).every((r) => r.percent < 100));
});

test("a plan is saved, listed, changed and only seen by its owner", async () => {
  const anna = await login("anna");
  const bo = await login("bo");
  const made = await anna("POST", "/api/plans", plan());
  assert.equal(made.status, 200);
  const id = made.data.id;
  await anna("POST", "/api/plans", plan({ name: "Utan datum", date: null }));
  await anna("POST", "/api/plans", plan({ name: "Tidigare", date: "2026-12-13" }));
  assert.deepEqual((await anna("GET", "/api/plans")).data.map((p: any) => p.name), ["Tidigare", "Överkropp", "Utan datum"]);
  assert.equal((await anna("PUT", `/api/plans/${id}`, plan({ name: "Nytt namn", keep: true }))).data.name, "Nytt namn");
  assert.deepEqual((await bo("GET", "/api/plans")).data, []);
  for (const [method, path] of [["GET", ""], ["PUT", ""], ["DELETE", ""], ["POST", "/start"]] as const) {
    assert.equal((await bo(method, `/api/plans/${id}${path}`, method === "GET" || method === "DELETE" ? undefined : plan())).status, 404, method + path);
  }
  for (const bad of [{ name: "" }, { date: "2026-02-31" }, { warmup: { type: "skating", minutes: 5 } },
    { exercises: [{ exerciseId: bench, goal: "x", sets: [] }] }, { exercises: [{ exerciseId: bench, goal: null, sets: [{ reps: 5, percent: 100 }] }] }]) {
    assert.equal((await anna("POST", "/api/plans", plan(bad))).status, 400, JSON.stringify(bad));
  }
  for (const p of (await anna("GET", "/api/plans")).data) await anna("DELETE", `/api/plans/${p.id}`);
});

test("starting a plan works out percent in kg now, fills in the warm-up question, and removes the plan when finished", async () => {
  const anna = await login("anna");
  const id = (await anna("POST", "/api/plans", plan())).data.id;
  // History made after the plan: bench 60 kg x 8 gives an estimated max of about 75.7 kg. Squat has none.
  const earlier = (await anna("POST", "/api/workouts")).data;
  const we = (await anna("POST", `/api/workouts/${earlier.id}/exercises`, { exerciseId: bench })).data.exercises[0].id;
  await anna("POST", `/api/workout-exercises/${we}/sets`, { reps: 8, weightKg: 60 });
  assert.equal((await anna("POST", `/api/plans/${id}/start`)).status, 409); // one workout at a time
  await anna("POST", `/api/workouts/${earlier.id}/finish`, {});

  const w = (await anna("POST", `/api/plans/${id}/start`)).data;
  assert.equal(w.warmupState, "ask");
  assert.deepEqual(w.warmupPlan, { type: "cycling", minutes: 10 });
  assert.equal(w.exercises.length, 2);
  assert.equal(w.exercises[0].goal, "muscle");
  assert.deepEqual(w.exercises[0].planned.map((s: any) => s.weightKg), [57.5, 50]);
  assert.deepEqual(w.exercises[1].planned, [{ reps: 5, percent: 80, weightKg: null }]);
  assert.equal(w.exercises[0].sets.length, 0); // planned sets are not logged sets
  assert.equal((await anna("GET", "/api/plans")).data.length, 1); // still there while the workout is ongoing
  await anna("POST", `/api/workouts/${w.id}/finish`, {});
  assert.deepEqual((await anna("GET", "/api/plans")).data, []);
});

test("a kept plan stays, and a discarded workout does not use a plan up", async () => {
  const anna = await login("anna");
  const kept = (await anna("POST", "/api/plans", plan({ keep: true, warmup: null }))).data.id;
  const once = (await anna("POST", "/api/plans", plan({ name: "En gång" }))).data.id;
  const a = (await anna("POST", `/api/plans/${once}/start`)).data;
  await anna("DELETE", `/api/workouts/${a.id}`);
  assert.equal((await anna("GET", "/api/plans")).data.length, 2);
  const b = (await anna("POST", `/api/plans/${kept}/start`)).data;
  assert.equal(b.warmupPlan, null);
  await anna("POST", `/api/workouts/${b.id}/finish`, {});
  assert.equal((await anna("GET", "/api/plans")).data.length, 2);

  // Deleting a plan during its workout: a new plan that gets the same number must survive the finish.
  const c = (await anna("POST", `/api/plans/${once}/start`)).data;
  await anna("DELETE", `/api/plans/${once}`);
  await anna("POST", "/api/plans", plan({ name: "Ny" }));
  await anna("POST", `/api/workouts/${c.id}/finish`, {});
  assert.ok((await anna("GET", "/api/plans")).data.some((p: any) => p.name === "Ny"));
});

test("a training goal can be set and removed on an ongoing workout, not on a finished one or another user's", async () => {
  const anna = await login("anna");
  const bo = await login("bo");
  const w = (await anna("POST", "/api/workouts")).data;
  const we = (await anna("POST", `/api/workouts/${w.id}/exercises`, { exerciseId: squat })).data.exercises[0].id;
  assert.equal((await anna("PUT", `/api/workout-exercises/${we}/goal`, { goal: "heavy" })).data.exercises[0].goal, "heavy");
  assert.equal((await anna("PUT", `/api/workout-exercises/${we}/goal`, { goal: "fast" })).status, 400);
  assert.equal((await bo("PUT", `/api/workout-exercises/${we}/goal`, { goal: "max" })).status, 404);
  assert.equal((await anna("PUT", `/api/workout-exercises/${we}/goal`, { goal: null })).data.exercises[0].goal, null);
  await anna("POST", `/api/workouts/${w.id}/finish`, {});
  assert.equal((await anna("PUT", `/api/workout-exercises/${we}/goal`, { goal: "max" })).status, 404);
});
