import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/server/db.ts";
import * as auth from "../src/server/auth.ts";

const mkUser = (db: ReturnType<typeof openDb>, name = "testuser", pin = "123456") =>
  db.prepare("INSERT INTO users (username, pin_hash, created_at) VALUES (?, ?, 0)").run(name, auth.hashPin(pin));

test("PIN is hashed, not stored in clear, and verifies", () => {
  const h = auth.hashPin("123456");
  assert.ok(!h.includes("123456"));
  assert.ok(auth.verifyPin("123456", h));
  assert.ok(!auth.verifyPin("654321", h));
});

test("PIN and username validation", () => {
  assert.ok(auth.isValidPin("000123"));
  for (const bad of ["12345", "1234567", "12345a", "", 123456]) assert.ok(!auth.isValidPin(bad));
  assert.ok(auth.isValidUsername("Åsa.k"));
  assert.ok(!auth.isValidUsername("a"));
  assert.ok(!auth.isValidUsername("with space"));
});

test("login succeeds with right PIN, username is case-insensitive", () => {
  const db = openDb(":memory:");
  mkUser(db);
  const r = auth.attemptLogin(db, "TESTUSER", "123456", 1000);
  assert.equal(r.ok, true);
});

test("account locks after 5 wrong attempts, even for the right PIN, then unlocks", () => {
  const db = openDb(":memory:");
  mkUser(db);
  for (let i = 0; i < 4; i++) {
    const r = auth.attemptLogin(db, "testuser", "000000", 1000);
    assert.deepEqual(r, { ok: false, reason: "invalid" });
  }
  const fifth = auth.attemptLogin(db, "testuser", "000000", 1000);
  assert.equal(fifth.ok === false && fifth.reason, "locked");
  const during = auth.attemptLogin(db, "testuser", "123456", 1100);
  assert.equal(during.ok === false && during.reason, "locked");
  const after = auth.attemptLogin(db, "testuser", "123456", 1000 + auth.LOCK_SECONDS + 1);
  assert.equal(after.ok, true);
});

test("unknown and deactivated users get the generic error", () => {
  const db = openDb(":memory:");
  mkUser(db);
  db.prepare("UPDATE users SET active = 0").run();
  assert.deepEqual(auth.attemptLogin(db, "testuser", "123456", 1), { ok: false, reason: "invalid" });
  assert.deepEqual(auth.attemptLogin(db, "nobody", "123456", 1), { ok: false, reason: "invalid" });
});

test("sessions expire and can be destroyed", () => {
  const db = openDb(":memory:");
  mkUser(db);
  const t = auth.createSession(db, "user", 1, 100);
  assert.ok(auth.lookupSession(db, t, "user", 101));
  assert.equal(auth.lookupSession(db, t, "admin", 101), null);
  assert.equal(auth.lookupSession(db, t, "user", 100 + auth.USER_SESSION_SECONDS), null);
  auth.destroySession(db, t);
  assert.equal(auth.lookupSession(db, t, "user", 101), null);
});

test("admin limiter locks after 5 failures", () => {
  const l = new auth.AdminLimiter();
  for (let i = 0; i < 5; i++) l.fail(10);
  assert.ok(l.check(11) > 0);
  assert.equal(l.check(10 + auth.LOCK_SECONDS), 0);
});
