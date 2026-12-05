import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import type { Db } from "./db.ts";

export const MAX_ATTEMPTS = 5;
export const LOCK_SECONDS = 5 * 60;
export const USER_SESSION_SECONDS = 30 * 24 * 3600;
export const ADMIN_SESSION_SECONDS = 8 * 3600;

const PIN_RE = /^\d{6}$/;
const USERNAME_RE = /^[\p{L}\p{N}_.-]{2,32}$/u;

export const isValidPin = (pin: unknown): pin is string => typeof pin === "string" && PIN_RE.test(pin);
export const isValidUsername = (u: unknown): u is string => typeof u === "string" && USERNAME_RE.test(u);

export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(pin, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

const DUMMY_HASH = hashPin("000000");

export interface UserRow {
  id: number;
  username: string;
  pin_hash: string;
  role: string;
  active: number;
  failed_attempts: number;
  locked_until: number;
}

export type LoginResult =
  | { ok: true; user: { id: number; username: string } }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "locked"; retryAfter: number };

export function attemptLogin(db: Db, username: string, pin: string, now: number): LoginResult {
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username) as UserRow | undefined;
  if (!user || !user.active) {
    verifyPin(pin, DUMMY_HASH); // keep timing similar for unknown users
    return { ok: false, reason: "invalid" };
  }
  if (user.locked_until > now) {
    return { ok: false, reason: "locked", retryAfter: user.locked_until - now };
  }
  if (isValidPin(pin) && verifyPin(pin, user.pin_hash)) {
    db.prepare("UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE id = ?").run(user.id);
    return { ok: true, user: { id: user.id, username: user.username } };
  }
  const attempts = user.failed_attempts + 1;
  if (attempts >= MAX_ATTEMPTS) {
    db.prepare("UPDATE users SET failed_attempts = 0, locked_until = ? WHERE id = ?").run(now + LOCK_SECONDS, user.id);
    return { ok: false, reason: "locked", retryAfter: LOCK_SECONDS };
  }
  db.prepare("UPDATE users SET failed_attempts = ? WHERE id = ?").run(attempts, user.id);
  return { ok: false, reason: "invalid" };
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export function createSession(db: Db, kind: "user" | "admin", userId: number | null, now: number): string {
  const token = randomBytes(32).toString("hex");
  const ttl = kind === "admin" ? ADMIN_SESSION_SECONDS : USER_SESSION_SECONDS;
  db.prepare("INSERT INTO sessions (token_hash, kind, user_id, expires_at) VALUES (?, ?, ?, ?)").run(
    sha(token),
    kind,
    userId,
    now + ttl,
  );
  return token;
}

export function lookupSession(
  db: Db,
  token: string | undefined,
  kind: "user" | "admin",
  now: number,
): { userId: number | null } | null {
  if (!token) return null;
  const row = db.prepare("SELECT user_id, expires_at, kind FROM sessions WHERE token_hash = ?").get(sha(token)) as
    | { user_id: number | null; expires_at: number; kind: string }
    | undefined;
  if (!row || row.kind !== kind || row.expires_at <= now) return null;
  return { userId: row.user_id };
}

export function destroySession(db: Db, token: string | undefined): void {
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha(token));
}

export function purgeExpiredSessions(db: Db, now: number): void {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
}

/** Global limiter for the single admin password (5 wrong tries -> 5 minute lock). */
export class AdminLimiter {
  private failures = 0;
  private lockedUntil = 0;
  check(now: number): number {
    return this.lockedUntil > now ? this.lockedUntil - now : 0;
  }
  fail(now: number): void {
    this.failures += 1;
    if (this.failures >= MAX_ATTEMPTS) {
      this.failures = 0;
      this.lockedUntil = now + LOCK_SECONDS;
    }
  }
  succeed(): void {
    this.failures = 0;
  }
}

export function passwordMatches(input: string, expected: string): boolean {
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
