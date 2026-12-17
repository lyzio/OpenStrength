/**
 * 0.15: the two languages of the app. Swedish is what the texts in the code are written in; English is the translation.
 * The starting language for every account is English (decided by the project manager, 17 December 2026).
 */
export const LANGS = ["sv", "en"] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = "en";
export const isLang = (v: unknown): v is Lang => typeof v === "string" && (LANGS as readonly string[]).includes(v);

/** Fills in {name} markers in a text. */
export function fill(text: string, params?: Record<string, string | number>): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(params, k) ? String(params[k]) : m));
}
