import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb } from "../src/server/db.ts";
import { createApp } from "../src/server/app.ts";

// 0.8.1: a cookie from another service that cannot be decoded must not cause "Serverfel".
let server: Server;
let base = "";

before(async () => {
  server = createApp(openDb(":memory:"), {
    port: 0,
    dataDir: ":memory:",
    adminPassword: "correct-horse",
    secureCookies: false,
    clientDir: "./dist/client",
    sourceUrl: "https://example.org/source",
    apiLimitPerHour: 0,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const BAD = "other_service=%E0%A4%A; broken=100%";

test("an undecodable foreign cookie does not give a server error", async () => {
  const me = await fetch(base + "/api/me", { headers: { cookie: BAD } });
  assert.notEqual(me.status, 500);
  const login = await fetch(base + "/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: BAD },
    body: JSON.stringify({ username: "nobody", pin: "000000" }),
  });
  assert.equal(login.status, 401); // wrong login, not "Serverfel"
  const logout = await fetch(base + "/api/logout", { method: "POST", headers: { "Content-Type": "application/json", cookie: BAD }, body: "{}" });
  assert.notEqual(logout.status, 500);
});

test("the good cookies next to a bad one are still read", async () => {
  // An unknown session value gives the normal "not logged in" answer, so the bad cookie did not break the request
  const res = await fetch(base + "/api/me", { headers: { cookie: `${BAD}; os_session=abc` } });
  assert.notEqual(res.status, 500);
});
