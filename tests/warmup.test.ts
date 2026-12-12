import { test } from "node:test";
import assert from "node:assert/strict";
import { decideWarmup, matchActivities } from "../src/server/intervals.ts";
import { WARMUP_ACTIVITY_TYPES, WARMUP_MET, WARMUP_TYPES, warmupKcal } from "../src/shared/warmup.ts";

const START = Date.parse("2026-12-05T17:00:00Z") / 1000;
const act = (id: string, type: string, minute: number, extra: Record<string, unknown> = {}) => ({
  id,
  type,
  start_date: new Date((START + minute * 60) * 1000).toISOString(),
  calories: 80,
  ...extra,
});

test("every warm-up type has effort values that never fall, and activity types", () => {
  for (const t of WARMUP_TYPES) {
    const m = WARMUP_MET[t];
    assert.ok(m.light <= m.normal && m.normal <= m.hard && m.hard <= m.veryHard, t);
    assert.ok(WARMUP_ACTIVITY_TYPES[t].length > 0, t);
  }
  assert.equal(warmupKcal("cycling", "normal", 90, 600), 75); // 5.0 x 90 kg x 1/6 h
});

test("the time setting decides how far before and after the start an activity counts", () => {
  const list = [act("a", "WeightTraining", -20), act("b", "WeightTraining", 20), act("c", "WeightTraining", 31)];
  assert.deepEqual(matchActivities(list, START), []);
  assert.deepEqual(matchActivities(list, START, 30 * 60).map((c) => c.id), ["a", "b"]);
});

test("the warm-up takes one activity of the chosen type, and otherwise asks", () => {
  const found = (list: unknown[]) => matchActivities(list, START, 600, { anyType: true });
  const one = decideWarmup(found([act("bike", "Ride", 0, { elapsed_time: 660 }), act("lift", "WeightTraining", 9)]), "cycling");
  assert.equal(one.pick?.id, "bike");
  assert.equal(one.pick?.lengthSec, 660);
  const differs = decideWarmup(found([act("walk", "Walk", 0)]), "cycling");
  assert.equal(differs.pick, undefined);
  assert.deepEqual(differs.choices.map((c) => c.id), ["walk"]);
  const two = decideWarmup(found([act("r1", "Ride", 0), act("r2", "VirtualRide", 2), act("walk", "Walk", 1)]), "cycling");
  assert.equal(two.pick, undefined);
  assert.deepEqual(two.choices.map((c) => c.id), ["r1", "r2"]);
  assert.deepEqual(matchActivities([act("bike", "Ride", 0)], START, 600, { anyType: true, exclude: "bike" }), []);
});
