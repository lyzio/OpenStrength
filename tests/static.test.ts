import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb } from "../src/server/db.ts";
import { createApp } from "../src/server/app.ts";

// 0.8.1: the app's files must never be used from the phone's cache without asking the server first.
let server: Server;
let base = "";
let dir = "";

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "os-static-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>app</title>");
  writeFileSync(join(dir, "main.js"), "console.log('version one');");
  writeFileSync(join(dir, "styles.css"), "body{margin:0}");
  server = createApp(openDb(":memory:"), {
    port: 0,
    dataDir: ":memory:",
    adminPassword: "correct-horse",
    secureCookies: false,
    clientDir: dir,
    sourceUrl: "https://example.org/source",
    apiLimitPerHour: 0,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

test("every app file is sent with no-cache and a version tag", async () => {
  for (const path of ["/", "/main.js", "/styles.css", "/admin"]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("cache-control"), "no-cache", path); // not "max-age=3600" as before 0.8.1
    assert.match(res.headers.get("etag") ?? "", /^"[A-Za-z0-9_-]{20,}"$/, path);
  }
});

test("an unchanged file is answered with 304 and no body", async () => {
  const first = await fetch(base + "/main.js");
  const etag = first.headers.get("etag")!;
  assert.equal(await first.text(), "console.log('version one');");
  const again = await fetch(base + "/main.js", { headers: { "If-None-Match": etag } });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), "");
  assert.equal(again.headers.get("etag"), etag);
  assert.equal(again.headers.get("cache-control"), "no-cache");
  // A weak tag and a list of tags work too
  assert.equal((await fetch(base + "/main.js", { headers: { "If-None-Match": `W/${etag}` } })).status, 304);
  assert.equal((await fetch(base + "/main.js", { headers: { "If-None-Match": `"other", ${etag}` } })).status, 304);
});

test("a changed file gets a new tag and is sent in full at once", async () => {
  const before = (await fetch(base + "/styles.css")).headers.get("etag")!;
  writeFileSync(join(dir, "styles.css"), "body{margin:1px}"); // an update
  const res = await fetch(base + "/styles.css", { headers: { "If-None-Match": before } });
  assert.equal(res.status, 200); // the old tag no longer matches: the new file is downloaded
  assert.equal(await res.text(), "body{margin:1px}");
  assert.notEqual(res.headers.get("etag"), before);
});

test("a wrong tag, and files with different content, never get 304", async () => {
  assert.equal((await fetch(base + "/main.js", { headers: { "If-None-Match": '"nope"' } })).status, 200);
  const css = (await fetch(base + "/styles.css")).headers.get("etag");
  const js = (await fetch(base + "/main.js")).headers.get("etag");
  assert.notEqual(css, js);
  assert.equal((await fetch(base + "/main.js", { headers: { "If-None-Match": css! } })).status, 200);
});

test("data calls stay uncached", async () => {
  const res = await fetch(base + "/api/me");
  assert.equal(res.headers.get("cache-control"), "no-store");
});
