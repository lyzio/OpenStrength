/** 0.12: the English name is shown next to the Swedish one, for example "Chins (Pullups)". */
export function displayName(sv: string, en: string | null | undefined): string {
  const e = (en ?? "").trim();
  if (!e || sv.toLowerCase().includes(e.toLowerCase())) return sv;
  return `${sv} (${e})`;
}
