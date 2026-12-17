import { loadConfig } from "./config.ts";
import { openDb, seedExercises } from "./db.ts";
import { createApp } from "./app.ts";
import { applyEnglishInstructions, applyTranslations } from "./translations.ts";
import { purgeExpiredSessions } from "./auth.ts";

const config = loadConfig();
const db = openDb(config.dataDir);
const seeded = seedExercises(db, process.env.EXERCISES_FILE ?? "./data/exercises.json");
if (seeded) console.log(`Imported ${seeded} exercises.`);
const renamed = applyTranslations(db, process.env.TRANSLATIONS_FILE ?? "./data/translations-sv.json");
if (renamed) console.log(`Gave ${renamed} exercises their Swedish names.`);
applyEnglishInstructions(db, process.env.EXERCISES_FILE ?? "./data/exercises.json");

purgeExpiredSessions(db, Math.floor(Date.now() / 1000));
setInterval(() => purgeExpiredSessions(db, Math.floor(Date.now() / 1000)), 3600_000).unref();

const server = createApp(db, config);
server.listen(config.port, "0.0.0.0", () => console.log(`OpenStrength listening on :${config.port}`));

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
