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

test("the call limit of the training-minutes API is off by default and must be a whole number", () => {
  assert.equal(loadConfig(base).apiLimitPerHour, 0);
  assert.equal(loadConfig({ ...base, API_LIMIT_PER_HOUR: "" }).apiLimitPerHour, 0);
  assert.equal(loadConfig({ ...base, API_LIMIT_PER_HOUR: " 60 " }).apiLimitPerHour, 60);
  assert.equal(loadConfig({ ...base, API_LIMIT_PER_HOUR: "0" }).apiLimitPerHour, 0);
  for (const bad of ["-1", "1.5", "abc", "10 per hour", "1e3"]) {
    assert.throws(() => loadConfig({ ...base, API_LIMIT_PER_HOUR: bad }), /API_LIMIT_PER_HOUR/);
  }
});
