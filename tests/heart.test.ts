import { test } from "node:test";
import assert from "node:assert/strict";
import { heartFromRow, heartOut, heartToRow, parseHeart, shareAboveZone1, suggestEffort } from "../src/server/heart.ts";
import { matchActivities } from "../src/server/intervals.ts";

test("the effort suggestion follows the decided limits (10, 30 and 60 percent in zone 2 or above)", () => {
  assert.equal(suggestEffort(0), "light");
  assert.equal(suggestEffort(0.0999), "light");
  assert.equal(suggestEffort(0.1), "normal");
  assert.equal(suggestEffort(0.2999), "normal");
  assert.equal(suggestEffort(0.3), "hard");
  assert.equal(suggestEffort(0.5999), "hard");
  assert.equal(suggestEffort(0.6), "veryHard");
  assert.equal(suggestEffort(1), "veryHard");
  assert.equal(suggestEffort(null), null);
});

test("the share counts every zone except zone 1", () => {
  assert.equal(shareAboveZone1([600, 300, 100, 0, 0, 0, 0]), 0.4);
  assert.equal(shareAboveZone1([1000, 0, 0]), 0); // the whole workout in zone 1, like the forum example
  assert.equal(shareAboveZone1([0, 50, 50]), 1);
  assert.equal(shareAboveZone1([0, 0, 0]), null); // no time at all
  assert.equal(shareAboveZone1([500]), null); // one zone cannot be compared with the others
  assert.equal(shareAboveZone1(null), null);
});

test("heart rate is read from an activity, and only what is usable", () => {
  const full = parseHeart({
    average_heartrate: 112,
    max_heartrate: 141,
    icu_hr_zone_times: [1500, 400, 100, 0, 0, 0, 0],
    icu_hr_zones: [120, 140, 155, 165, 175, 185, 195],
  });
  assert.deepEqual(full, {
    avgBpm: 112,
    maxBpm: 141,
    zoneSeconds: [1500, 400, 100, 0, 0, 0, 0],
    zoneLimits: [120, 140, 155, 165, 175, 185, 195],
  });
  assert.deepEqual(heartOut(full!), {
    avgBpm: 112,
    maxBpm: 141,
    zones: [1500, 400, 100, 0, 0, 0, 0].map((seconds, i) => ({ seconds, limitBpm: [120, 140, 155, 165, 175, 185, 195][i] })),
  });

  // numbers without zone times: the numbers are kept, there is nothing to suggest from
  const noZones = parseHeart({ average_heartrate: 98, max_heartrate: 130 });
  assert.deepEqual(noZones, { avgBpm: 98, maxBpm: 130, zoneSeconds: null, zoneLimits: null });
  assert.equal(shareAboveZone1(noZones!.zoneSeconds), null);

  // limits that do not fit the zones are left out, the zone times stay
  assert.equal(parseHeart({ icu_hr_zone_times: [10, 20, 30], icu_hr_zones: [120, 140] })!.zoneLimits, null);
  assert.deepEqual(parseHeart({ icu_hr_zone_times: [10, 20, 30], icu_hr_zones: [120, 140] })!.zoneSeconds, [10, 20, 30]);

  // nothing usable at all
  assert.equal(parseHeart({}), null);
  assert.equal(parseHeart({ average_heartrate: 0, max_heartrate: 999, icu_hr_zone_times: [0, 0, 0] }), null);
  assert.equal(parseHeart({ average_heartrate: "112", icu_hr_zone_times: "nope" }), null);
  assert.equal(parseHeart({ icu_hr_zone_times: [10, -5, 20] }), null);
  assert.equal(parseHeart({ icu_hr_zone_times: new Array(11).fill(5) }), null);
});

test("heart rate survives being saved and read back", () => {
  const h = parseHeart({ average_heartrate: 112.5, max_heartrate: 141, icu_hr_zone_times: [1, 2, 3], icu_hr_zones: [120, 140, 160] });
  assert.deepEqual(heartFromRow(heartToRow(h)), h);
  assert.deepEqual(heartToRow(null), { watch_avg_hr: null, watch_max_hr: null, watch_zone_times: null, watch_zone_limits: null });
  assert.equal(heartFromRow(heartToRow(null)), null);
  assert.equal(heartFromRow({ watch_avg_hr: null, watch_max_hr: null, watch_zone_times: "{not json", watch_zone_limits: null }), null);
});

test("the heart rate follows the matched activity", () => {
  const START = Date.parse("2026-12-05T17:00:00Z") / 1000;
  const [c] = matchActivities(
    [{ id: "x", type: "WeightTraining", start_date: "2026-12-05T17:02:00Z", calories: 250, average_heartrate: 105, icu_hr_zone_times: [90, 10] }],
    START,
  );
  assert.equal(c.heart!.avgBpm, 105);
  const [none] = matchActivities([{ id: "y", type: "WeightTraining", start_date: "2026-12-05T17:02:00Z", calories: 250 }], START);
  assert.equal(none.heart, null);
});
