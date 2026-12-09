import { test } from "node:test";
import assert from "node:assert/strict";
import { usedZones } from "../src/shared/zones.ts";

const z = (...seconds: number[]) => seconds.map((s) => ({ seconds: s, limitBpm: null }));
const shown = (zones: ReturnType<typeof z>) => usedZones(zones).map((u) => [u.number, u.zone.seconds]);

test("only zones with time above 0:00 are shown", () => {
  assert.deepEqual(shown(z(800, 150, 50, 0, 0, 0, 0)), [[1, 800], [2, 150], [3, 50]]);
});

test("an unused zone between two used zones is hidden too, and the zones keep their own numbers", () => {
  assert.deepEqual(shown(z(600, 0, 90, 0, 0, 30, 0)), [[1, 600], [3, 90], [6, 30]]);
});

test("a workout entirely in one zone shows that zone only, whichever it is", () => {
  assert.deepEqual(shown(z(0, 0, 1200, 0, 0)), [[3, 1200]]);
  assert.deepEqual(shown(z(1500, 0, 0)), [[1, 1500]]);
});

test("one second counts as used; nothing used shows nothing", () => {
  assert.deepEqual(shown(z(0, 1, 0)), [[2, 1]]);
  assert.deepEqual(shown(z(0, 0, 0)), []);
  assert.deepEqual(shown([]), []);
});

test("the zone objects come through unchanged", () => {
  const zones = [{ seconds: 0, limitBpm: 120 }, { seconds: 60, limitBpm: 140 }];
  assert.equal(usedZones(zones)[0].zone, zones[1]);
});
