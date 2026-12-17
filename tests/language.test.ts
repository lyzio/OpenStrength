// 0.15: language choice (Swedish / English): the language is saved on the account, and the server answers in it.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, seedExercises, type Db } from "../src/server/db.ts";
import { createApp } from "../src/server/app.ts";
import { applyEnglishInstructions, applyTranslations } from "../src/server/translations.ts";
import { displayNameFor } from "../src/shared/names.ts";

let server: Server;
let base = "";
let db: Db;

// Intervals.icu is faked and refuses the key, so the error message can be checked in both languages.
const fakeFetch: typeof fetch = async () => new Response("{}", { status: 401, headers: { "Content-Type": "application/json" } });

const source = JSON.parse(readFileSync("./data/exercises.json", "utf8")) as { id: string; name: string; instructions: string[] }[];

before(async () => {
  db = openDb(":memory:");
  seedExercises(db, "./data/exercises.json");
  applyTranslations(db, "./data/translations-sv.json");
  applyEnglishInstructions(db, "./data/exercises.json");
  server = createApp(db, {
    port: 0, dataDir: ":memory:", adminPassword: "correct-horse", secureCookies: false, clientDir: "./dist/client",
    sourceUrl: "https://example.org/source", apiLimitPerHour: 0,
  }, { fetch: fakeFetch });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

class Client {
  cookies = new Map<string, string>();
  async call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...extra,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(";");
      const i = pair.indexOf("=");
      const v = pair.slice(i + 1);
      if (v) this.cookies.set(pair.slice(0, i), v);
      else this.cookies.delete(pair.slice(0, i));
    }
    return { status: res.status, data: (await res.json()) as any };
  }
}

async function newUser(name: string): Promise<Client> {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: name, pin: "123456" });
  const u = new Client();
  assert.equal((await u.call("POST", "/api/login", { username: name, pin: "123456" })).status, 200);
  return u;
}

test("a new account starts in English, and login and /api/me say so", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  await admin.call("POST", "/api/admin/users", { username: "lang1", pin: "123456" });
  const u = new Client();
  const login = await u.call("POST", "/api/login", { username: "lang1", pin: "123456" });
  assert.equal(login.data.language, "en");
  assert.equal((await u.call("GET", "/api/me")).data.language, "en");
  assert.equal((await u.call("GET", "/api/profile")).data.language, "en");
});

test("the language is saved on the account and follows to another device", async () => {
  const u = await newUser("lang2");
  assert.equal((await u.call("PUT", "/api/profile/language", { language: "sv" })).data.language, "sv");
  const other = new Client();
  assert.equal((await other.call("POST", "/api/login", { username: "lang2", pin: "123456" })).data.language, "sv");
  assert.equal((await other.call("GET", "/api/me")).data.language, "sv");
  // back to English
  assert.equal((await u.call("PUT", "/api/profile/language", { language: "en" })).data.language, "en");
  assert.equal((await other.call("GET", "/api/me")).data.language, "en");
});

test("only sv and en are accepted, and the old language stays after a bad value", async () => {
  const u = await newUser("lang3");
  for (const bad of ["de", "", null, 1, undefined, "SV"]) {
    const r = await u.call("PUT", "/api/profile/language", { language: bad });
    assert.equal(r.status, 400, String(bad));
  }
  assert.equal((await u.call("GET", "/api/profile")).data.language, "en");
});

test("the language of one user does not change another user's", async () => {
  const a = await newUser("lang4a");
  const b = await newUser("lang4b");
  await a.call("PUT", "/api/profile/language", { language: "sv" });
  assert.equal((await b.call("GET", "/api/me")).data.language, "en");
  assert.equal((await a.call("GET", "/api/me")).data.language, "sv");
});

test("the language setting needs a login", async () => {
  const c = new Client();
  assert.equal((await c.call("PUT", "/api/profile/language", { language: "sv" })).status, 401);
});

test("errors follow the account language; a device without login uses X-Language, else English", async () => {
  const none = new Client();
  assert.equal((await none.call("GET", "/api/profile")).data.error, "Not logged in.");
  assert.equal((await none.call("GET", "/api/profile", undefined, { "x-language": "sv" })).data.error, "Inte inloggad.");
  assert.equal((await none.call("GET", "/api/profile", undefined, { "x-language": "xx" })).data.error, "Not logged in.");
  assert.equal((await none.call("POST", "/api/login", { username: "nobody", pin: "000000" }, { "x-language": "sv" })).data.error, "Fel användarnamn eller PIN.");
  assert.equal((await none.call("POST", "/api/login", { username: "nobody", pin: "000000" })).data.error, "Wrong username or PIN.");
  // A logged-in account decides, whatever the device says.
  const u = await newUser("lang5");
  assert.equal((await u.call("GET", "/api/exercises/999999", undefined, { "x-language": "sv" })).data.error, "The exercise does not exist.");
  await u.call("PUT", "/api/profile/language", { language: "sv" });
  assert.equal((await u.call("GET", "/api/exercises/999999", undefined, { "x-language": "en" })).data.error, "Övningen finns inte.");
});

