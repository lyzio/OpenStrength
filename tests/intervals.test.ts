import { test } from "node:test";
import assert from "node:assert/strict";
import { latestWeight, activityStart, matchActivities, normalizeApiKey, normalizeAthleteId } from "../src/server/intervals.ts";

const START = Date.parse("2026-12-05T17:00:00Z") / 1000;
const a = (start_date: string, extra: Record<string, unknown> = {}) => ({
  id: start_date,
  type: "WeightTraining",
  start_date,
  calories: 200,
  ...extra,
});

test("only weight training within 10 minutes (either side, limit included) counts", () => {
  const found = matchActivities(
    [
      a("2026-12-05T17:10:00Z"), // exactly 10 minutes after: counts
      a("2026-12-05T16:50:00Z"), // exactly 10 minutes before: counts
      a("2026-12-05T17:10:01Z"),
      a("2026-12-05T16:49:59Z"),
      a("2026-12-05T17:01:00Z", { type: "Run" }),
      a("2026-12-05T17:02:00Z", { type: "Walk" }),
      a("2026-12-05T17:03:00Z", { calories: 0 }),
      a("2026-12-05T17:04:00Z", { calories: "300" }),
      "junk",
      null,
    ],
    START,
  );
  assert.deepEqual(found.map((c) => c.id), ["2026-12-05T16:50:00Z", "2026-12-05T17:10:00Z"]);
  assert.deepEqual(matchActivities("not a list", START), []);
});

test("the start time is the UTC time, or else the local time read as Swedish time", () => {
  assert.equal(activityStart({ start_date: "2026-12-05T17:05:00Z" }), START + 300);
  assert.equal(activityStart({ start_date: "2026-12-05T18:05:00+01:00" }), START + 300);
  assert.equal(activityStart({ start_date_local: "2026-12-05T18:05:00" }), START + 300); // winter, UTC+1
  assert.equal(activityStart({ start_date_local: "2026-07-05T20:05:00" }), Date.parse("2026-07-05T18:05:00Z") / 1000); // summer, UTC+2
  assert.equal(activityStart({ start_date_local: "2026-03-29T04:00:00" }), Date.parse("2026-03-29T02:00:00Z") / 1000); // after the clocks change
  assert.equal(activityStart({}), null);
  assert.equal(activityStart({ start_date: "2026-12-05T17:05:00" }), null); // no zone and no local time: not guessed
});

test("athlete ID and key checks", () => {
  assert.equal(normalizeAthleteId(" I123456 "), "i123456");
  for (const bad of ["123456", "i", "i12a", "i1234567890123", "../i1", "", 5, null]) assert.equal(normalizeAthleteId(bad), null);
  assert.equal(normalizeApiKey("  abc123  "), "abc123");
  for (const bad of ["", "a b", "åäö", "x".repeat(201), 5, null]) assert.equal(normalizeApiKey(bad), null);
});

test("the latest usable weight wins", () => {
  assert.deepEqual(
    latestWeight([
      { id: "2026-12-01", weight: 81.2 },
      { id: "2026-12-04", weight: 80.4 },
      { id: "2026-12-05", weight: null }, // a day without a weigh-in
      { id: "2026-12-06", weight: 3 }, // not a body weight
      { id: "2026-11-20", weight: 85 },
      "junk",
    ]),
    { weightKg: 80.4, date: "2026-12-04" },
  );
  assert.equal(latestWeight([{ id: "2026-12-05" }]), null);
  assert.equal(latestWeight("nope"), null);
});
