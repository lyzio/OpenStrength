import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, normalize } from "node:path";

const dir = "./site";
const svPages = readdirSync(dir).filter((f) => f.endsWith(".html"));
const enPages = readdirSync(join(dir, "en")).filter((f) => f.endsWith(".html")).map((f) => `en/${f}`);
const pages = [...svPages, ...enPages];
const read = (f: string) => readFileSync(join(dir, f), "utf8");
// Swedish page and its English counterpart
const PAIRS: Record<string, string> = { "index.html": "en/index.html", "installation.html": "en/installation.html", "anvandarguide.html": "en/userguide.html", "adminguide.html": "en/adminguide.html" };

test("the site has the expected pages in Swedish and English", () => {
  assert.deepEqual([...svPages].sort(), ["adminguide.html", "anvandarguide.html", "index.html", "installation.html"]);
  assert.deepEqual([...enPages].sort(), ["en/adminguide.html", "en/index.html", "en/installation.html", "en/userguide.html"]);
  for (const f of svPages) {
    const html = read(f);
    assert.match(html, /<html lang="sv">/, f);
    assert.match(html, /<title>[^<]+ – OpenStrength<\/title>/, f);
    assert.equal((html.match(/<h1[ >]/g) ?? []).length, 1, `${f} has one h1`);
  }
  for (const f of enPages) {
    const html = read(f);
    assert.match(html, /<html lang="en">/, f);
    assert.match(html, /<title>[^<]+ – OpenStrength<\/title>/, f);
    assert.equal((html.match(/<h1[ >]/g) ?? []).length, 1, `${f} has one h1`);
    assert.doesNotMatch(html.replace(/<[^>]*lang="sv"[^>]*>[^<]*<\/a>/g, "").replace(/<em>[^<]*<\/em>/g, ""), /[åäöÅÄÖ]/, `${f} has Swedish letters outside the quoted admin names`);
  }
});

test("every page has a language link that points at its counterpart, and the counterpart points back", () => {
  for (const [sv, en] of Object.entries(PAIRS)) {
    assert.ok(existsSync(join(dir, en)), `${en} exists`);
    const a = read(sv), b = read(en);
    assert.match(a, new RegExp(`<a href="${en}" lang="en" hreflang="en">English</a>`), `${sv} links to ${en}`);
    assert.match(a, new RegExp(`<a href="${sv}" lang="sv" hreflang="sv" aria-current="true">Svenska</a>`), `${sv} marks Swedish as current`);
    assert.match(b, new RegExp(`<a href="../${sv}" lang="sv" hreflang="sv">Svenska</a>`), `${en} links to ${sv}`);
    assert.match(b, new RegExp(`<a href="${en.replace("en/", "")}" lang="en" hreflang="en" aria-current="true">English</a>`), `${en} marks English as current`);
  }
});

test("the English pages have the same sections as the Swedish ones", () => {
  const count = (f: string) => (read(f).match(/<h2[ >]/g) ?? []).length;
  for (const [sv, en] of Object.entries(PAIRS)) {
    // the Swedish user guide has one extra bullet, not a section: sections should match
    assert.equal(count(en), count(sv), `${en} has as many sections as ${sv}`);
  }
});

test("every link inside the site points at a page or a heading that exists", () => {
  const ids = new Map(pages.map((f) => [f, new Set([...read(f).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))]));
  for (const f of pages) {
    for (const m of read(f).matchAll(/<a [^>]*href="([^"]+)"/g)) {
      const href = m[1];
      if (/^https?:\/\//.test(href)) continue;
      const [file, anchor] = href.split("#");
      const folder = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
      const target = file === "" ? f : normalize(join(folder, file));
      assert.ok(existsSync(join(dir, target)), `${f}: ${href} points at a missing file`);
      if (anchor) assert.ok(ids.get(target)?.has(anchor), `${f}: ${href} points at a missing heading`);
    }
  }
  assert.ok(existsSync(join(dir, "style.css")));
});

test("no personal details in the public site, the README or the deploy files", () => {
  // The repository and the site are public: no server paths, scripts or private addresses.
  const forbidden = [/podman-files/i, /container-data/i, /update-containers/i, /indistractable/i, /\/home\/[a-z]/i, /@(gmail|hotmail|outlook)\./i];
  const files = [...pages.map((f) => join(dir, f)), "README.md", "deploy/README.md", "deploy/.env.example", "deploy/example.Caddyfile", "deploy/openstrength-compose.yaml"];
  for (const f of files) for (const re of forbidden) assert.doesNotMatch(readFileSync(f, "utf8"), re, `${f} matches ${re}`);
});

test("the licence is AGPL-3.0-or-later everywhere it is named", () => {
  assert.match(readFileSync("LICENSE", "utf8"), /^GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3, 19 November 2007/);
  assert.equal(JSON.parse(readFileSync("package.json", "utf8")).license, "AGPL-3.0-or-later");
  assert.match(readFileSync("README.md", "utf8"), /AGPL-3\.0-or-later/);
  assert.doesNotMatch(readFileSync("LICENSE", "utf8"), /MIT License/);
  assert.match(readFileSync(join(dir, "index.html"), "utf8"), /AGPL-3\.0-or-later/);
});

test("the training-minutes API and its call limit are described where users and admins look", () => {
  const guide = read("anvandarguide.html");
  assert.match(guide, /\/api\/v1\/minutes/);
  assert.match(guide, /Authorization: Bearer/);
  assert.match(guide, /id="api"/);
  assert.match(read("installation.html"), /API_LIMIT_PER_HOUR/);
  assert.match(read("adminguide.html"), /API_LIMIT_PER_HOUR/);
  const en = read("en/userguide.html");
  assert.match(en, /\/api\/v1\/minutes/);
  assert.match(en, /Authorization: Bearer/);
  assert.match(en, /id="api"/);
  assert.match(read("en/installation.html"), /API_LIMIT_PER_HOUR/);
  assert.match(read("en/adminguide.html"), /API_LIMIT_PER_HOUR/);
  assert.match(readFileSync("README.md", "utf8"), /API_LIMIT_PER_HOUR/);
  assert.match(readFileSync("deploy/.env.example", "utf8"), /API_LIMIT_PER_HOUR/);
});
