import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, type Db } from "../src/server/db.ts";
import {
  defaultPercent,
  estimatedMaxFor,
  favoriteRows,
  inWindow,
  mostUsedRows,
  setFavorite,
  setTargetPercent,
  targetPercent,
  trainingInfo,
} from "../src/server/training.ts";

const DAY = 86_400;
/** Noon UTC on 6 December 2026: well away from midnight in Swedish time, so "N days ago" is the same calendar day count. */
const NOW = Date.UTC(2026, 11, 6, 12) / 1000;

function setup() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO users (username, pin_hash, created_at) VALUES ('t', 'x', 0)").run();
  const userId = 1;
  const exercise = (name: string, hidden = 0) =>
    Number(db.prepare("INSERT INTO exercises (name_sv, hidden) VALUES (?, ?)").run(name, hidden).lastInsertRowid);
  /** A workout `daysAgo` days before NOW. `sets` are [reps, kg] per exercise; an empty list means the exercise has no sets. */
  const workout = (daysAgo: number, parts: [number, [number, number][]][], finished = true, user = userId) => {
    const started = NOW - daysAgo * DAY;
    const w = Number(db.prepare("INSERT INTO workouts (user_id, started_at, finished_at) VALUES (?, ?, ?)").run(user, started, finished ? started + 3600 : null).lastInsertRowid);
    parts.forEach(([ex, sets], pos) => {
      const we = Number(db.prepare("INSERT INTO workout_exercises (workout_id, exercise_id, position) VALUES (?, ?, ?)").run(w, ex, pos).lastInsertRowid);
      sets.forEach(([reps, kg], i) => db.prepare("INSERT INTO sets (workout_exercise_id, reps, weight_kg, position) VALUES (?, ?, ?, ?)").run(we, reps, kg, i));
    });
    return w;
  };
  return { db, userId, exercise, workout };
}

test("90 days means today and the 89 days before", () => {
  assert.equal(inWindow(NOW, NOW, 90), true);
  assert.equal(inWindow(NOW - 89 * DAY, NOW, 90), true);
  assert.equal(inWindow(NOW - 90 * DAY, NOW, 90), false);
});

test("the estimated max is the best set of 10 reps or fewer in finished workouts of the last 90 days", () => {
  const { db, userId, exercise, workout } = setup();
  const bench = exercise("Bänkpress");
  assert.equal(estimatedMaxFor(db, userId, bench, NOW), null); // a new exercise has none
  workout(100, [[bench, [[3, 200]]]]); // too old
  workout(40, [[bench, [[15, 100]]]]); // more than 10 reps
  workout(10, [[bench, [[10, 60]]]], false); // not finished
  assert.equal(estimatedMaxFor(db, userId, bench, NOW), null);
  workout(90, [[bench, [[8, 60]]]]); // 91 days ago in calendar terms: out
  assert.equal(estimatedMaxFor(db, userId, bench, NOW), null);
  workout(89, [[bench, [[8, 60]]]]); // the oldest day that counts
  const first = estimatedMaxFor(db, userId, bench, NOW)!;
  assert.ok(Math.abs(first - (60 + (60 * 8) / 30.48)) < 1e-9);
  workout(20, [[bench, [[5, 70], [10, 50]]]]);
  const best = estimatedMaxFor(db, userId, bench, NOW)!;
  assert.ok(Math.abs(best - (70 + (70 * 5) / 30.48)) < 1e-9);
});

test("estimates are per user and per exercise", () => {
  const { db, userId, exercise, workout } = setup();
  db.prepare("INSERT INTO users (username, pin_hash, created_at) VALUES ('other', 'x', 0)").run();
  const squat = exercise("Knäböj");
  const row = exercise("Rodd");
  workout(5, [[squat, [[5, 100]]]], true, 2);
  workout(5, [[row, [[5, 50]]]]);
  assert.equal(estimatedMaxFor(db, userId, squat, NOW), null);
  assert.notEqual(estimatedMaxFor(db, 2, squat, NOW), null);
  assert.equal(estimatedMaxFor(db, userId, squat, NOW), null);
});

test("target percent: the profile default, an own value per exercise, and back to the default", () => {
  const { db, userId, exercise } = setup();
  const a = exercise("A");
  const b = exercise("B");
  assert.equal(defaultPercent(db, userId), 75);
  assert.deepEqual(targetPercent(db, userId, a), { percent: 75, custom: false });
  setTargetPercent(db, userId, a, 70);
  assert.deepEqual(targetPercent(db, userId, a), { percent: 70, custom: true });
  assert.deepEqual(targetPercent(db, userId, b), { percent: 75, custom: false });
  setTargetPercent(db, userId, a, 80); // changing it again replaces the value
  assert.equal(targetPercent(db, userId, a).percent, 80);
  db.prepare("UPDATE users SET target_percent = 65 WHERE id = ?").run(userId);
  assert.deepEqual(targetPercent(db, userId, b), { percent: 65, custom: false }); // follows the default
  assert.equal(targetPercent(db, userId, a).percent, 80); // not the own value
  setTargetPercent(db, userId, a, null);
  assert.deepEqual(targetPercent(db, userId, a), { percent: 65, custom: false });
});

