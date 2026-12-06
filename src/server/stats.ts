import type { Db } from "./db.ts";
import { MUSCLES_SV } from "./translate.ts";

/** Left out of the home screen hint (they are still shown in the statistics). */
const NOT_IN_BALANCE = new Set(["neck", "forearms", "adductors", "abductors"]);
const HELPER_SHARE = 0.5;

export type Period = "7" | "30" | "all";
export interface MuscleStat { muscle: string; sets: number; kg: number; level: 0 | 1 | 2 | 3; daysSince: number | null }
export interface Balance { needsMore: string[]; gettingMost: string[] }

const swedishDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Stockholm",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
/** Calendar day number in Swedish time, so that two days can be subtracted. */
export const dayNumber = (sec: number): number => Date.parse(swedishDate.format(new Date(sec * 1000))) / 86_400_000;

interface Row { day: number; primary: string[]; secondary: string[]; volume: number }

/** One row per logged set in the user's finished workouts. */
function loggedSets(db: Db, userId: number): Row[] {
  const rows = db
    .prepare(
      `SELECT w.started_at, e.primary_muscles, e.secondary_muscles, s.reps * s.weight_kg AS volume
       FROM sets s
       JOIN workout_exercises we ON we.id = s.workout_exercise_id
       JOIN workouts w ON w.id = we.workout_id
       JOIN exercises e ON e.id = we.exercise_id
       WHERE w.user_id = ? AND w.finished_at IS NOT NULL`,
    )
    .all(userId) as { started_at: number; primary_muscles: string; secondary_muscles: string; volume: number }[];
  return rows.map((r) => ({
    day: dayNumber(r.started_at),
    primary: JSON.parse(r.primary_muscles) as string[],
    secondary: JSON.parse(r.secondary_muscles) as string[],
    volume: r.volume,
  }));
}

function totals(rows: Row[]): Map<string, { sets: number; kg: number }> {
  const out = new Map(Object.keys(MUSCLES_SV).map((m) => [m, { sets: 0, kg: 0 }]));
  const addTo = (muscle: string, share: number, volume: number) => {
    const t = out.get(muscle);
    if (!t) return;
    t.sets += share;
    t.kg += volume * share;
  };
  for (const r of rows) {
    const primary = new Set(r.primary);
    for (const m of primary) addTo(m, 1, r.volume);
    // A muscle listed as both main and helper counts once, as main.
    for (const m of new Set(r.secondary)) if (!primary.has(m)) addTo(m, HELPER_SHARE, r.volume);
  }
  return out;
}

const levelFor = (sets: number, perWeek: number): MuscleStat["level"] =>
  sets === 0 ? 0 : perWeek < 4 ? 1 : perWeek < 8 ? 2 : 3;

export function muscleStats(db: Db, userId: number, period: Period, now: number): MuscleStat[] {
  const all = loggedSets(db, userId);
  const today = dayNumber(now);
  const days =
    period === "all"
      ? Math.max(7, all.reduce((max, r) => Math.max(max, today - r.day + 1), 0))
      : Number(period);
  const inPeriod = period === "all" ? all : all.filter((r) => today - r.day < days);

  const lastDay = new Map<string, number>();
  for (const r of all) for (const m of r.primary) lastDay.set(m, Math.max(r.day, lastDay.get(m) ?? r.day));

  return [...totals(inPeriod)]
    .map(([muscle, t]) => ({
      muscle,
      sets: t.sets,
      kg: t.kg,
      level: levelFor(t.sets, (t.sets * 7) / days),
      daysSince: lastDay.has(muscle) ? today - lastDay.get(muscle)! : null,
    }))
    .sort((a, b) => b.sets - a.sets || b.kg - a.kg);
}

/** Home screen hint over the last 30 days. Null until there are 30 days of history. */
export function muscleBalance(db: Db, userId: number, now: number): Balance | null {
  const all = loggedSets(db, userId);
  const today = dayNumber(now);
  if (!all.some((r) => today - r.day >= 29)) return null;

  const perWeek = [...totals(all.filter((r) => today - r.day < 30))]
    .filter(([m]) => !NOT_IN_BALANCE.has(m))
    .map(([muscle, t]) => ({ muscle, sets: (t.sets * 7) / 30 }));
  const trained = perWeek.filter((m) => m.sets > 0);
  const average = trained.reduce((sum, m) => sum + m.sets, 0) / (trained.length || 1);

  return {
    needsMore: perWeek
      .filter((m) => m.sets < 4)
      .sort((a, b) => a.sets - b.sets)
      .slice(0, 3)
      .map((m) => m.muscle),
    gettingMost: trained
      // Under 4 sets a week wins: such a muscle is only listed under needsMore.
      .filter((m) => m.sets >= 4 && m.sets >= 1.5 * average)
      .sort((a, b) => b.sets - a.sets)
      .slice(0, 3)
      .map((m) => m.muscle),
  };
}
