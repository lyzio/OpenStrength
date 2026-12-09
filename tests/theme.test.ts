import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";

// 0.9: the "Claret & Ink" theme. Fonts are served by the app and the site themselves.
const app = readFileSync("src/client/styles.css", "utf8");
const site = readFileSync("site/style.css", "utf8");

test("every font named in the styles exists, and nothing is fetched from elsewhere", () => {
  for (const [css, root] of [[app, "src/client"], [site, "site"]]) {
    const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
    assert.equal(urls.length, 4);
    for (const url of urls) assert.ok(existsSync(`${root}/${url.replace(/^\//, "")}`), url);
    assert.doesNotMatch(css, /https?:\/\//);
  }
});

test("the app and the site have the same font files", () => {
  for (const f of readdirSync("src/client/fonts")) assert.deepEqual(readFileSync(`site/fonts/${f}`), readFileSync(`src/client/fonts/${f}`), f);
});

test("text and buttons have enough contrast in light and dark", () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const themes = [...app.matchAll(/\{(--bg:[^}]+)\}/g)].map((m) => Object.fromEntries(m[1].split(";").map((d) => d.split(":"))));
  assert.equal(themes.length, 3);
  assert.deepEqual(themes[1], themes[2]); // the two dark blocks stay in step
  for (const t of themes) {
    for (const fg of ["--text", "--muted", "--danger", "--acc"])
      for (const bg of ["--bg", "--card", "--sunken"]) assert.ok(ratio(t[fg], t[bg]) >= 4.5, `${fg} on ${bg}: ${ratio(t[fg], t[bg]).toFixed(2)}`);
    assert.ok(ratio(t["--fill-text"], t["--fill"]) >= 4.5, "button text");
  }
});
