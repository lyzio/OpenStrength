import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, seedExercises } from "../src/server/db.ts";
import { applyTranslations } from "../src/server/translations.ts";
import { ladderSteps, nextStep, repsTestWeight } from "../src/shared/maxtest.ts";
import { testResult } from "../src/server/maxtest.ts";
import { displayName } from "../src/shared/names.ts";

test("0.12 ladder: percent, reps and rest, rounded to 2.5 kg", () => {
  assert.deepEqual(
    ladderSteps(100).map((s) => [s.weightKg, s.reps, s.restSec]),
    [[50, 5, 60], [60, 3, 60], [70, 2, 120], [80, 1, 180], [90, 1, 240], [95, 1, 300], [100, 1, 300]],
  );
  // Light lifts: two steps with the same weight become one, the later one.
  assert.deepEqual(ladderSteps(20).map((s) => s.weightKg), [10, 12.5, 15, 17.5, 20]);
});

test("0.12 ladder: past 100 % it goes on in 2.5 kg steps", () => {
  assert.equal(nextStep(100, 7, 100).weightKg, 102.5);
  assert.equal(nextStep(100, 7, 100).percent, null);
  // Never at or below what was just lifted, also when the user changed the weight.
  assert.equal(nextStep(100, 2, 80).weightKg, 82.5);
});

test("0.12 several reps: the weight and what counts as a result", () => {
  assert.equal(repsTestWeight(100, 5), 85);
  assert.equal(testResult("reps", [{ reps: 11, weightKg: 85 }]), null);
  assert.equal(testResult("one", [{ reps: 5, weightKg: 50 }, { reps: 1, weightKg: 90 }]), 90);
});

test("0.12 English name next to the Swedish one", () => {
  assert.equal(displayName("Chins", "Pullups"), "Chins (Pullups)");
  assert.equal(displayName("Push press", "Push Press"), "Push press");
});

test("0.12 translations: Swedish names and instructions, names changed by hand are kept", () => {
  const db = openDb(":memory:");
  seedExercises(db, "./data/exercises.json");
  db.prepare("UPDATE exercises SET name_sv = 'Mina chins' WHERE source_id = 'Pullups'").run();
  assert.ok(applyTranslations(db, "./data/translations-sv.json") > 100);
  const get = (id: string) => db.prepare("SELECT name_sv, instructions_sv FROM exercises WHERE source_id = ?").get(id) as { name_sv: string; instructions_sv: string };
  assert.equal(get("Pullups").name_sv, "Mina chins");
  assert.ok(JSON.parse(get("Pullups").instructions_sv).length > 0);
  // A second start changes nothing.
  assert.equal(applyTranslations(db, "./data/translations-sv.json"), 0);
});