test("messages with a value in them are translated too (the invalid-value messages and the too-many-attempts message)", async () => {
  const u = await newUser("lang6");
  const bad = { effort: "bogus" };
  const w = (await u.call("POST", "/api/workouts")).data;
  assert.equal((await u.call("POST", `/api/workouts/${w.id}/finish`, bad)).data.error, "Invalid value: effort");
  await u.call("PUT", "/api/profile/language", { language: "sv" });
  assert.equal((await u.call("POST", `/api/workouts/${w.id}/finish`, bad)).data.error, "Ogiltigt värde: ansträngning");
  const c = new Client();
  let last = "";
  for (let i = 0; i < 12; i++) last = (await c.call("POST", "/api/login", { username: "lang6", pin: "999999" })).data.error;
  assert.match(last, /^Too many attempts\. Try again in \d+ min\.$/);
  const sv = new Client();
  let lastSv = "";
  for (let i = 0; i < 12; i++) lastSv = (await sv.call("POST", "/api/login", { username: "lang6", pin: "999999" }, { "x-language": "sv" })).data.error;
  assert.match(lastSv, /^För många försök\. Försök igen om \d+ min\.$/);
});

test("the admin pages stay Swedish, whatever language the device or the account has", async () => {
  const c = new Client();
  assert.equal((await c.call("GET", "/api/admin/users", undefined, { "x-language": "en" })).data.error, "Inte inloggad som admin.");
  assert.equal((await c.call("POST", "/api/admin/login", { password: "wrong" }, { "x-language": "en" })).data.error, "Fel lösenord.");
  await c.call("POST", "/api/admin/login", { password: "correct-horse" });
  assert.equal((await c.call("POST", "/api/admin/users", { username: "validname", pin: "1" }, { "x-language": "en" })).data.error, "PIN måste vara exakt 6 siffror.");
});

test("muscle and equipment names come in the chosen language, for a device without login too", async () => {
  const none = new Client();
  const en = (await none.call("GET", "/api/meta")).data;
  assert.equal(en.muscles["lower back"], "Lower back");
  assert.equal(en.equipment["body only"], "Body only");
  assert.equal(en.equipment["dumbbell"], "Dumbbell");
  const sv = (await none.call("GET", "/api/meta", undefined, { "x-language": "sv" })).data;
  assert.equal(sv.muscles["lower back"], "Ländrygg");
  assert.equal(sv.equipment["body only"], "Kroppsvikt");
  assert.deepEqual(Object.keys(en.muscles), Object.keys(sv.muscles));
  const u = await newUser("lang7");
  await u.call("PUT", "/api/profile/language", { language: "sv" });
  // /api/meta is open to everyone, so it follows the device (the app sends the language of the account).
  assert.equal((await u.call("GET", "/api/meta", undefined, { "x-language": "sv" })).data.muscles.chest, "Bröst");
});

const pullups = () => db.prepare("SELECT id, name_sv, name_en, source_id FROM exercises WHERE name_en = 'Pullups'").get() as { id: number; name_sv: string; name_en: string; source_id: string };

test("English: the exercise page shows the English name alone and the original English instructions, with no warning", async () => {
  const u = await newUser("lang8");
  const ex = pullups();
  const orig = source.find((e) => e.id === ex.source_id)!;
  const d = (await u.call("GET", `/api/exercises/${ex.id}`)).data;
  assert.equal(d.nameSv, "Pullups");
  assert.deepEqual(d.instructions, orig.instructions);
  assert.ok(d.instructions.length > 0);
  assert.equal(d.warning, null);
});

test("Swedish: the Swedish name with the English one in brackets, the Swedish instructions and the warning, as before", async () => {
  const u = await newUser("lang9");
  await u.call("PUT", "/api/profile/language", { language: "sv" });
  const ex = pullups();
  const d = (await u.call("GET", `/api/exercises/${ex.id}`)).data;
  assert.equal(d.nameSv, displayNameFor("sv", ex.name_sv, ex.name_en));
  assert.match(d.nameSv, /\(Pullups\)$/);
  const swedish = JSON.parse(String((db.prepare("SELECT instructions_sv FROM exercises WHERE id = ?").get(ex.id) as any).instructions_sv));
  assert.deepEqual(d.instructions, swedish);
  assert.notDeepEqual(d.instructions, source.find((e) => e.id === ex.source_id)!.instructions);
});

test("every imported exercise got its English instructions, and they equal the source", () => {
  const rows = db.prepare("SELECT source_id, instructions_en FROM exercises WHERE source_id IS NOT NULL").all() as { source_id: string; instructions_en: string | null }[];
  assert.equal(rows.length, source.length);
  for (const r of rows) {
    const orig = source.find((e) => e.id === r.source_id)!;
    assert.deepEqual(r.instructions_en ? JSON.parse(r.instructions_en) : [], orig.instructions, r.source_id);
  }
});

