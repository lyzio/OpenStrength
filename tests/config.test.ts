import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SOURCE_URL, loadConfig } from "../src/server/config.ts";

const base = { ADMIN_PASSWORD: "long-enough-password" };

test("the source code link defaults to the upstream repository and can be changed", () => {
  assert.equal(loadConfig(base).sourceUrl, DEFAULT_SOURCE_URL);
  assert.equal(loadConfig({ ...base, SOURCE_URL: "  " }).sourceUrl, DEFAULT_SOURCE_URL);
  assert.equal(loadConfig({ ...base, SOURCE_URL: " https://example.org/my-fork " }).sourceUrl, "https://example.org/my-fork");
  for (const bad of ["javascript:alert(1)", "example.org/fork", "ftp://x", "https://a b"]) {
    assert.throws(() => loadConfig({ ...base, SOURCE_URL: bad }), /SOURCE_URL/);
  }
});
