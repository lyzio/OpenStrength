import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../src/server/db.ts";
import { getProfile, kcal, saveWeight } from "../src/server/calories.ts";

const NOW = Date.parse("2026-12-05T21:00:00Z") / 1000;
const DAY = 86_400;

test("formula is MET x weight x hours", () => {
  assert.equal(kcal("normal", 80, 3600), 280);
  assert.equal(kcal("veryHard", 80, 1800), 240);
});

test("weight asks to be confirmed after 30 days", () => {
  const db = openDb(":memory:");
  db.exec("INSERT INTO users (id, username, pin_hash, created_at) VALUES (1, 'a', 'x', 0)");
  saveWeight(db, 1, 80, NOW - 29 * DAY);
  assert.equal(getProfile(db, 1, NOW).needsConfirm, false);
  saveWeight(db, 1, 80, NOW - 30 * DAY);
  assert.equal(getProfile(db, 1, NOW).needsConfirm, true);
});

test("an older database gets the new columns and keeps its data", () => {
  const dir = mkdtempSync(join(tmpdir(), "os-"));
  const old = new DatabaseSync(join(dir, "openstrength.sqlite"));
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, pin_hash TEXT, role TEXT, active INTEGER,
              failed_attempts INTEGER, locked_until INTEGER, created_at INTEGER);
            CREATE TABLE workouts (id INTEGER PRIMARY KEY, user_id INTEGER, started_at INTEGER, finished_at INTEGER);
            INSERT INTO users (id, username) VALUES (1, 'a');
            INSERT INTO workouts VALUES (1, 1, 100, 200);`);
  old.close();
  openDb(dir).close();
  const db = openDb(dir); // opening twice must be harmless
  saveWeight(db, 1, 80, NOW);
  const w = db.prepare("SELECT finished_at, effort, weight_kg FROM workouts").get()!;
  assert.deepEqual({ ...w }, { finished_at: 200, effort: null, weight_kg: null });
  const watch = db.prepare("SELECT watch_calories, watch_activity_id, watch_started_at FROM workouts").get()!;
  assert.deepEqual({ ...watch }, { watch_calories: null, watch_activity_id: null, watch_started_at: null });
  const u = db.prepare("SELECT intervals_key, intervals_athlete FROM users").get()!;
  assert.deepEqual({ ...u }, { intervals_key: null, intervals_athlete: null });
  db.close();
  rmSync(dir, { recursive: true });
});