test("training info: recommended weight from the estimate and the target percent", () => {
  const { db, userId, exercise, workout } = setup();
  const dl = exercise("Marklyft");
  workout(3, [[dl, [[10, 60]]]]); // estimate 79.69
  const info = trainingInfo(db, userId, dl, NOW);
  assert.equal(info.targetPercent, 75);
  assert.equal(info.recommendedKg, 60);
  setTargetPercent(db, userId, dl, 90); // 71.7 -> 72.5
  assert.equal(trainingInfo(db, userId, dl, NOW).recommendedKg, 72.5);
  assert.equal(trainingInfo(db, userId, exercise("Ny"), NOW).recommendedKg, null); // no history: nothing is recommended
});

test("most used: finished workouts of the last 90 days, once per workout, ten at most", () => {
  const { db, userId, exercise, workout } = setup();
  const e = Array.from({ length: 12 }, (_, i) => exercise(`Övning ${String(i + 1).padStart(2, "0")}`));
  // e[0] has many sets in one workout: still one use
  workout(1, [[e[0], [[5, 50], [5, 50], [5, 50], [5, 50], [5, 50]]]]);
  // e[1] is used in three workouts
  for (const d of [2, 4, 6]) workout(d, [[e[1], [[5, 50]]]]);
  // e[2] is used in two workouts, one without any set (a workout that contains the exercise counts)
  workout(3, [[e[2], []]]);
  workout(5, [[e[2], [[5, 50]]]]);
  // e[3] to e[11] once each
  for (let i = 3; i < 12; i++) workout(10 + i, [[e[i], [[5, 50]]]]);
  workout(95, [[e[11], [[5, 50]]], [e[10], [[5, 50]]]]); // outside the 90 days
  workout(1, [[e[9], [[5, 50]]]], false); // not finished
  const names = mostUsedRows(db, userId, NOW).map((r) => r.name_sv);
  assert.equal(names.length, 10);
  assert.deepEqual(names.slice(0, 3), ["Övning 02", "Övning 03", "Övning 01"]); // 3, 2, 1 uses
  // among the ones used once: the most recently used first (e[3] is 13 days ago, e[4] 14 ...)
  assert.deepEqual(names.slice(3, 6), ["Övning 04", "Övning 05", "Övning 06"]);
  assert.ok(!names.includes("Övning 12"));
});

test("most used leaves out hidden exercises, other users' workouts and an empty history", () => {
  const { db, userId, exercise, workout } = setup();
  db.prepare("INSERT INTO users (username, pin_hash, created_at) VALUES ('other', 'x', 0)").run();
  const shown = exercise("Synlig");
  const hidden = exercise("Dold", 1);
  assert.deepEqual(mostUsedRows(db, userId, NOW), []);
  workout(2, [[shown, [[5, 50]]], [hidden, [[5, 50]]]]);
  workout(2, [[hidden, [[5, 50]]]], true, 2);
  assert.deepEqual(mostUsedRows(db, userId, NOW).map((r) => r.name_sv), ["Synlig"]);
  assert.deepEqual(mostUsedRows(db, 2, NOW), []); // hidden only
});

test("favorites: per user, by name, hidden exercises left out", () => {
  const { db, userId, exercise } = setup();
  db.prepare("INSERT INTO users (username, pin_hash, created_at) VALUES ('other', 'x', 0)").run();
  const b = exercise("Bänkpress");
  const a = exercise("Armhävning");
  const h = exercise("Dold", 1);
  setFavorite(db, userId, b, true);
  setFavorite(db, userId, a, true);
  setFavorite(db, userId, a, true); // twice is fine
  setFavorite(db, userId, h, true);
  setFavorite(db, 2, b, true);
  assert.deepEqual(favoriteRows(db, userId).map((r) => r.name_sv), ["Armhävning", "Bänkpress"]);
  setFavorite(db, userId, a, false);
  assert.deepEqual(favoriteRows(db, userId).map((r) => r.name_sv), ["Bänkpress"]);
  assert.deepEqual(favoriteRows(db, 2).map((r) => r.name_sv), ["Bänkpress"]);
});

test("the database migration gives old users the defaults", () => {
  const db: Db = openDb(":memory:");
  db.prepare("INSERT INTO users (username, pin_hash, created_at) VALUES ('old', 'x', 0)").run();
  const u = db.prepare("SELECT target_percent, rir_enabled FROM users").get() as { target_percent: number; rir_enabled: number };
  assert.equal(u.target_percent, 75);
  assert.equal(u.rir_enabled, 1);
});
