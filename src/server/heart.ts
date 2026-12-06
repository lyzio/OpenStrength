import type { Effort } from "../shared/calories.ts";

/**
 * Heart rate from the watch (0.7). Read from the same Intervals.icu activity as the watch calories.
 * Pure functions only: what is read from an activity, and how an effort level is suggested from it.
 */

export interface Heart {
  /** Average and highest heart rate in beats per minute, or null when the activity has none. */
  avgBpm: number | null;
  maxBpm: number | null;
  /** Seconds spent in each heart rate zone (zone 1 first), or null when the activity has no zone times. */
  zoneSeconds: number[] | null;
  /** Upper limit of each zone in beats per minute (same order), or null. Comes from the Intervals.icu settings. */
  zoneLimits: number[] | null;
}

/** Heart rates outside this range are not real readings. */
const MIN_BPM = 30;
const MAX_BPM = 250;
const MAX_ZONES = 10;

const bpm = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= MIN_BPM && v <= MAX_BPM ? v : null;

const list = (v: unknown, valid: (n: number) => boolean): number[] | null => {
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_ZONES) return null;
  return v.every((n) => typeof n === "number" && Number.isFinite(n) && valid(n)) ? (v as number[]) : null;
};

/** The heart rate numbers of one Intervals.icu activity. Null when it has none of them. */
export function parseHeart(a: {
  average_heartrate?: unknown;
  max_heartrate?: unknown;
  icu_hr_zone_times?: unknown;
  icu_hr_zones?: unknown;
}): Heart | null {
  const times = list(a.icu_hr_zone_times, (n) => n >= 0);
  const zoneSeconds = times && times.some((n) => n > 0) ? times : null;
  const limits = zoneSeconds ? list(a.icu_hr_zones, (n) => n >= MIN_BPM && n <= MAX_BPM) : null;
  const heart: Heart = {
    avgBpm: bpm(a.average_heartrate),
    maxBpm: bpm(a.max_heartrate),
    zoneSeconds,
    // The limits are only useful when there is one per zone.
    zoneLimits: limits && zoneSeconds && limits.length === zoneSeconds.length ? limits : null,
  };
  return heart.avgBpm === null && heart.maxBpm === null && heart.zoneSeconds === null ? null : heart;
}

/** Share of the heart rate time that was spent in zone 2 or above, 0 to 1. Null without usable zone times. */
export function shareAboveZone1(zoneSeconds: number[] | null): number | null {
  if (!zoneSeconds || zoneSeconds.length < 2) return null;
  const total = zoneSeconds.reduce((s, n) => s + n, 0);
  if (!(total > 0)) return null;
  return (total - zoneSeconds[0]) / total;
}

/**
 * Suggested effort level (decided 6 December 2026): the share of the heart rate time in zone 2 or above.
 * Under 10 % light, 10 to under 30 % normal, 30 to under 60 % hard, 60 % or more very hard.
 * A starting guess: weight training gives low heart rates, so the limits are expected to change.
 */
export function suggestEffort(share: number | null): Effort | null {
  if (share === null) return null;
  if (share < 0.1) return "light";
  if (share < 0.3) return "normal";
  if (share < 0.6) return "hard";
  return "veryHard";
}

/** What the browser gets. Zones are paired with their limits so the page does not have to line them up. */
export interface HeartOut {
  avgBpm: number | null;
  maxBpm: number | null;
  zones: { seconds: number; limitBpm: number | null }[] | null;
}

export const heartOut = (h: Heart): HeartOut => ({
  avgBpm: h.avgBpm,
  maxBpm: h.maxBpm,
  zones: h.zoneSeconds ? h.zoneSeconds.map((seconds, i) => ({ seconds, limitBpm: h.zoneLimits ? h.zoneLimits[i] : null })) : null,
});

// ---------- saved with the workout ----------
export interface HeartRow {
  watch_avg_hr: number | null;
  watch_max_hr: number | null;
  watch_zone_times: string | null;
  watch_zone_limits: string | null;
}

export const heartToRow = (h: Heart | null): HeartRow => ({
  watch_avg_hr: h?.avgBpm ?? null,
  watch_max_hr: h?.maxBpm ?? null,
  watch_zone_times: h?.zoneSeconds ? JSON.stringify(h.zoneSeconds) : null,
  watch_zone_limits: h?.zoneLimits ? JSON.stringify(h.zoneLimits) : null,
});

/** Reads a saved row back. The same checks as for a fresh activity, in case the row was changed by hand. */
export const heartFromRow = (r: HeartRow): Heart | null => {
  const parse = (s: string | null): unknown => {
    try {
      return s === null ? null : JSON.parse(s);
    } catch {
      return null;
    }
  };
  return parseHeart({
    average_heartrate: r.watch_avg_hr,
    max_heartrate: r.watch_max_hr,
    icu_hr_zone_times: parse(r.watch_zone_times),
    icu_hr_zones: parse(r.watch_zone_limits),
  });
};
