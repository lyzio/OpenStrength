import type { Db } from "./db.ts";
import { dayNumber } from "./stats.ts";

export * from "../shared/calories.ts";

/** After this many days since the weight was saved or confirmed, finishing a workout asks again. */
const CONFIRM_AFTER_DAYS = 30;
export interface Profile { weightKg: number | null; updatedAt: number | null; needsConfirm: boolean }

export function getProfile(db: Db, userId: number, now: number): Profile {
  const u = db.prepare("SELECT weight_kg, weight_updated_at FROM users WHERE id = ?").get(userId) as {
    weight_kg: number | null;
    weight_updated_at: number | null;
  };
  const needsConfirm = u.weight_updated_at !== null && dayNumber(now) - dayNumber(u.weight_updated_at) >= CONFIRM_AFTER_DAYS;
  return { weightKg: u.weight_kg, updatedAt: u.weight_updated_at, needsConfirm };
}

/**
 * Saves (or confirms) the body weight. Workouts keep the weight they were finished with;
 * only those finished before any weight existed are filled in.
 */
export function saveWeight(db: Db, userId: number, weightKg: number, now: number): void {
  db.prepare("UPDATE users SET weight_kg = ?, weight_updated_at = ? WHERE id = ?").run(weightKg, now, userId);
  db.prepare("UPDATE workouts SET weight_kg = ? WHERE user_id = ? AND effort IS NOT NULL AND weight_kg IS NULL").run(weightKg, userId);
}
