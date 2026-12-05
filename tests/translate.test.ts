import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, seedExercises } from "../src/server/db.ts";
import { translateName } from "../src/server/translate.ts";

test("translates common exercise names", () => {
  assert.equal(translateName("Barbell Bench Press - Medium Grip"), "Skivstång bänkpress - medelbrett grepp");
  assert.equal(translateName("Push-Up"), "Armhävning");
  assert.equal(translateName("Dumbbell Bicep Curl"), "Hantel biceps curl");
});

test("unknown words are kept as they are", () => {
  assert.equal(translateName("Zzyzx Press"), "Zzyzx press");
});

test("seed imports the bundled list once and keeps the original name", () => {
  const db = openDb(":memory:");
  const n = seedExercises(db, "./data/exercises.json");
  assert.ok(n > 800);
  assert.equal(seedExercises(db, "./data/exercises.json"), 0);
  const row = db.prepare("SELECT name_en, name_sv FROM exercises WHERE source_id = ?").get("Pushups") as { name_en: string; name_sv: string } | undefined;
  assert.ok(row && row.name_en && row.name_sv);
});
