/** MET values from the Compendium of Physical Activities. "light" is borrowed from light calisthenics. */
export const MET = { light: 2.8, normal: 3.5, hard: 5.0, veryHard: 6.0 } as const;
export type Effort = keyof typeof MET;
export const isEffort = (v: unknown): v is Effort => typeof v === "string" && Object.hasOwn(MET, v);

/** A workout open longer than this asks how long the user actually trained. */
export const ASK_DURATION_AFTER_SECONDS = 3 * 3600;

/** Rough estimate: effort (MET) x body weight x hours. */
export const kcal = (effort: Effort, weightKg: number, seconds: number): number => (MET[effort] * weightKg * seconds) / 3600;
