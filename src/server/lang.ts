import { DEFAULT_LANG, isLang, type Lang } from "../shared/lang.ts";
import type { Db } from "./db.ts";

/** 0.15: the language saved on the account. */
export function userLang(db: Db, userId: number): Lang {
  const row = db.prepare("SELECT language FROM users WHERE id = ?").get(userId) as { language: string } | undefined;
  return row && isLang(row.language) ? row.language : DEFAULT_LANG;
}

/** The language of a device that is not logged in: the X-Language header, else English. */
export function headerLang(value: string | string[] | undefined): Lang {
  const v = Array.isArray(value) ? value[0] : value;
  return isLang(v) ? v : DEFAULT_LANG;
}
