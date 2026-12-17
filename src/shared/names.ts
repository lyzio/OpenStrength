/** 0.12: the English name is shown next to the Swedish one, for example "Chins (Pullups)". */
export function displayName(sv: string, en: string | null | undefined): string {
  const e = (en ?? "").trim();
  if (!e || sv.toLowerCase().includes(e.toLowerCase())) return sv;
  return `${sv} (${e})`;
}

/**
 * 0.15: the name in the language of the user. Swedish keeps the English name in brackets (0.12); English shows the English
 * (original) name alone. An exercise added by the admin may have no English name, then the Swedish one is shown.
 */
export function displayNameFor(lang: "sv" | "en", sv: string, en: string | null | undefined): string {
  if (lang === "sv") return displayName(sv, en);
  const e = (en ?? "").trim();
  return e || sv;
}
