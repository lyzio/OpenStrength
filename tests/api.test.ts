import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, seedExercises, type Db } from "../src/server/db.ts";
import { createApp } from "../src/server/app.ts";

let server: Server;
let base = "";
let db: Db;

before(async () => {
  db = openDb(":memory:");
  seedExercises(db, "./data/exercises.json");
  server = createApp(db, {
    port: 0,
    dataDir: ":memory:",
    adminPassword: "correct-horse",
    secureCookies: false,
    clientDir: "./dist/client",
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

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
  assert.equal((await admin.call("POST", "/api/admin/users", { username: "oliver", pin: "12345" })).status, 400);
  assert.equal((await admin.call("POST", "/api/admin/users", { username: "oliver", pin: "123456" })).status, 200);
  assert.equal((await admin.call("POST", "/api/admin/users", { username: "oliver", pin: "123456" })).status, 409);

  const u = new Client();
  assert.equal((await u.call("GET", "/api/workouts")).status, 401);
  assert.equal((await u.call("POST", "/api/login", { username: "oliver", pin: "000000" })).status, 401);
  assert.equal((await u.call("POST", "/api/login", { username: "oliver", pin: "123456" })).status, 200);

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
  // finished workouts cannot be changed
  assert.equal((await u.call("POST", `/api/workout-exercises/${weId}/sets`, { reps: 5, weightKg: 5 })).status, 404);
});

test("users cannot see each other's workouts", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "anna", pin: "654321" });
  const a = new Client();
  await a.call("POST", "/api/login", { username: "anna", pin: "654321" });
  const w = (await a.call("POST", "/api/workouts")).data;
  const o = new Client();
  await o.call("POST", "/api/login", { username: "oliver", pin: "123456" });
  assert.equal((await o.call("GET", `/api/workouts/${w.id}`)).status, 404);
});

test("admin can hide an exercise, rename it and add a custom one", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  const all = (await admin.call("GET", "/api/admin/exercises?q=bench")).data as { id: number }[];
  await admin.call("PATCH", `/api/admin/exercises/${all[0].id}`, { hidden: true, nameSv: "Min bänkpress" });
  await admin.call("POST", "/api/admin/exercises", { nameSv: "Egen övning", primaryMuscles: ["chest", "bogus"] });

  const u = new Client();
  await u.call("POST", "/api/login", { username: "oliver", pin: "123456" });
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
  assert.deepEqual((await u.call("GET", "/api/profile")).data, { weightKg: null, updatedAt: null, needsConfirm: false });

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
