import { existsSync, readFileSync } from "node:fs";
import type { Db } from "./db.ts";
import { translateName } from "./translate.ts";

interface Translation {
  name_sv: string;
  instructions_sv: string[];
  warning_sv?: string;
}

/**
 * 0.12: Swedish names and instructions for the imported exercises. Runs at every start, so existing servers get them too.
 * A name is only replaced while it is still the automatic word-by-word one, so names changed by the admin are kept.
 */
export function applyTranslations(db: Db, file: string): number {
  if (!existsSync(file)) return 0;
  const all = JSON.parse(readFileSync(file, "utf8")) as Record<string, Translation>;
  const rows = db.prepare("SELECT id, source_id, name_sv, name_en FROM exercises WHERE source_id IS NOT NULL").all() as {
    id: number;
    source_id: string;
    name_sv: string;
    name_en: string;
  }[];
  const text = db.prepare("UPDATE exercises SET instructions_sv = ?, warning_sv = ? WHERE id = ?");
  const name = db.prepare("UPDATE exercises SET name_sv = ? WHERE id = ?");
  let renamed = 0;
  db.exec("BEGIN");
  try {
    for (const r of rows) {
      const t = all[r.source_id];
      if (!t) continue;
      text.run(t.instructions_sv.length ? JSON.stringify(t.instructions_sv) : null, t.warning_sv ?? null, r.id);
      if (r.name_sv !== t.name_sv && r.name_sv === translateName(r.name_en)) {
        name.run(t.name_sv, r.id);
        renamed += 1;
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return renamed;
}
