// 0.15: every text in the code has an English version, and the {markers} match. Texts are found in the source code itself,
// so a new text without a translation fails here (instead of showing Swedish in English mode).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { EN } from "../src/client/en.ts";
import { hasEnglish, tr } from "../src/client/i18n.ts";
import { fill } from "../src/shared/lang.ts";
import { GOAL_ROWS } from "../src/shared/goals.ts";
import { WARMUP_LABELS } from "../src/shared/warmup.ts";
import { MESSAGES_EN, WHAT_EN, translateMessage } from "../src/server/messages.ts";

const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
const walk = (n: ts.Node, f: (n: ts.Node) => void) => {
  f(n);
  ts.forEachChild(n, (c) => walk(c, f));
};
const markers = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

// ---------- client ----------
const CLIENT = ["main", "plans", "rest", "body"].map((f) => `src/client/${f}.ts`);
/** Texts that are not written as tr("...") in the code but are looked up by name: the labels in the shared files and the two sides of the body. */
const LOOKED_UP = [...Object.values(WARMUP_LABELS), ...Object.values(GOAL_ROWS).map((g) => g.label), "Framsida", "Baksida"];

function clientKeys(): { key: string; file: string; line: number }[] {
  const out: { key: string; file: string; line: number }[] = [];
  for (const file of CLIENT) {
    const sf = parse(file);
    walk(sf, (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "tr" && n.arguments.length) {
        const a = n.arguments[0];
        if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) {
          out.push({ key: a.text, file, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1 });
        } else if (!(file.endsWith("body.ts") && a.getText() === "label")) {
          assert.fail(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}: tr() needs a plain text, found ${a.getText()}`);
        }
      }
    });
  }
  return out;
}

test("client: every tr(\"...\") text in the code has an English text", () => {
  const missing = clientKeys().filter((k) => !hasEnglish(k.key));
  assert.deepEqual(missing.map((m) => `${m.file}:${m.line} ${m.key}`), []);
  assert.ok(clientKeys().length > 250, "the scan found the texts");
});

test("client: the labels that are looked up by name have an English text", () => {
  assert.deepEqual(LOOKED_UP.filter((k) => !hasEnglish(k)), []);
});

test("client: the English catalog holds no text that the code does not use", () => {
  const used = new Set([...clientKeys().map((k) => k.key), ...LOOKED_UP]);
  assert.deepEqual(Object.keys(EN).filter((k) => !used.has(k)), []);
});

test("client: each English text has the same {markers} as the Swedish one, and none is empty", () => {
  for (const [sv, en] of Object.entries(EN)) {
    assert.notEqual(en.trim(), "", sv);
    assert.deepEqual(markers(en), markers(sv), `markers differ: ${sv}`);
  }
});

test("client: the English texts are not Swedish by mistake (no å, ä or ö) and differ from the Swedish ones unless they are the same word", () => {
  const same = new Set(["OpenStrength", "Normal", "Kg", "Reps", "+ Set", "s", "{n} min", "{reps} reps: {goal}", "i123456", "{n} reps", "1 rep", "Start {time}", "{name}, set {n}", "Set"]);
  for (const [sv, en] of Object.entries(EN)) {
    assert.doesNotMatch(en, /[åäöÅÄÖ]/, `Swedish letters in: ${en}`);
    if (!same.has(sv)) assert.notEqual(en, sv, `not translated: ${sv}`);
  }
});

test("client: tr fills in the {markers}; a text without an English version is shown as it is", () => {
  assert.equal(fill("Hi {name}", { name: "Anna" }), "Hi Anna");
  assert.equal(fill("{a} and {b}", { a: 1 }), "1 and {b}");
  assert.equal(hasEnglish("Det här finns inte"), false);
  assert.equal(tr("Det här finns inte"), "Det här finns inte"); // the device starts in English; unknown texts stay as written
  assert.equal(tr("Hej {name}", { name: "Anna" }), "Hi Anna");
});

test("client: the admin part of main.ts has no tr() (the admin page stays Swedish for now)", () => {
  const src = readFileSync("src/client/main.ts", "utf8");
  const admin = src.slice(src.indexOf("// Admin app"));
  assert.ok(admin.length > 1000);
  // The theme button is shared with the user pages and the only translated text on the admin page.
  assert.deepEqual([...admin.matchAll(/\btr\("([^"]+)"/g)].map((m) => m[1]), []);
});

// ---------- server ----------
const SERVER_FILES = readdirSync("src/server").filter((f) => f.endsWith(".ts")).map((f) => `src/server/${f}`);

/** The text of a string or template literal, with every ${...} replaced by a number (to test the patterns). */
const sample = (a: ts.Expression): string | null => {
  if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) return a.text;
  if (ts.isTemplateExpression(a)) return a.head.text + a.templateSpans.map((s) => "5" + s.literal.text).join("");
  return null;
};

test("server: every message of an HttpError, an IntervalsError and the minutes API has an English text", () => {
  const found: { where: string; text: string; dynamic: boolean }[] = [];
  for (const file of SERVER_FILES) {
    const sf = parse(file);
    walk(sf, (n) => {
      const line = () => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && ["HttpError", "IntervalsError"].includes(n.expression.text) && n.arguments?.length) {
        if (n.expression.text === "HttpError" && file.endsWith("app.ts") && sf.getLineAndCharacterOfPosition(n.getStart()).line < 45) return; // the class itself
        const a = n.arguments[n.expression.text === "HttpError" ? 1 : 1];
        const text = a && sample(a);
        if (text !== null && text !== undefined) found.push({ where: line(), text, dynamic: ts.isTemplateExpression(a) });
      }
      // minutes.ts answers with { ok: false, error: "..." }
      if (file.endsWith("minutes.ts") && ts.isPropertyAssignment(n) && n.name.getText() === "error" && n.initializer && sample(n.initializer) !== null) {
        found.push({ where: line(), text: sample(n.initializer)!, dynamic: false });
      }
    });
  }
  assert.ok(found.length > 60, `the scan found the messages (${found.length})`);
  const missing = found.filter((f) => translateMessage(f.text, "en") === f.text);
  assert.deepEqual(missing.map((m) => `${m.where} ${m.text}`), []);
});

test("server: every label in \"Ogiltigt värde: <label>\" has an English text", () => {
  const labels = new Set<string>();
  for (const file of SERVER_FILES) {
    const sf = parse(file);
    // The helpers with a `what` parameter (int, num, str, record, list, ...): the last argument of every call is the label.
    const helpers = new Set<string>();
    walk(sf, (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
        if (n.initializer.parameters.some((p) => p.name.getText() === "what")) helpers.add(n.name.text);
      }
      if (ts.isFunctionDeclaration(n) && n.name && n.parameters.some((p) => p.name.getText() === "what")) helpers.add(n.name.text);
    });
    walk(sf, (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && helpers.has(n.expression.text)) {
        const last = n.arguments[n.arguments.length - 1];
        if (last && ts.isStringLiteral(last)) labels.add(last.text);
      }
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
        const m = /^Ogiltigt värde: (.+)$/.exec(n.text);
        if (m) labels.add(m[1]);
      }
    });
  }
  assert.ok(labels.size > 15, `the scan found the labels (${labels.size})`);
  assert.deepEqual([...labels].filter((l) => !(l in WHAT_EN)), []);
});

test("server: the English messages are English (no å, ä, ö) and the patterns fill in the numbers", () => {
  for (const [sv, en] of Object.entries(MESSAGES_EN)) {
    assert.doesNotMatch(en, /[åäöÅÄÖ]/, en);
    assert.notEqual(en, sv);
  }
  // A few labels are the same word in both languages ("period", "reps", "kg").
  for (const en of Object.values(WHAT_EN)) assert.doesNotMatch(en, /[åäöÅÄÖ]/, en);
  assert.equal(translateMessage("Serverfel.", "en"), "Server error.");
  assert.equal(translateMessage("Serverfel.", "sv"), "Serverfel.");
  assert.equal(translateMessage("Ogiltigt värde: reps", "en"), "Invalid value: reps");
  assert.equal(translateMessage("För många anrop. Försök igen om 12 sekunder.", "en"), "Too many calls. Try again in 12 seconds.");
  assert.equal(translateMessage("Något helt annat", "en"), "Något helt annat");
});
