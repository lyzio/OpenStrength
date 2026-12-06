import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bestEstimate,
  estimateMax,
  percentOfMax,
  recommendedWeight,
  suggestFromRepsLeft,
} from "../src/shared/strength.ts";

const near = (actual: number | null, expected: number) => {
  assert.notEqual(actual, null);
  assert.ok(Math.abs(actual! - expected) < 0.01, `${actual} is not ${expected}`);
};

test("estimated max follows the NASM formula: weight + weight x reps / 30.48", () => {
  near(estimateMax(60, 10), 60 + (60 * 10) / 30.48); // 79.69
  near(estimateMax(100, 5), 116.40);
  near(estimateMax(100, 1), 103.28);
});

test("only sets of 10 reps or fewer, with a weight, count", () => {
  assert.notEqual(estimateMax(60, 10), null);
  assert.equal(estimateMax(60, 11), null);
  assert.equal(estimateMax(60, 30), null);
  assert.equal(estimateMax(0, 5), null); // bodyweight sets have no weight to estimate from
  assert.equal(estimateMax(60, 0), null);
  assert.equal(estimateMax(Number.NaN, 5), null);
});

test("the best counted set gives the estimate; nothing counts for a new exercise", () => {
  near(
    bestEstimate([
      { reps: 8, weightKg: 60 },
      { reps: 5, weightKg: 70 }, // 81.5, the best
      { reps: 15, weightKg: 100 }, // too many reps, ignored although it would be the highest
    ]),
    70 + (70 * 5) / 30.48,
  );
  assert.equal(bestEstimate([]), null);
  assert.equal(bestEstimate([{ reps: 20, weightKg: 40 }]), null);
});

test("the recommended weight is the target percent of the max, rounded to the nearest 2.5 kg", () => {
  assert.equal(recommendedWeight(80, 75), 60);
  assert.equal(recommendedWeight(79.69, 75), 60); // 59.77 -> 60
  assert.equal(recommendedWeight(100, 72), 72.5); // 72 -> 72.5
  assert.equal(recommendedWeight(100, 71), 70); // 71 -> 70
  assert.equal(recommendedWeight(100, 76.25), 77.5); // halfway rounds up
  assert.equal(recommendedWeight(null, 75), null);
});

test("the app never recommends the estimated max itself or more", () => {
  assert.equal(recommendedWeight(100, 100), null);
  assert.equal(recommendedWeight(100, 120), null);
  // 95 % of 20 is 19, which rounds up to 20 = the max; the step below is used instead
  assert.equal(recommendedWeight(20, 95), 17.5);
  for (const max of [10, 12.3, 20, 21, 33.3, 47.5, 80, 123.4]) {
    for (let p = 40; p <= 95; p++) {
      const w = recommendedWeight(max, p);
      if (w !== null) assert.ok(w < max, `${p} % of ${max} gave ${w}`);
    }
  }
  assert.equal(recommendedWeight(2, 75), null); // nothing sensible left
});

test("percent of max for the weight typed", () => {
  assert.equal(percentOfMax(60, 80), 75);
  assert.equal(percentOfMax(57.5, 80), 72);
  assert.equal(percentOfMax(0, 80), null);
  assert.equal(percentOfMax(60, null), null);
});

test("reps left suggest an effort from the average of the answered sets", () => {
  const effort = (answers: number[]) => suggestFromRepsLeft(answers).suggestion;
  assert.equal(effort([]), null); // all skipped
  assert.equal(effort([0]), "veryHard");
  assert.equal(effort([1, 1]), "veryHard"); // 1
  assert.equal(effort([1, 1, 2]), "veryHard"); // 1.33 is under 1.5
});

test("the reps left limits: under 1.5 very hard, 1.5 to under 3 hard, 3 to under 5 normal, 5 or more light", () => {
  const effort = (answers: number[]) => suggestFromRepsLeft(answers).suggestion;
  assert.equal(effort([1, 1, 1, 2]), "veryHard"); // 1.25
  assert.equal(effort([1, 2]), "hard"); // exactly 1.5
  assert.equal(effort([2, 2, 2, 3]), "hard"); // 2.25
  assert.equal(effort([2, 3, 3, 4]), "normal"); // exactly 3
  assert.equal(effort([4, 5, 5, 5]), "normal"); // 4.75
  assert.equal(effort([5]), "light"); // exactly 5
  assert.equal(effort([5, 5, 5, 5]), "light");
  assert.equal(suggestFromRepsLeft([2, 4]).average, 3);
});