test("the English instructions are filled in again at the next start (an existing database gets them)", () => {
  db.prepare("UPDATE exercises SET instructions_en = NULL").run();
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM exercises WHERE instructions_en IS NOT NULL").get() as any).n, 0);
  assert.equal(applyEnglishInstructions(db, "./data/exercises.json"), source.length);
  assert.ok((db.prepare("SELECT COUNT(*) AS n FROM exercises WHERE instructions_en IS NOT NULL").get() as any).n > 0);
  assert.equal(applyEnglishInstructions(db, "./does-not-exist.json"), 0);
});

test("an exercise added by the admin has no English instructions: an empty list in English, and its Swedish name in both languages", async () => {
  const admin = new Client();
  await admin.call("POST", "/api/admin/login", { password: "correct-horse" });
  const made = await admin.call("POST", "/api/admin/exercises", { nameSv: "Egen övning", primaryMuscles: ["chest"], secondaryMuscles: [] });
  assert.equal(made.status, 200);
  const id = (db.prepare("SELECT id FROM exercises WHERE name_sv = 'Egen övning'").get() as { id: number }).id;
  const u = await newUser("lang10");
  const en = (await u.call("GET", `/api/exercises/${id}`)).data;
  assert.equal(en.nameSv, "Egen övning");
  assert.deepEqual(en.instructions, []);
  await u.call("PUT", "/api/profile/language", { language: "sv" });
  assert.equal((await u.call("GET", `/api/exercises/${id}`)).data.nameSv, "Egen övning");
});

test("English search lists by the English name; the Swedish name and the English one both still find an exercise", async () => {
  const u = await newUser("lang11");
  const list = (await u.call("GET", "/api/exercises")).data as { nameSv: string }[];
  const names = list.map((e) => e.nameSv);
  const expected = (db.prepare("SELECT COALESCE(NULLIF(TRIM(name_en), ''), name_sv) AS n FROM exercises WHERE hidden = 0 ORDER BY n COLLATE NOCASE LIMIT 300").all() as { n: string }[]).map((r) => r.n);
  assert.deepEqual(names, expected);
  const ex = pullups();
  const bySv = (await u.call("GET", `/api/exercises?q=${encodeURIComponent(ex.name_sv.slice(0, 6))}`)).data as { id: number }[];
  assert.ok(bySv.some((e) => e.id === ex.id));
  const byEn = (await u.call("GET", "/api/exercises?q=pullups")).data as { id: number; nameSv: string }[];
  assert.ok(byEn.some((e) => e.id === ex.id && e.nameSv === "Pullups"));
});

test("a workout and a plan show the exercise name in the language of the account", async () => {
  const u = await newUser("lang12");
  const ex = pullups();
  const w = (await u.call("POST", "/api/workouts")).data;
  const withEx = (await u.call("POST", `/api/workouts/${w.id}/exercises`, { exerciseId: ex.id })).data;
  assert.equal(withEx.exercises[0].nameSv, "Pullups");
  const plan = (await u.call("POST", "/api/plans", { name: "P", date: null, keep: true, warmup: null, exercises: [{ exerciseId: ex.id, goal: null, sets: [{ reps: 5, percent: null, weightKg: null }] }] })).data;
  assert.equal(plan.exercises[0].nameSv, "Pullups");
  await u.call("PUT", "/api/profile/language", { language: "sv" });
  assert.match((await u.call("GET", `/api/workouts/${w.id}`)).data.exercises[0].nameSv, /\(Pullups\)$/);
  assert.match((await u.call("GET", `/api/plans/${plan.id}`)).data.exercises[0].nameSv, /\(Pullups\)$/);
});

test("Intervals.icu messages are translated to the account language", async () => {
  const u = await newUser("lang13");
  await u.call("PUT", "/api/profile/intervals", { athleteId: "i123456", apiKey: "secretkey" });
  const en = (await u.call("GET", "/api/profile/intervals-weight")).data;
  assert.equal(en.status, "error");
  assert.equal(en.message, "Intervals.icu rejected the details. Check the API key and athlete ID on the profile page.");
  await u.call("PUT", "/api/profile/language", { language: "sv" });
  const sv = (await u.call("GET", "/api/profile/intervals-weight")).data;
  assert.equal(sv.message, "Intervals.icu avvisade uppgifterna. Kontrollera API-nyckel och athlete-ID på profilsidan.");
});

test("displayNameFor: English alone (falls back to Swedish when there is no English name); Swedish keeps the brackets", () => {
  assert.equal(displayNameFor("en", "Chins", "Chin-Up"), "Chin-Up");
  assert.equal(displayNameFor("en", "Egen övning", null), "Egen övning");
  assert.equal(displayNameFor("en", "Egen övning", "  "), "Egen övning");
  assert.equal(displayNameFor("sv", "Chins", "Chin-Up"), "Chins (Chin-Up)");
  assert.equal(displayNameFor("sv", "Egen övning", null), "Egen övning");
});
