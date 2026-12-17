import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { translateName } from "./translate.ts";

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pin_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS exercises (
  id INTEGER PRIMARY KEY,
  source_id TEXT UNIQUE,
  name_sv TEXT NOT NULL,
  name_en TEXT,
  primary_muscles TEXT NOT NULL DEFAULT '[]',
  secondary_muscles TEXT NOT NULL DEFAULT '[]',
  equipment TEXT,
  category TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  custom INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS workouts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS workout_exercises (
  id INTEGER PRIMARY KEY,
  workout_id INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id),
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sets (
  id INTEGER PRIMARY KEY,
  workout_exercise_id INTEGER NOT NULL REFERENCES workout_exercises(id) ON DELETE CASCADE,
  reps INTEGER NOT NULL,
  weight_kg REAL NOT NULL,
  position INTEGER NOT NULL
);
-- 0.8: favorite exercises, and the target percent of the estimated max for one exercise (one row per user and exercise).
CREATE TABLE IF NOT EXISTS favorites (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, exercise_id)
);
CREATE TABLE IF NOT EXISTS exercise_targets (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  percent REAL NOT NULL,
  PRIMARY KEY (user_id, exercise_id)
);
-- 0.11: planned workouts.
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  date TEXT,
  keep INTEGER NOT NULL DEFAULT 0,
  warmup_type TEXT,
  warmup_length_sec INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS plan_exercises (
  id INTEGER PRIMARY KEY,
  plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id),
  position INTEGER NOT NULL,
  goal TEXT
);
CREATE TABLE IF NOT EXISTS plan_sets (
  id INTEGER PRIMARY KEY,
  plan_exercise_id INTEGER NOT NULL REFERENCES plan_exercises(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  reps INTEGER NOT NULL,
  percent REAL,
  weight_kg REAL
);
CREATE INDEX IF NOT EXISTS idx_plans_user ON plans(user_id);
CREATE INDEX IF NOT EXISTS idx_workouts_user ON workouts(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_we_workout ON workout_exercises(workout_id);
CREATE INDEX IF NOT EXISTS idx_sets_we ON sets(workout_exercise_id);
`;

export function openDb(dataDir: string): Db {
  let file = ":memory:";
  if (dataDir !== ":memory:") {
    mkdirSync(dataDir, { recursive: true });
    file = join(dataDir, "openstrength.sqlite");
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  migrate(db);
  // 0.14: the key is looked up by its hash on every API call.
  db.exec("CREATE INDEX IF NOT EXISTS idx_users_api_key ON users(api_key_hash)");
  return db;
}

interface SourceExercise {
  id: string;
  name: string;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  equipment: string | null;
  category: string;
}

/** Columns added after the first release. NULL for older rows. */
const ADDED_COLUMNS: [table: string, column: string, type: string][] = [
  ["users", "weight_kg", "REAL"],
  ["users", "weight_updated_at", "INTEGER"],
  ["workouts", "effort", "TEXT"],
  ["workouts", "duration_sec", "INTEGER"],
  ["workouts", "weight_kg", "REAL"],
  // 0.5: watch data through Intervals.icu. The key stays on the server and is never sent to the browser.
  ["users", "intervals_key", "TEXT"],
  ["users", "intervals_athlete", "TEXT"],
  ["workouts", "watch_calories", "REAL"],
  ["workouts", "watch_activity_id", "TEXT"],
  ["workouts", "watch_started_at", "INTEGER"],
  // 0.7: heart rate from the same watch activity. Zone times and limits are JSON lists.
  ["workouts", "watch_avg_hr", "REAL"],
  ["workouts", "watch_max_hr", "REAL"],
  ["workouts", "watch_zone_times", "TEXT"],
  ["workouts", "watch_zone_limits", "TEXT"],
  // 0.8: the default target percent of the estimated max (75), the switch for the reps-left question (on), and reps left per set (NULL = not answered).
  ["users", "target_percent", "REAL NOT NULL DEFAULT 75"],
  ["users", "rir_enabled", "INTEGER NOT NULL DEFAULT 1"],
  ["sets", "reps_left", "INTEGER"],
  // 0.10: the warm-up, its own watch activity, the start of the strength part, and the time setting for finding watch data.
  // warmup_state: NULL = no warm-up, 'ask' = not answered yet, 'running' = the stopwatch is going (0.12), 'yes' = there is one.
  ["workouts", "warmup_state", "TEXT"],
  ["workouts", "warmup_type", "TEXT"],
  ["workouts", "warmup_length_sec", "INTEGER"],
  ["workouts", "warmup_started_at", "INTEGER"],
  ["workouts", "warmup_effort", "TEXT"],
  ["workouts", "strength_started_at", "INTEGER"],
  ["workouts", "warmup_watch_calories", "REAL"],
  ["workouts", "warmup_watch_activity_id", "TEXT"],
  ["workouts", "warmup_watch_started_at", "INTEGER"],
  ["workouts", "warmup_watch_length_sec", "INTEGER"],
  ["workouts", "warmup_watch_avg_hr", "REAL"],
  ["workouts", "warmup_watch_max_hr", "REAL"],
  ["workouts", "warmup_watch_zone_times", "TEXT"],
  ["workouts", "warmup_watch_zone_limits", "TEXT"],
  ["users", "watch_window_min", "INTEGER NOT NULL DEFAULT 10"],
  // 0.11: the plan a workout was started from, and per exercise the training goal and the planned sets (a JSON list).
  ["workouts", "plan_id", "INTEGER"],
  ["workout_exercises", "goal", "TEXT"],
  ["workout_exercises", "planned", "TEXT"],
  // 0.12: Swedish instructions (a JSON list) and the "Obs!" note, and the state of a max strength test.
  ["exercises", "instructions_sv", "TEXT"],
  ["exercises", "warning_sv", "TEXT"],
  // 0.15: the language of the account (starting language English), and the original English instructions of an exercise (a JSON list).
  ["users", "language", "TEXT NOT NULL DEFAULT 'en'"],
  ["exercises", "instructions_en", "TEXT"],
  ["workout_exercises", "maxtest", "TEXT"],
  // 0.14: the personal key for the training-minutes API (only a hash is kept, the key itself is shown once), and how several
  // workouts on one day are returned: 'sum' = added together per day, 'each' = every workout on its own.
  ["users", "api_key_hash", "TEXT"],
  ["users", "api_key_created_at", "INTEGER"],
  ["users", "api_mode", "TEXT NOT NULL DEFAULT 'sum'"],
];

function migrate(db: Db): void {
  for (const [table, column, type] of ADDED_COLUMNS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!columns.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

/** Imports the bundled free-exercise-db list once (only when the table is empty). */
export function seedExercises(db: Db, file: string): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM exercises").get() as { n: number };
  if (row.n > 0) return 0;
  const list = JSON.parse(readFileSync(file, "utf8")) as SourceExercise[];
  const ins = db.prepare(
    `INSERT INTO exercises (source_id, name_sv, name_en, primary_muscles, secondary_muscles, equipment, category)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  db.exec("BEGIN");
  try {
    for (const e of list) {
      ins.run(
        e.id,
        translateName(e.name),
        e.name,
        JSON.stringify(e.primaryMuscles),
        JSON.stringify(e.secondaryMuscles),
        e.equipment,
        e.category,
      );
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return list.length;
}
