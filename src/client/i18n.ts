// 0.15: texts in two languages. The Swedish text is the key: tr("Logga in") gives "Log in" in English.
// {name} markers are filled from the second argument: tr("Pass {date}", { date }).
import { DEFAULT_LANG, fill, isLang, type Lang } from "../shared/lang.ts";
import { GOAL_ROWS, type Goal } from "../shared/goals.ts";
import { WARMUP_LABELS, type WarmupType } from "../shared/warmup.ts";
import { EN } from "./en.ts";

const STORE = "os_lang";
let current: Lang = DEFAULT_LANG;
let forced: Lang | null = null;

/** The language last chosen on this device (used by the login page and sent with every request). */
export function storedLang(): Lang {
  try {
    const v = localStorage.getItem(STORE);
    return isLang(v) ? v : DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}
export function setLang(l: Lang): void {
  current = l;
  try {
    localStorage.setItem(STORE, l);
  } catch {
    /* storage may be blocked; the account setting still decides */
  }
  document.documentElement.lang = lang();
}
/** The admin page stays Swedish for now (decided 17 December 2026). */
export function forceLang(l: Lang): void {
  forced = l;
  document.documentElement.lang = l;
}
export const lang = (): Lang => forced ?? current;
export const initLang = (): void => {
  current = storedLang();
  document.documentElement.lang = lang();
};

export function tr(sv: string, params?: Record<string, string | number>): string {
  const text = lang() === "en" ? (EN[sv] ?? sv) : sv;
  return fill(text, params);
}

/** The locale for dates: month names follow the language. Numbers and clock times stay as before (Swedish style). */
export const dateLocale = (): string => (lang() === "en" ? "en-GB" : "sv-SE");

export const warmupLabel = (type: WarmupType): string => tr(WARMUP_LABELS[type]);
export const goalLabel = (goal: Goal): string => tr(GOAL_ROWS[goal].label);
/** English texts that are missing for a Swedish text, for the test. */
export const hasEnglish = (sv: string): boolean => Object.hasOwn(EN, sv);
