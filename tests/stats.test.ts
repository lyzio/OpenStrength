import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, type Db } from "../src/server/db.ts";
import { dayNumber, muscleBalance, muscleStats } from "../src/server/stats.ts";
import { lastPerformed } from "../src/server/workouts.ts";

const NOW = Date.parse("2026-12-05T21:00:00Z") / 1000;
const DAY = 86_400;

function setup() {
  const db = openDb(":memory:");
  db.exec("INSERT INTO users (id, username, pin_hash, created_at) VALUES (1, 'a', 'x', 0), (2, 'b', 'x', 0)");
  db.exec(`INSERT INTO exercises (id, name_sv, primary_muscles, secondary_muscles)
           VALUES (1, 'Bänk', '["chest"]', '["triceps"]'), (2, 'Böj', '["quadriceps"]', '[]')`);
  return db;
}
let nextId = 1;
function workout(db: Db, daysBack: number, exercise: number, sets: number, { user = 1, finished = true, at = NOW } = {}) {
  const id = nextId++;
  const start = at - daysBack * DAY;
  db.prepare("INSERT INTO workouts (id, user_id, started_at, finished_at) VALUES (?, ?, ?, ?)").run(id, user, start, finished ? start + 60 : null);
  db.prepare("INSERT INTO workout_exercises (id, workout_id, exercise_id, position) VALUES (?, ?, ?, 0)").run(id, id, exercise);
  for (let i = 0; i < sets; i++) db.prepare("INSERT INTO sets (workout_exercise_id, reps, weight_kg, position) VALUES (?, 10, 50, ?)").run(id, i);
}
const of = (db: Db, period: "7" | "30" | "all", muscle: string) => muscleStats(db, 1, period, NOW).find((s) => s.muscle === muscle)!;

test("days follow the Swedish calendar", () => {
  // Sweden is one hour ahead of UTC in winter, so its midnight is 23:00 UTC.
  const day = (t: string) => dayNumber(Date.parse(t) / 1000);
  assert.equal(day("2026-12-05T23:30:00Z") - day("2026-12-05T23:00:00Z"), 0);
  assert.equal(day("2026-12-05T23:30:00Z") - day("2026-12-05T22:30:00Z"), 1);
});

test("main muscles count fully, helpers half; unfinished and other users' workouts are ignored", () => {
  const db = setup();
  workout(db, 2, 1, 4);
  workout(db, 0, 1, 5, { finished: false });
  workout(db, 0, 1, 5, { user: 2 });
  assert.deepEqual(of(db, "7", "chest"), { muscle: "chest", sets: 4, kg: 2000, level: 2, daysSince: 2 });
  assert.deepEqual(of(db, "7", "triceps"), { muscle: "triceps", sets: 2, kg: 1000, level: 1, daysSince: null });
});

test("periods and weekly average shades", () => {
  const db = setup();
  workout(db, 6, 1, 8);
  workout(db, 7, 2, 8);
  assert.equal(of(db, "7", "chest").level, 3);
  assert.equal(of(db, "7", "quadriceps").sets, 0);
  assert.equal(of(db, "7", "quadriceps").daysSince, 7);
  assert.equal(of(db, "30", "quadriceps").level, 1); // 8 sets in 30 days
  assert.equal(of(db, "all", "quadriceps").level, 2); // 8 sets over 8 days -> 7 sets a week
});

test("all time never averages over less than a week", () => {
  const db = setup();
  workout(db, 1, 1, 3);
  assert.equal(of(db, "all", "chest").level, 1);
});

test("balance hint waits for 30 days, then lists at most three each", () => {
  const db = setup();
  workout(db, 28, 2, 4);
  assert.equal(muscleBalance(db, 1, NOW), null);
  workout(db, 29, 1, 40);
  const b = muscleBalance(db, 1, NOW)!;
  assert.equal(b.needsMore.length, 3);
  assert.ok(!b.needsMore.some((m) => ["neck", "forearms", "adductors", "abductors", "chest"].includes(m)));
  assert.deepEqual(b.gettingMost, ["chest"]);
});

test("last performed shows the latest finished workout", () => {
  const db = setup();
  workout(db, 5, 1, 2);
  workout(db, 3, 1, 3);
  workout(db, 0, 1, 1, { finished: false });
  const last = lastPerformed(db, 1, 1)!;
  assert.equal(last.startedAt, NOW - 3 * DAY);
  assert.equal(last.sets.length, 3);
  assert.equal(lastPerformed(db, 1, 2), null);
});

test("a muscle under 4 sets a week is never also listed as getting most", () => {
  const db = setup();
  workout(db, 29, 1, 8); // chest under 2 sets a week, yet well above the average of chest and triceps
  const b = muscleBalance(db, 1, NOW)!;
  assert.deepEqual(b.gettingMost, []);
});
