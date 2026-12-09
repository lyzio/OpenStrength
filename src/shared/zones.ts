/**
 * Heart rate zones to show (0.8.1): only the zones that were used, meaning zones with time above 0:00.
 * An unused zone is left out everywhere, also between two used zones. Each zone keeps its own number (1 is the first).
 */
export function usedZones<T extends { seconds: number }>(zones: T[]): { zone: T; number: number }[] {
  return zones.map((zone, i) => ({ zone, number: i + 1 })).filter(({ zone }) => zone.seconds > 0);
}
