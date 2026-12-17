// OpenStrength client: small hand-written single-page app (no framework).
import { bodyDrawing, legend, type Fills } from "./body.ts";
import { ASK_DURATION_AFTER_SECONDS, kcal, type Effort } from "../shared/calories.ts";
import { usedZones } from "../shared/zones.ts";
import {
  MAX_WARMUP_MINUTES, MAX_WINDOW_MINUTES, MIN_WINDOW_MINUTES, WARMUP_ACTIVITY_TYPES, WARMUP_LABELS, WARMUP_TYPES, warmupKcal, type WarmupType,
} from "../shared/warmup.ts";
import { MAX_TEST_REPS, MIN_TEST_REPS } from "../shared/maxtest.ts";
import { MAX_TARGET_PERCENT, MIN_TARGET_PERCENT, percentOfMax, recommendedWeight, suggestFromRepsLeft } from "../shared/strength.ts";
import { effectiveGoal, fmtRest, GOAL_ROWS, goalForReps, type Goal } from "../shared/goals.ts";
import { initPlans, type PlanListItem } from "./plans.ts";
import { restCard, startRest, stopRest } from "./rest.ts";
import { initBack } from "./back.ts";

interface SetOut { id: number; reps: number; weightKg: number; repsLeft: number | null }
/** 0.8: what is shown while logging sets: last time, the estimated max, the target percent and the recommended weight. */
interface TrainingInfo { maxIsTested: boolean; estimatedMax: number | null; targetPercent: number; targetIsCustom: boolean; recommendedKg: number | null }
interface MaxTest {
  kind: "one" | "reps"; base: number; reps: number | null; done: boolean; resultKg: number | null;
  next: { number: number; percent: number | null; reps: number; weightKg: number; restSec: number } | null;
}
interface Hint extends TrainingInfo { last: { startedAt: number; sets: SetOut[] } | null }
interface WEx {
  id: number; exerciseId: number; nameSv: string; sets: SetOut[]; volume: number; hint: Hint | null; maxtest: MaxTest | null;
  /** 0.11: the training goal in this workout, and the sets from the plan. */
  goal: Goal | null; planned: { reps: number; percent: number | null; weightKg: number | null }[] | null;
}
interface HeartData {
  avgBpm: number | null; maxBpm: number | null;
  zones: { seconds: number; limitBpm: number | null }[] | null;
}
interface Warmup {
  type: WarmupType; startedAt: number; lengthSec: number; enteredSec: number; effort: Effort | null; calories: number | null;
  caloriesSource: "watch" | "estimate" | null; watchStartedAt: number | null; heart: HeartData | null;
}
/** 0.10: the two parts of a workout that has a warm-up. */
type Part = "warmup" | "strength";
interface Workout {
  warmupPlan: { type: WarmupType; minutes: number } | null;
  warmupState: "ask" | "running" | "yes" | null; warmup: Warmup | null; warmupRunning: { type: WarmupType; startedAt: number } | null; strengthStartedAt: number | null;
  id: number; startedAt: number; finishedAt: number | null; exercises: WEx[]; totalVolume: number;
  effort: Effort | null; durationSec: number | null; calories: number | null;
  caloriesSource: "watch" | "estimate" | null; watchStartedAt: number | null; heart: HeartData | null;
}
interface EffortSuggestion {
  status: "found" | "none" | "choose" | "not_connected" | "error";
  suggestion?: Effort | null; share?: number | null; hasHeart?: boolean; message?: string;
}
interface Profile {
  weightKg: number | null; updatedAt: number | null; needsConfirm: boolean;
  intervals: { connected: boolean; athleteId: string | null };
  /** 0.8: the default target percent of the estimated max, and whether the reps-left question is asked after each set. */
  targetPercent: number; rirEnabled: boolean;
  watchWindowMin: number;
  /** 0.14: the training-minutes API: whether the user has a key (never the key itself), when it was made, and how several workouts on one day are returned. */
  api: { hasKey: boolean; createdAt: number | null; mode: "sum" | "each" };
}
interface WatchCandidate { id: string; startedAt: number; calories: number; type: string; lengthSec: number | null }
interface WatchAnswer {
  status: "used" | "none" | "choose" | "not_connected" | "error";
  candidates?: WatchCandidate[]; message?: string; workout: Workout;
}
interface HistoryItem { id: number; startedAt: number; finishedAt: number; exerciseCount: number; totalVolume: number }
interface Exercise {
  id: number; nameSv: string; nameEn: string | null; primaryMuscles: string[];
  secondaryMuscles: string[]; equipment: string | null; hidden: boolean; custom: boolean; favorite?: boolean;
}
interface AdminUser { id: number; username: string; active: boolean; locked: boolean }
interface ExerciseDetail extends Exercise, TrainingInfo { instructions: string[]; warning: string | null; favorite: boolean; last: { startedAt: number; sets: SetOut[] } | null }
interface QuickLists { favorites: Exercise[]; mostUsed: Exercise[] }
interface MuscleStat { muscle: string; sets: number; kg: number; level: 0 | 1 | 2 | 3; daysSince: number | null }
interface Balance { needsMore: string[]; gettingMost: string[] }
interface Meta { muscles: Record<string, string>; equipment: Record<string, string>; sourceUrl: string }

const app = document.getElementById("app")!;
const isAdminPage = location.pathname.startsWith("/admin");

// ---------- helpers ----------
const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const kg = (n: number) => `${Math.round(n * 10) / 10}`.replace(".", ",");
const fmtVolume = (n: number) => `${Math.round(n).toLocaleString("sv-SE")} kg`;
const fmtKcal = (n: number) => `ca ${(Math.round(n / 10) * 10).toLocaleString("sv-SE")} kcal`;
/** The watch's own number is exact, so no "ca" and no rounding to tens. */
const fmtWatchKcal = (n: number) => `${Math.round(n).toLocaleString("sv-SE")} kcal`;
const fmtTime = (s: number) => new Date(s * 1000).toLocaleTimeString("sv-SE", { hour: "2-digit", minute: "2-digit" });
const fmtDate = (s: number) => new Date(s * 1000).toLocaleDateString("sv-SE", { day: "numeric", month: "short" });
/** Seconds as minutes:seconds, for the time spent in a heart rate zone. */
const fmtMinSec = (secs: number) => {
  const t = Math.round(secs);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};
const fmtClock = (secs: number) => {
  const m = Math.floor(secs / 60);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? "Något gick fel.");
  return data as T;
}
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Något gick fel.");

// theme
function applyTheme() {
  const t = localStorage.getItem("theme");
  if (t) document.documentElement.dataset.theme = t;
}
function toggleTheme() {
  const dark = matchMedia("(prefers-color-scheme:dark)").matches;
  const cur = document.documentElement.dataset.theme ?? (dark ? "dark" : "light");
  const next = cur === "dark" ? "light" : "dark";
  localStorage.setItem("theme", next);
  document.documentElement.dataset.theme = next;
}
applyTheme();

// action delegation
type ActionFn = (el: HTMLElement) => void | Promise<void>;
const actions: Record<string, ActionFn> = {};
app.addEventListener("click", (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]");
  if (!el) return;
  const fn = actions[el.dataset.act!];
  if (fn) Promise.resolve(fn(el)).catch((e) => toast(errMsg(e)));
});
function toast(msg: string) {
  const el = document.getElementById("err");
  if (el) el.textContent = msg;
  else alert(msg);
}
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const themeBtn = `<button class="linkbtn" data-act="theme">Ljust/mörkt</button>`;
actions.theme = () => toggleTheme();

let timer: number | undefined;
/** The finished-workout page that is on screen, so a late answer from Intervals.icu never draws over another page. */
interface PartState { busy: boolean; note: string; candidates: WatchCandidate[] | null }
interface SummaryState { w: Workout; connected: boolean; parts: Record<Part, PartState> }
let summary: SummaryState | null = null;
function clearTimer() {
  if (timer) clearInterval(timer);
  timer = undefined;
  summary = null;
}

// "Spara som app": shown only when the browser offers installing, never inside the installed app.
interface InstallPrompt extends Event { prompt(): Promise<unknown> }
let installPrompt: InstallPrompt | null = null;
const installButton = () =>
  `<button class="btn block" id="install" data-act="install" style="margin:12px 0" ${installPrompt ? "" : "hidden"}>Spara som app</button>`;
const showInstall = () => {
  const el = document.getElementById("install");
  if (el) el.hidden = !installPrompt;
};
addEventListener("beforeinstallprompt", (e) => {
  if (matchMedia("(display-mode: standalone)").matches) return;
  e.preventDefault();
  installPrompt = e as InstallPrompt;
  showInstall();
});
addEventListener("appinstalled", () => {
  installPrompt = null;
  showInstall();
});
actions.install = async () => {
  const p = installPrompt;
  installPrompt = null; // the browser allows each offer to be used once
  showInstall();
  await p?.prompt();
};

// =====================================================================
// User app
// =====================================================================
let username = "";
let loginName = localStorage.getItem("lastUser") ?? "";
let pin = "";
let loginErr = "";
let meta: Meta = { muscles: {}, equipment: {}, sourceUrl: "" };
async function loadMeta() {
  if (!Object.keys(meta.muscles).length) meta = await api<Meta>("GET", "/api/meta");
}
const muscleName = (m: string) => meta.muscles[m] ?? m;

function viewLogin() {
  clearTimer();
  const dots = Array.from({ length: 6 }, (_, i) => `<span class="${i < pin.length ? "" : "off"}">${i < pin.length ? "●" : "○"}</span>`).join("");
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"]
    .map((k) => (k === "" ? "<div></div>" : `<button data-act="key" data-k="${k}">${k}</button>`))
    .join("");
  app.innerHTML = `
    <h1 style="margin-top:40px">OpenStrength</h1>
    <p class="muted">Logga in</p>
    <input id="u" placeholder="Användarnamn" autocomplete="username" autocapitalize="none" value="${esc(loginName)}">
    <div class="pindots">${dots}</div>
    <div class="error" id="err" role="alert">${esc(loginErr)}</div>
    <div class="pad">${keys}</div>
    ${installButton()}
    <div style="text-align:center">${themeBtn}</div>`;
  $<HTMLInputElement>("u").addEventListener("input", (e) => {
    loginName = (e.target as HTMLInputElement).value;
  });
}
actions.key = async (el) => {
  const k = el.dataset.k!;
  loginErr = "";
  if (k === "⌫") pin = pin.slice(0, -1);
  else if (pin.length < 6) pin += k;
  if (pin.length < 6) return viewLogin();
  const attempt = pin;
  pin = "";
  try {
    const r = await api<{ username: string }>("POST", "/api/login", { username: loginName.trim(), pin: attempt });
    username = r.username;
    localStorage.setItem("lastUser", r.username);
    await viewHome();
  } catch (e) {
    loginErr = errMsg(e);
    viewLogin();
  }
};

async function viewHome() {
  editing = null;
  askRir = null;
  clearTimer();
  plans.leave();
  const [active, history, balance, planList] = await Promise.all([
    api<Workout | null>("GET", "/api/workouts/active"),
    api<HistoryItem[]>("GET", "/api/workouts"),
    api<Balance | null>("GET", "/api/balance"),
    api<PlanListItem[]>("GET", "/api/plans"),
    loadMeta(),
  ]);
  const names = (list: string[]) => esc(list.map(muscleName).join(", "));
  const hint =
    balance && (balance.needsMore.length || balance.gettingMost.length)
      ? `<div class="hint"><div class="muted">Muskelbalans, senaste 30 dagarna</div>
        ${balance.needsMore.length ? `<div><b>Behöver mer:</b> ${names(balance.needsMore)}</div>` : ""}
        ${balance.gettingMost.length ? `<div><b>Får mest:</b> ${names(balance.gettingMost)}</div>` : ""}</div>`
      : "";
  const recent = history
    .slice(0, 3)
    .map(
      (h) => `<div class="card" data-act="open-workout" data-id="${h.id}" style="cursor:pointer">
        <div class="row"><b>Pass ${fmtDate(h.startedAt)}</b><span class="muted">${fmtDate(h.startedAt)}</span></div>
        <div class="muted">${h.exerciseCount} övningar · ${fmtVolume(h.totalVolume)}</div></div>`,
    )
    .join("");
  app.innerHTML = `
    <div class="topbar"><h2>Hej ${esc(username)}</h2><div><button class="linkbtn" data-act="profile">Profil</button>${themeBtn}<button class="linkbtn" data-act="logout">Logga ut</button></div></div>
    <button class="btn p big block" data-act="start">${active ? "Fortsätt pass" : "Starta pass"}</button>
    <button class="btn block second" data-act="plan-new">Planera pass</button>
    ${plans.homeList(planList)}
    <button class="btn block second" data-act="stats">Muskelstatistik</button>
    <button class="btn block second" data-act="exercises">Övningar</button>
    ${hint}
    <div class="row" style="margin-top:18px"><span class="muted">Senaste passen</span>${history.length > 3 ? `<button class="linkbtn" data-act="history">Visa alla</button>` : ""}</div>
    ${recent || `<div class="card muted">Inga pass än. Starta ditt första!</div>`}
    ${installButton()}
    <div id="err" class="error"></div>`;
}
actions.logout = async () => {
  await api("POST", "/api/logout");
  stopRest();
  username = "";
  viewLogin();
};
actions.start = async () => {
  const w = await api<Workout>("POST", "/api/workouts");
  await viewWorkout(w);
};
actions.history = () => viewHistory();
actions["open-workout"] = async (el) => {
  const w = await api<Workout>("GET", `/api/workouts/${el.dataset.id}`);
  if (w.finishedAt) await viewSummary(w);
  else await viewWorkout(w);
};

async function viewHistory() {
  clearTimer();
  const history = await api<HistoryItem[]>("GET", "/api/workouts");
  app.innerHTML = `
    <div class="topbar"><h2>Historik</h2><button class="linkbtn" data-act="home">Tillbaka</button></div>
    ${
      history
        .map(
          (h) => `<div class="card" data-act="open-workout" data-id="${h.id}" style="cursor:pointer">
        <div class="row"><b>${fmtDate(h.startedAt)}</b><span class="tag">${fmtVolume(h.totalVolume)}</span></div>
        <div class="muted">${h.exerciseCount} övningar</div></div>`,
        )
        .join("") || `<div class="card muted">Inga pass än.</div>`
    }`;
}
actions.home = () => viewHome();

// Calorie box; before a body weight is saved it leads to the profile page.
const calorieBox = (value: string | null, source = "") =>
  value === null
    ? `<button class="card stat" data-act="profile-from-workout"><span class="muted">Kalorier</span><span class="stat-value link">Lägg till vikt</span></button>`
    : `<div class="card stat"><span class="muted">Kalorier${source ? ` · ${source}` : ""}</span><span class="stat-value" id="kcal">${value}</span></div>`;
const elapsed = (w: Workout) => Math.max(0, Math.floor(Date.now() / 1000) - w.startedAt);
/** Time since lifting began: the whole workout, or since "Starta styrkan" when there was a warm-up. */
const strengthElapsed = (w: Workout) => Math.max(0, Math.floor(Date.now() / 1000) - (w.strengthStartedAt ?? w.startedAt));

let current: Workout | null = null;
/** The finished workout that is being changed (0.6). The exercise picker uses it to know where to return. */
let editing: Workout | null = null;
/** 0.8: whether the reps-left question is asked after each set (the profile switch), and which set it is asked about now. */
let rirOn = true;
/** 0.12: the rest for that set waits here until the question is answered or skipped. */
let askRir: { setId: number; restSec: number; setNo: number } | null = null;

const repsLeftButtons = [0, 1, 2, 3, 4, 5];
/** The question after a set. A set that is never answered counts as skipped. */
const rirPrompt = (setNo: number, setId: number) =>
  `<div class="rirask"><div><b>Hur många reps hade du kvar?</b> <span class="muted">Set ${setNo}</span></div>
    <div class="rirbtns">${repsLeftButtons
      .map((n) => `<button class="btn" data-act="rir" data-set="${setId}" data-n="${n}">${n === 5 ? "5+" : n}</button>`)
      .join("")}</div>
    <button class="linkbtn" data-act="rir-skip">Hoppa över</button></div>`;

/** Last time, the estimated max and the recommended weight for one exercise in the ongoing workout. Nothing for a new exercise. */
function hintBlock(e: WEx): string {
  const h = e.hint;
  if (!h || (!h.last && h.estimatedMax === null && !e.goal)) return `<div data-hint="${e.id}"></div>`;
  const last = h.last
    ? `<div>Förra gången (${fmtDate(h.last.startedAt)}): ${h.last.sets.map((s) => `${s.reps} × ${kg(s.weightKg)}`).join(", ")} kg</div>`
    : "";
  const max = e.goal
    ? `<div>${h.estimatedMax === null ? "" : `${h.maxIsTested ? "Testat max" : "Uppskattad max"}: <b>ca ${kg(h.estimatedMax)} kg</b>`}</div>
        <div data-goalhint="${e.id}">${goalText(e, nextReps(e))}</div>
        <div class="muted typed" data-typed="${e.id}"></div>`
    : h.estimatedMax === null
      ? ""
      : `<div>${h.maxIsTested ? "Testat max" : "Uppskattad max"}: <b>ca ${kg(h.estimatedMax)} kg</b></div>
        <div>Förslag: <b>${h.recommendedKg === null ? "–" : `${kg(h.recommendedKg)} kg`}</b></div>
        <div class="pctrow"><label class="muted">Mål <input type="number" inputmode="numeric" min="${MIN_TARGET_PERCENT}" max="${MAX_TARGET_PERCENT}" step="1"
            data-pct="${h.targetIsCustom ? "own" : "default"}" data-ctx="workout" data-ex="${e.exerciseId}" value="${h.targetPercent}" aria-label="Mål i procent av max"> % av max</label>
          ${h.targetIsCustom ? `<button class="linkbtn" data-act="pct-reset" data-ctx="workout" data-ex="${e.exerciseId}">Använd standard</button>` : `<span class="muted">(standard)</span>`}</div>
        <div class="muted typed" data-typed="${e.id}"></div>`;
  return `<div class="lifthint" data-hint="${e.id}">${last}${max}</div>`;
}
/** The reps the set form is filled in with: the plan first, then the last set if it fits the goal, then the goal. */
function nextReps(e: WEx): number | null {
  const planned = e.planned?.[e.sets.length];
  if (planned) return planned.reps;
  const last = e.sets[e.sets.length - 1];
  if (!e.goal) return last?.reps ?? null;
  return last && effectiveGoal(e.goal, last.reps) === e.goal ? last.reps : GOAL_ROWS[e.goal].reps;
}
/** 0.11: the suggestion for a chosen goal. It follows the reps typed. */
function goalText(e: WEx, reps: number | null): string {
  const g = effectiveGoal(e.goal, reps);
  if (!g) return "";
  const row = GOAL_ROWS[g];
  const weight = recommendedWeight(e.hint?.estimatedMax ?? null, row.percent);
  return `Förslag: <b>${row.percent} %${weight === null ? "" : ` · ${kg(weight)} kg`}</b> · ${row.reps} reps · vila ${fmtRest(row.restSec)}${g === e.goal ? "" : ` <span class="muted">(${reps} reps: ${row.label})</span>`}`;
}
const goalChips = (e: WEx) =>
  `<div class="muted" style="margin-top:8px">Träningsmål</div><div class="chips goals">${(Object.keys(GOAL_ROWS) as Goal[])
    .map((g) => `<button class="tag ${e.goal === g ? "on" : ""}" data-act="goal" data-we="${e.id}" data-g="${g}" aria-pressed="${e.goal === g}">${GOAL_ROWS[g].label}</button>`)
    .join("")}</div>`;
/** Shows how far the kg typed in a set form is from the estimated max. */
function updateTyped(weId: number) {
  const out = document.querySelector<HTMLElement>(`[data-typed="${weId}"]`);
  if (!out) return;
  const e = current?.exercises.find((x) => x.id === weId);
  const input = document.querySelector<HTMLInputElement>(`.setform[data-we="${weId}"] [data-f="kg"]`);
  const typed = input ? parseDecimal(input.value || "0") : 0;
  const p = e?.hint ? percentOfMax(typed, e.hint.estimatedMax) : null;
  out.textContent = p === null ? "" : `${kg(typed)} kg är ${p} % av uppskattad max.`;
}
app.addEventListener("input", (ev) => {
  const t = ev.target as HTMLElement;
  if (t.matches('.setform [data-f="reps"]')) {
    const id = Number(t.closest<HTMLElement>(".setform")?.dataset.we);
    const e = current?.exercises.find((x) => x.id === id);
    const out = document.querySelector<HTMLElement>(`[data-goalhint="${id}"]`);
    if (e && out) out.innerHTML = goalText(e, Number((t as HTMLInputElement).value) || null);
  }
  if (!t.matches('.setform [data-f="kg"]')) return;
  const form = t.closest<HTMLElement>(".setform");
  if (form?.dataset.we) updateTyped(Number(form.dataset.we));
});

/** Which tab is shown on "Avsluta pass" and "Passet klart" when there is a warm-up. */
let tab: Part = "warmup";
const TAB_LABELS: [Part, string][] = [["warmup", "Uppvärmning"], ["strength", "Styrka"]];
const tabBar = () =>
  `<div class="tabs" role="tablist">${TAB_LABELS.map(
    ([k, label]) => `<button role="tab" data-act="part-tab" data-tab="${k}" aria-selected="${k === tab}">${label}</button>`,
  ).join("")}</div>`;
const panel = (part: Part, html: string) => `<div data-panel="${part}" ${part === tab ? "" : "hidden"}>${html}</div>`;
// Both panels are on the page, so switching tab never loses anything typed or chosen.
actions["part-tab"] = (el) => {
  tab = el.dataset.tab as Part;
  for (const b of app.querySelectorAll<HTMLElement>('[data-act="part-tab"]')) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  for (const p of app.querySelectorAll<HTMLElement>("[data-panel]")) p.hidden = p.dataset.panel !== tab;
};
const fmtMin = (sec: number) => `${Math.max(1, Math.round(sec / 60))} min`;

/** The warm-up form: the question when a workout starts, and changing it later (during or after the workout). */
let warmupForm: { w: Workout; from: "workout" | "edit"; type: WarmupType | null } | null = null;
function viewWarmup(w: Workout, from: "workout" | "edit") {
  clearTimer();
  warmupForm = { w, from, type: w.warmup?.type ?? w.warmupRunning?.type ?? w.warmupPlan?.type ?? null };
  const startedAt = w.warmup?.startedAt ?? w.warmupRunning?.startedAt ?? w.startedAt;
  const finished = w.finishedAt !== null;
  const types = WARMUP_TYPES.map(
    (t) => `<button class="btn ${t === warmupForm!.type ? "p" : ""}" data-act="wu-type" data-t="${t}" aria-pressed="${t === warmupForm!.type}">${WARMUP_LABELS[t]}</button>`,
  ).join("");
  app.innerHTML = `
    <div class="topbar"><h2>Uppvärmning</h2>${w.warmupState === "ask" && !finished ? "" : `<button class="linkbtn" data-act="wu-back">Tillbaka</button>`}</div>
    <div class="card"><div class="muted" style="margin-bottom:8px">Typ</div><div class="types">${types}</div></div>
    ${w.warmupState === "ask" && !finished ? `<button class="btn p block big" style="margin-bottom:10px" data-act="wu-start-clock">Starta uppvärmning</button>
    <p class="muted" style="text-align:center">Klockan stoppar när du trycker Starta styrkan. Eller skriv minuterna själv här nedanför.</p>` : ""}
    <div class="card"><label class="muted" for="wu-min">Längd (minuter)</label>
      <input id="wu-min" type="number" inputmode="numeric" min="1" max="${MAX_WARMUP_MINUTES}" autocomplete="off" value="${w.warmup ? Math.round(w.warmup.enteredSec / 60) : (w.warmupPlan?.minutes ?? "")}">
      ${w.warmup && w.warmup.caloriesSource === "watch" && w.warmup.lengthSec !== w.warmup.enteredSec ? `<div class="muted" style="margin:4px 0 8px">Klockans längd (${fmtMin(w.warmup.lengthSec)}) visas i stället för den du skriver.</div>` : ""}
      <label class="muted" for="wu-start" style="display:block;margin-top:8px">Starttid</label>
      <input id="wu-start" type="${finished ? "datetime-local" : "time"}" value="${finished ? toLocalInput(startedAt) : fmtTime(startedAt)}">
    </div>
    <div id="err" class="error" role="alert"></div>
    <button class="btn ${w.warmupState === "ask" && !finished ? "" : "p"} block big" data-act="wu-save">Spara uppvärmning</button>
    ${(w.warmupState === "ask" || w.warmupState === "running") && !finished ? `<button class="btn block big second" data-act="wu-skip">Hoppa över</button>` : ""}
    ${w.warmup ? `<div class="row"><span></span><button class="linkbtn danger" data-act="wu-remove">Ta bort uppvärmningen</button></div>` : ""}
    ${finished ? "" : `<div class="row"><button class="linkbtn" data-act="home">Till startsidan</button><button class="linkbtn danger" data-act="discard">Släng pass</button></div>`}`;
  scrollTo(0, 0);
}
/** Back to where the warm-up form was opened from. */
async function leaveWarmup(w: Workout, note = "") {
  const from = warmupForm?.from;
  warmupForm = null;
  if (from === "edit") viewEdit(w, note);
  else await viewWorkout(w);
}
actions["wu-type"] = (el) => {
  if (!warmupForm) return;
  warmupForm.type = el.dataset.t as WarmupType;
  for (const b of app.querySelectorAll<HTMLElement>('[data-act="wu-type"]')) {
    b.classList.toggle("p", b.dataset.t === warmupForm.type);
    b.setAttribute("aria-pressed", String(b.dataset.t === warmupForm.type));
  }
};
/** The start time typed in the form, in epoch seconds. A time only (ongoing workout) is today or, after midnight, yesterday. */
function warmupStart(w: Workout, value: string): number | null {
  const before = w.warmup?.startedAt ?? w.warmupRunning?.startedAt ?? w.startedAt;
  if (w.finishedAt !== null) {
    if (value === toLocalInput(before)) return before;
    const t = Math.floor(new Date(value).getTime() / 1000);
    return Number.isFinite(t) ? t : null;
  }
  if (value === fmtTime(before)) return before;
  const [h, m] = value.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const d = new Date(before * 1000);
  d.setHours(h, m, 0, 0);
  let t = Math.floor(d.getTime() / 1000);
  if (t > Date.now() / 1000 + 60) t -= 86_400;
  return t;
}
actions["wu-save"] = async () => {
  if (!warmupForm) return;
  const { w, type } = warmupForm;
  if (!type) return toast("Välj typ av uppvärmning.");
  const minutes = Number((inputValue("wu-min") ?? "").trim());
  if (!Number.isInteger(minutes) || minutes < 1) return toast("Ange hur många minuter.");
  const startedAt = warmupStart(w, inputValue("wu-start") ?? "");
  if (startedAt === null) return toast("Ange en starttid.");
  await leaveWarmup(await api<Workout>("PUT", `/api/workouts/${w.id}/warmup`, { type, minutes, startedAt }), "Uppvärmningen är sparad.");
};
actions["wu-start-clock"] = async () => {
  if (!warmupForm) return;
  const { w, type } = warmupForm;
  if (!type) return toast("Välj typ av uppvärmning.");
  await leaveWarmup(await api<Workout>("POST", `/api/workouts/${w.id}/warmup/start`, { type }));
};
actions["wu-skip"] = async () => {
  if (warmupForm) await leaveWarmup(await api<Workout>("DELETE", `/api/workouts/${warmupForm.w.id}/warmup`));
};
actions["wu-remove"] = async () => {
  if (warmupForm && confirm("Ta bort uppvärmningen?")) {
    await leaveWarmup(await api<Workout>("DELETE", `/api/workouts/${warmupForm.w.id}/warmup`), "Uppvärmningen är borttagen.");
  }
};
actions["wu-back"] = async () => {
  if (warmupForm) await leaveWarmup(await api<Workout>("GET", `/api/workouts/${warmupForm.w.id}`));
};
actions["wu-change"] = async () => {
  if (current) viewWarmup(await api<Workout>("GET", `/api/workouts/${current.id}`), "workout");
};

const warmupCard = (u: Warmup, button: string) =>
  `<div class="card"><div class="muted">Uppvärmning</div><div class="stat-value">${WARMUP_LABELS[u.type]} · ${fmtMin(u.lengthSec)}</div>
    <div class="muted" style="margin-bottom:8px">Start ${fmtTime(u.startedAt)}</div>${button}</div>`;

/** 0.12: the warm-up stopwatch. It counts from the start time, so it stays right after the app has been in the background. */
function viewWarmupRunning(w: Workout) {
  clearTimer();
  const u = w.warmupRunning!;
  app.innerHTML = `
    <h2>Pågående pass</h2>
    <div class="card" style="text-align:center"><div class="muted">Uppvärmning · ${WARMUP_LABELS[u.type]}</div>
      <div class="rest-clock" role="timer" id="wu-clock"></div><div class="muted" style="margin-bottom:8px">Start ${fmtTime(u.startedAt)}</div>
      <button class="btn block" data-act="wu-change">Ändra</button></div>
    <button class="btn p block big" data-act="strength-start">Starta styrkan</button>
    <p class="muted" style="text-align:center">Stoppar klockan och fyller i minuterna.</p>
    <div class="row"><button class="linkbtn" data-act="home">Till startsidan</button><button class="linkbtn danger" data-act="discard">Släng pass</button></div>
    <div id="err" class="error" role="alert"></div>`;
  const tick = () => ($("wu-clock").textContent = fmtMinSec(Math.max(0, Date.now() / 1000 - u.startedAt)));
  tick();
  timer = window.setInterval(tick, 500);
  scrollTo(0, 0);
}
/** After the warm-up is saved, before lifting begins. */
function viewStrengthStart(w: Workout) {
  clearTimer();
  app.innerHTML = `
    <h2>Pågående pass</h2>
    ${warmupCard(w.warmup!, `<button class="btn block" data-act="wu-change">Ändra</button>`)}
    <button class="btn p block big" data-act="strength-start">Starta styrkan</button>
    <p class="muted" style="text-align:center">Tryck när du börjar lyfta.</p>
    <div class="row"><button class="linkbtn" data-act="home">Till startsidan</button><button class="linkbtn danger" data-act="discard">Släng pass</button></div>
    <div id="err" class="error" role="alert"></div>`;
  scrollTo(0, 0);
}
actions["strength-start"] = async () => {
  if (current) await viewWorkout(await api<Workout>("POST", `/api/workouts/${current.id}/strength-start`));
};

// ---------- 0.12: max strength test ----------
/** The card for a test in the ongoing workout: one step at a time. */
function testCard(e: WEx): string {
  const t = e.maxtest!;
  const rows = e.sets
    .map((s, i) => `<tr><td>${i + 1}</td><td>${s.reps}</td><td>${kg(s.weightKg)}</td>
      <td style="text-align:right"><button class="linkbtn" data-act="del-set" data-id="${s.id}" aria-label="Ta bort set">✕</button></td></tr>`)
    .join("");
  const n = t.next;
  const step = !n
    ? `<div class="lifthint"><b>${t.resultKg === null ? "Testet gav inget resultat." : `${t.kind === "one" ? "Testat max" : "Beräknat max"}: ${t.kind === "one" ? "" : "ca "}${kg(t.resultKg)} kg`}</b>
        <div class="muted">${t.resultKg === null ? "Ett resultat kräver ett klarat lyft på 1 rep, eller ett set på högst 10 reps." : "Räknas i viktförslagen när passet är avslutat."}</div></div>`
    : `<div class="lifthint">${
        t.kind === "one"
          ? `<b>Steg ${n.number}: ${n.reps} ${n.reps === 1 ? "rep" : "reps"}</b> <span class="muted">${n.percent === null ? "över 100 %" : `${n.percent} %`} · vila sedan ${fmtRest(n.restSec)}</span>`
          : `<b>Lyft så många reps du kan</b> <span class="muted">siktet är ${n.reps}</span>`
      }</div>
      <div class="setform" data-mt="${e.id}" style="grid-template-columns:${t.kind === "one" ? "1fr" : "1fr 1fr"}">
        ${t.kind === "one" ? "" : `<div><label>Klarade reps</label><input type="number" inputmode="numeric" min="1" data-f="reps" value="${n.reps}"></div>`}
        <div><label>Kg</label><input type="number" inputmode="decimal" step="0.5" min="0" data-f="kg" value="${kg(n.weightKg).replace(",", ".")}"></div>
      </div>
      <div class="restbtns"><button class="btn p" data-act="mt-ok" data-id="${e.id}" data-rest-sec="${n.restSec}">Klarade</button><button class="btn" data-act="mt-miss" data-id="${e.id}">Missade</button></div>
      <button class="linkbtn" data-act="mt-stop" data-id="${e.id}">Avsluta testet</button>`;
  return `<div class="card"${n ? " data-test-active" : ""}>
    <div class="row"><button class="namebtn" data-act="ex-from-workout" data-id="${e.exerciseId}">${esc(e.nameSv)}</button><button class="linkbtn" data-act="del-ex" data-id="${e.id}">Ta bort</button></div>
    <div class="muted">Maxtest · ${t.kind === "one" ? "1 rep" : `${t.reps} reps`} · utgår från ${kg(t.base)} kg</div>
    ${e.sets.length ? `<table><tr><th>Lyft</th><th>Reps</th><th>Kg</th><th></th></tr>${rows}</table>` : ""}
    ${step}</div>`;
}
const testAnswer = async (weId: string, body: object) =>
  viewWorkout(await api<Workout>("POST", `/api/workout-exercises/${weId}/maxtest`, body));
actions["mt-ok"] = async (el) => {
  const form = app.querySelector<HTMLElement>(`[data-mt="${el.dataset.id}"]`)!;
  const weightKg = parseDecimal(form.querySelector<HTMLInputElement>('[data-f="kg"]')!.value);
  const reps = Number(form.querySelector<HTMLInputElement>('[data-f="reps"]')?.value ?? 1);
  if (!(weightKg > 0)) return toast("Ange vikten.");
  if (!Number.isInteger(reps) || reps < 1) return toast("Ange hur många reps du klarade.");
  // Started during the tap, so the browser allows the sound at the end. The several-reps test is one set: no rest.
  const restSec = Number(el.dataset.restSec);
  const lifted = current?.exercises.find((e) => e.id === Number(el.dataset.id))?.sets.length ?? 0;
  if (restSec > 0) startRest(restSec, lifted + 1);
  try {
    await testAnswer(el.dataset.id!, { result: "ok", weightKg, reps });
  } catch (err) {
    stopRest();
    throw err;
  }
};
actions["mt-miss"] = async (el) => {
  stopRest();
  await testAnswer(el.dataset.id!, { result: "miss" });
};
actions["mt-stop"] = async (el) => {
  stopRest();
  await testAnswer(el.dataset.id!, { result: "stop" });
};

/** Choosing the kind of test. Opened from the exercise page, or from the exercise in a workout. */
let testSetup: { id: number; kind: "one" | "reps"; reps: number; back: () => void | Promise<void> } | null = null;
function viewTestSetup() {
  clearTimer();
  const s = testSetup!;
  const kind = (k: "one" | "reps", label: string, info: string) =>
    `<button class="btn block ${s.kind === k ? "p" : ""}" style="margin-bottom:8px" data-act="mt-kind" data-k="${k}" aria-pressed="${s.kind === k}"><b>${label}</b><br><small>${info}</small></button>`;
  app.innerHTML = `
    <div class="topbar"><h2>Testa din maxstyrka</h2><button class="linkbtn" data-act="mt-back">Tillbaka</button></div>
    <div class="card">${kind("one", "Riktigt max, 1 rep", "En trappa från 50 till 100 % och uppåt.")}
      ${kind("reps", "Flera reps", "Ett tungt set, appen räknar ut max.")}
      ${s.kind === "reps" ? `<label class="muted" for="mt-reps">Antal reps</label><select id="mt-reps">${Array.from({ length: MAX_TEST_REPS - MIN_TEST_REPS + 1 }, (_, i) => i + MIN_TEST_REPS)
        .map((r) => `<option value="${r}" ${r === s.reps ? "selected" : ""}>${r}</option>`)
        .join("")}</select>` : ""}</div>
    <div class="hint"><b>Obs! Håll koll på detta</b><div>Värm upp först. ${s.kind === "one" ? "Testa aldrig max ensam: ha passare, helst två." : "Ha gärna en passare."} Känns vikten för tung så är den det.</div></div>
    <div id="err" class="error" role="alert"></div>
    <button class="btn p block big" data-act="mt-begin">Starta testet</button>`;
  app.querySelector("#mt-reps")?.addEventListener("change", (ev) => (s.reps = Number((ev.target as HTMLSelectElement).value)));
  scrollTo(0, 0);
}
actions["mt-setup"] = (el) => {
  const id = Number(el.dataset.id);
  const page = el.dataset.from === "exercise" ? (el.dataset.back as "exercises" | "back-workout") : null;
  testSetup = {
    id, kind: "one", reps: 5,
    back: page ? () => viewExercise(String(id), page) : async () => viewWorkout(await api<Workout>("GET", `/api/workouts/${current!.id}`)),
  };
  viewTestSetup();
};
actions["mt-kind"] = (el) => {
  if (!testSetup) return;
  testSetup.kind = el.dataset.k as "one" | "reps";
  viewTestSetup();
};
actions["mt-back"] = async () => testSetup?.back();
actions["mt-begin"] = async () => {
  if (!testSetup) return;
  const w = await api<Workout>("POST", "/api/maxtest", { exerciseId: testSetup.id, kind: testSetup.kind, reps: testSetup.reps });
  testSetup = null;
  await viewWorkout(w);
  // The test is often below the other exercises: show it. Not when the warm-up question comes first.
  app.querySelector("[data-test-active]")?.scrollIntoView({ block: "center" });
};

async function viewWorkout(w: Workout) {
  editing = null;
  if (w.warmupState === "ask") {
    current = w;
    return viewWarmup(w, "workout");
  }
  if (w.warmupRunning) {
    current = w;
    return viewWarmupRunning(w);
  }
  if (w.warmup && w.strengthStartedAt === null) {
    current = w;
    return viewStrengthStart(w);
  }
  const profile = await api<Profile>("GET", "/api/profile");
  const weightKg = profile.weightKg;
  rirOn = profile.rirEnabled;
  // The live number assumes normal effort until the workout is finished.
  const warm = w.warmup;
  const liveKcal = () =>
    weightKg === null
      ? null
      : fmtKcal(kcal("normal", weightKg, strengthElapsed(w)) + (warm ? warmupKcal(warm.type, "normal", weightKg, warm.lengthSec) : 0));
  current = w;
  profileBack = () => viewWorkout(w);
  clearTimer();
  const lastSet = (e: WEx) => e.sets[e.sets.length - 1];
  const cards = w.exercises
    .map((e, i) => {
      if (e.maxtest) return testCard(e);
      // 0.13: only the current exercise takes new sets. A planned one stays open until its planned sets are logged,
      // one added by hand until another exercise is added after it.
      const open = e.planned ? e.planned.length === 0 || e.sets.length < e.planned.length : i === w.exercises.length - 1;
      const showLeft = rirOn || e.sets.some((s) => s.repsLeft !== null);
      const rows = e.sets
        .map(
          (s, i) => `<tr><td>${i + 1}</td><td>${s.reps}</td><td>${kg(s.weightKg)}</td>${showLeft ? `<td>${s.repsLeft ?? "–"}</td>` : ""}
          <td style="text-align:right"><button class="linkbtn" data-act="del-set" data-id="${s.id}" aria-label="Ta bort set">✕</button></td></tr>`,
        )
        .join("");
      const ls = lastSet(e);
      const planned = e.planned?.[e.sets.length];
      const reps = nextReps(e);
      const weight = planned ? planned.weightKg : (ls?.weightKg ?? null);
      const planNote = planned
        ? `<div class="muted" style="margin-top:8px">Nästa enligt planen: set ${e.sets.length + 1}, ${planned.reps} reps${planned.percent === null ? "" : `, ${planned.percent} %`}</div>`
        : "";
      const askIndex = rirOn && askRir ? e.sets.findIndex((s) => s.id === askRir!.setId) : -1;
      return `<div class="card">
        <div class="row"><button class="namebtn" data-act="ex-from-workout" data-id="${e.exerciseId}">${esc(e.nameSv)}</button><button class="linkbtn" data-act="del-ex" data-id="${e.id}">Ta bort</button></div>
        <div class="row"><span class="muted">Lyft: <b>${fmtVolume(e.volume)}</b></span>${e.hint?.estimatedMax != null ? `<button class="linkbtn" data-act="mt-setup" data-id="${e.exerciseId}">Testa max</button>` : ""}</div>
        ${e.sets.length ? `<table><tr><th>Set</th><th>Reps</th><th>Kg</th>${showLeft ? "<th>Kvar</th>" : ""}<th></th></tr>${rows}</table>` : `<div class="muted">Inga set än</div>`}
        ${askIndex >= 0 ? rirPrompt(askIndex + 1, askRir!.setId) : ""}
        ${open ? `${goalChips(e)}
        ${hintBlock(e)}
        ${planNote}
        <div class="setform" data-we="${e.id}">
          <div><label>Reps</label><input type="number" inputmode="numeric" min="1" data-f="reps" value="${reps ?? ""}"></div>
          <div><label>Kg</label><input type="number" inputmode="decimal" step="0.5" min="0" data-f="kg" value="${weight === null ? "" : kg(weight).replace(",", ".")}"></div>
          <button class="btn p" style="align-self:end" data-act="add-set" data-id="${e.id}">+ Set</button>
        </div>` : ""}</div>`;
    })
    .join("");
  app.innerHTML = `
    <div class="row"><h2>Pågående pass</h2><span class="tag" id="timer"></span></div>
    <div class="stats"><div class="card stat"><span class="muted">Totalt lyft</span><span class="stat-value">${fmtVolume(w.totalVolume)}</span></div>
      ${calorieBox(liveKcal())}</div>
    ${warm ? warmupCard(warm, `<button class="btn block" data-act="wu-change">Ändra uppvärmningen</button>`) : ""}
    ${restCard()}
    ${cards}
    <button class="btn block" style="margin-bottom:8px" data-act="pick">+ Lägg till övning</button>
    <button class="btn p block" data-act="finish">Avsluta pass</button>
    <div class="row"><button class="linkbtn" data-act="home">Till startsidan</button><button class="linkbtn danger" data-act="discard">Släng pass</button></div>
    <div id="err" class="error"></div>`;
  const tick = () => {
    $("timer").textContent = fmtClock(elapsed(w));
    const el = document.getElementById("kcal");
    if (el) el.textContent = liveKcal();
  };
  tick();
  timer = window.setInterval(tick, 15000);
  for (const e of w.exercises) updateTyped(e.id);
}
actions["add-set"] = async (el) => {
  const form = el.closest<HTMLElement>(".setform")!;
  const reps = Number(form.querySelector<HTMLInputElement>('[data-f="reps"]')!.value);
  const weight = Number(form.querySelector<HTMLInputElement>('[data-f="kg"]')!.value.replace(",", ".") || "0");
  const w = await api<Workout>("POST", `/api/workout-exercises/${el.dataset.id}/sets`, { reps, weightKg: weight });
  // The question after the set (0.8). Asking about a new set drops the question about the one before: that set counts as skipped.
  const sets = w.exercises.find((e) => e.id === Number(el.dataset.id))?.sets ?? [];
  // 0.11: a rest after every set, following the chosen goal or else the reps. 0.12: with the question on, it starts
  // when the question is answered or skipped.
  const goal = w.exercises.find((e) => e.id === Number(el.dataset.id))?.goal ?? null;
  const restSec = GOAL_ROWS[effectiveGoal(goal, reps) ?? goalForReps(reps)].restSec;
  askRir = rirOn && sets.length ? { setId: sets[sets.length - 1].id, restSec, setNo: sets.length } : null;
  if (askRir) stopRest();
  else startRest(restSec, sets.length);
  await viewWorkout(w);
};
actions.goal = async (el) => {
  const goal = el.getAttribute("aria-pressed") === "true" ? null : el.dataset.g;
  await viewWorkout(await api<Workout>("PUT", `/api/workout-exercises/${el.dataset.we}/goal`, { goal }));
};
/** Called during the tap, so the browser allows the sound at the end of the rest. */
function startPendingRest() {
  if (askRir) startRest(askRir.restSec, askRir.setNo);
  askRir = null;
}
actions.rir = async (el) => {
  startPendingRest();
  await viewWorkout(await api<Workout>("PUT", `/api/sets/${el.dataset.set}/reps-left`, { repsLeft: Number(el.dataset.n) }));
};
actions["rir-skip"] = async () => {
  startPendingRest();
  if (current) await viewWorkout(await api<Workout>("GET", `/api/workouts/${current.id}`));
};

// The target percent of the estimated max for one exercise: on the exercise page and while logging a set. One value, saved on the server.
async function savePercent(el: HTMLElement, percent: number | null) {
  const exerciseId = Number(el.dataset.ex);
  try {
    const info = await api<TrainingInfo>("PUT", `/api/exercises/${exerciseId}/target`, { percent });
    if (el.dataset.ctx === "exercise") {
      if (exView && exView.id === exerciseId) Object.assign(exView, info);
      renderTrainCard();
    } else if (current) {
      for (const e of current.exercises) {
        if (e.exerciseId !== exerciseId || !e.hint) continue;
        Object.assign(e.hint, info);
        document.querySelector(`[data-hint="${e.id}"]`)?.replaceWith(htmlToElement(hintBlock(e)));
        updateTyped(e.id);
      }
    }
  } catch (err) {
    // Put the old value back
    if (el.dataset.ctx === "exercise") renderTrainCard();
    else if (current) {
      for (const e of current.exercises) {
        if (e.exerciseId === exerciseId) document.querySelector(`[data-hint="${e.id}"]`)?.replaceWith(htmlToElement(hintBlock(e)));
      }
      for (const e of current.exercises) updateTyped(e.id);
    }
    toast(errMsg(err));
  }
}
const htmlToElement = (html: string): Element => {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild!;
};
app.addEventListener("change", (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-pct]");
  if (!el) return;
  const value = (el as HTMLInputElement).value.trim();
  void savePercent(el, value === "" ? null : Number(value.replace(",", ".")));
});
actions["pct-reset"] = (el) => savePercent(el, null);
actions["del-set"] = async (el) => viewWorkout(await api<Workout>("DELETE", `/api/sets/${el.dataset.id}`));
actions["del-ex"] = async (el) => {
  if (confirm("Ta bort övningen och dess set?")) await viewWorkout(await api<Workout>("DELETE", `/api/workout-exercises/${el.dataset.id}`));
};
actions.discard = async () => {
  if (current && confirm("Släng hela passet?")) {
    await api("DELETE", `/api/workouts/${current.id}`);
    stopRest();
    await viewHome();
  }
};
actions.finish = async () => {
  if (!current) return;
  if (current.exercises.every((e) => e.sets.length === 0) && !confirm("Passet saknar set. Avsluta ändå?")) return;
  stopRest();
  await viewFinish(current);
};

const EFFORTS: [Effort, string][] = [["light", "Lätt"], ["normal", "Normal"], ["hard", "Tungt"], ["veryHard", "Mycket tungt"]];
let effort: Effort = "normal";
/** The effort the watch's heart rate suggests (0.7). It is only marked on the buttons; the user's own choice is never replaced. */
let suggestedEffort: Effort | null = null;
/** 0.8: the effort the answers to "reps kvar" suggest. It is preselected, since heart rate says little about heavy lifting. */
let repsSuggestedEffort: Effort | null = null;
/** When no weight was saved the weight field is optional: left empty, the workout finishes without calories as before. */
let finishHadNoWeight = false;
const parseDecimal = (s: string) => Number(s.trim().replace(",", "."));
const inputValue = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value;

/** 0.10: the effort chosen for the warm-up, and what its heart rate suggests. */
let warmupEffort: Effort = "normal";
let warmupSuggested: Effort | null = null;

/** The step between "Avsluta pass" and "Passet klart": effort, and when needed duration and body weight. */
let updateEffortButtons = () => {};
async function viewFinish(w: Workout) {
  const profile = await api<Profile>("GET", "/api/profile");
  const connected = profile.intervals.connected;
  clearTimer();
  askRir = null;
  // Reps left: the average of the answered sets; skipped sets are not counted (decided 6 December 2026).
  const allSets = w.exercises.flatMap((e) => e.sets);
  const answers = allSets.flatMap((s) => (s.repsLeft === null ? [] : [s.repsLeft]));
  const fromReps = suggestFromRepsLeft(answers);
  repsSuggestedEffort = profile.rirEnabled ? fromReps.suggestion : null;
  const repsNote = !profile.rirEnabled
    ? ""
    : fromReps.suggestion === null
      ? "Inga svar på reps kvar, så inget förslag därifrån."
      : `Förslag från reps kvar: ${EFFORTS.find(([k]) => k === fromReps.suggestion)![1]}, förvald. I snitt ${kg(fromReps.average!)} reps kvar (${answers.length} av ${allSets.length} set besvarade). Du väljer själv.`;
  effort = repsSuggestedEffort ?? "normal";
  suggestedEffort = null;
  warmupEffort = "normal";
  warmupSuggested = null;
  tab = "warmup";
  const warm = w.warmup;
  finishHadNoWeight = profile.weightKg === null;
  const openFor = strengthElapsed(w);
  const askDuration = openFor > ASK_DURATION_AFTER_SECONDS;
  const openText = `${Math.floor(openFor / 3600)} tim ${Math.floor((openFor % 3600) / 60)} min`;
  const buttons = EFFORTS.map(
    ([k, label]) =>
      `<button class="btn effort" data-act="effort" data-e="${k}"><b>${label}</b><span data-kcal="${k}"></span><small class="sug" data-sug="${k}" hidden>Förslag från pulsen</small><small class="sug" data-sugr="${k}" hidden>Förslag från reps kvar</small></button>`,
  ).join("");
  const strengthCard = `<div class="card"><b>${warm ? "Hur tung var styrkan?" : "Hur tungt var passet?"}</b><div class="efforts">${buttons}</div>${
    repsNote ? `<div class="muted" id="rir-note" role="status" style="margin-top:8px">${esc(repsNote)}</div>` : ""
  }${
    connected ? `<div class="muted" id="hr-note" role="status" style="margin-top:8px">Letar efter pulsdata från klockan…</div>` : ""
  }</div>`;
  const warmupPanel = () =>
    `<div class="card"><b>Hur tung var uppvärmningen?</b><div class="muted">${WARMUP_LABELS[warm!.type]} · ${fmtMin(warm!.lengthSec)}</div>
      <div class="efforts">${EFFORTS.map(
        ([k, label]) =>
          `<button class="btn effort wu" data-act="wu-effort" data-e="${k}"><b>${label}</b><span data-wkcal="${k}"></span><small data-wsug="${k}" hidden>Förslag från pulsen</small></button>`,
      ).join("")}</div>
      ${connected ? `<div class="muted" id="wu-hr-note" role="status" style="margin-top:8px">Letar efter pulsdata från klockan…</div>` : ""}</div>`;
  app.innerHTML = `
    <div class="topbar"><h2>Avsluta pass</h2><button class="linkbtn" data-act="back-workout">Tillbaka</button></div>
    ${warm ? `${tabBar()}${panel("warmup", warmupPanel())}${panel("strength", strengthCard)}<p class="muted" style="text-align:center">Välj nivå på båda flikarna.</p>` : strengthCard}
    ${
      askDuration
        ? `<div class="card"><b>Hur länge tränade du?</b><div class="muted">Passet har varit öppet i ${openText}.</div>
          <label class="muted" for="minutes">Minuter</label><input id="minutes" inputmode="numeric" autocomplete="off" value="${Math.floor(openFor / 60)}"></div>`
        : ""
    }
    ${
      connected
        ? `<div class="card"><b>Kroppsvikt</b><div class="muted" id="weight-note" role="status">Hämtar vikt från Intervals.icu…</div>
          <label class="muted" for="weight">Kg</label><input id="weight" inputmode="decimal" autocomplete="off" value="${profile.weightKg === null ? "" : kg(profile.weightKg)}"></div>`
        : profile.weightKg === null
        ? `<div class="card"><b>Kroppsvikt</b><div class="muted">Fyll i din vikt för att se kalorier. Den sparas på din profil.</div>
          <label class="muted" for="weight">Kg</label><input id="weight" inputmode="decimal" autocomplete="off"></div>`
        : profile.needsConfirm
          ? `<div class="card"><b>Stämmer din kroppsvikt?</b><div class="muted">Senast uppdaterad för över en månad sedan.</div>
          <label class="muted" for="weight">Kg</label><input id="weight" inputmode="decimal" autocomplete="off" value="${kg(profile.weightKg)}"></div>`
          : ""
    }
    <div id="err" class="error" role="alert"></div>
    <button class="btn p block" data-act="save-finish">Spara och avsluta</button>`;
  updateEffortButtons = () => {
    const typedWeight = inputValue("weight");
    const weight = typedWeight === undefined ? profile.weightKg : parseDecimal(typedWeight) || null;
    const seconds = askDuration ? Number(inputValue("minutes")) * 60 : openFor;
    for (const [k] of EFFORTS) {
      const out = app.querySelector<HTMLElement>(`[data-kcal="${k}"]`)!;
      out.textContent = weight !== null && seconds > 0 ? fmtKcal(kcal(k, weight, seconds)) : "";
    }
    if (warm) {
      for (const [k] of EFFORTS) {
        app.querySelector<HTMLElement>(`[data-wkcal="${k}"]`)!.textContent =
          weight !== null ? fmtKcal(warmupKcal(warm.type, k, weight, warm.lengthSec)) : "";
      }
      for (const b of app.querySelectorAll<HTMLElement>(".effort.wu")) {
        b.classList.toggle("p", b.dataset.e === warmupEffort);
        b.setAttribute("aria-pressed", String(b.dataset.e === warmupEffort));
        b.classList.toggle("suggested", b.dataset.e === warmupSuggested);
      }
      for (const t of app.querySelectorAll<HTMLElement>("[data-wsug]")) t.hidden = t.dataset.wsug !== warmupSuggested;
    }
    for (const b of app.querySelectorAll<HTMLElement>(".effort:not(.wu)")) {
      b.classList.toggle("p", b.dataset.e === effort);
      b.setAttribute("aria-pressed", String(b.dataset.e === effort));
      b.classList.toggle("suggested", b.dataset.e === suggestedEffort);
    }
    for (const tag of app.querySelectorAll<HTMLElement>("[data-sug]")) tag.hidden = tag.dataset.sug !== suggestedEffort;
    for (const tag of app.querySelectorAll<HTMLElement>("[data-sugr]")) tag.hidden = tag.dataset.sugr !== repsSuggestedEffort;
  };
  let weightTouched = false;
  document.getElementById("weight")?.addEventListener("input", () => (weightTouched = true));
  for (const id of ["minutes", "weight"]) document.getElementById(id)?.addEventListener("input", () => updateEffortButtons());
  updateEffortButtons();
  scrollTo(0, 0);
  if (connected) void loadSuggestion(w.id, "strength"); // runs next to the weight lookup below, not after it
  if (connected && warm) void loadSuggestion(w.id, "warmup");
  if (connected) {
    // The latest weight from Intervals.icu fills the field unless the user has already typed. It is saved when the workout is finished.
    const note = document.getElementById("weight-note")!;
    const stale = profile.needsConfirm ? " Din sparade vikt är över en månad gammal." : "";
    let text: string;
    try {
      const r = await api<{ status: string; weightKg?: number; date?: string; message?: string }>("GET", "/api/profile/intervals-weight");
      if (document.getElementById("weight-note") !== note) return; // the user has left the page
      if (r.status === "found" && r.weightKg !== undefined) {
        if (!weightTouched) $<HTMLInputElement>("weight").value = kg(r.weightKg);
        text = weightTouched ? "Ändrad av dig." : `Hämtad från Intervals.icu (${r.date}). Ändra vid behov.`;
        updateEffortButtons();
      } else if (r.status === "none") text = `Ingen vikt hittades i Intervals.icu de senaste 30 dagarna.${stale}`;
      else text = `${r.message ?? "Kunde inte hämta vikten."}${stale}`;
    } catch {
      text = `Kunde inte hämta vikten.${stale}`;
    }
    if (document.getElementById("weight-note") === note) note.textContent = text;
  }
}
/** Asks for an effort suggestion from the watch's heart rate. Read only. A late answer is dropped if the user has left the page. */
async function loadSuggestion(workoutId: number, part: Part) {
  const noteId = part === "warmup" ? "wu-hr-note" : "hr-note";
  const note = document.getElementById(noteId);
  if (!note) return;
  let text: string;
  let suggestion: Effort | null = null;
  try {
    const r = await api<EffortSuggestion>("GET", `/api/workouts/${workoutId}/effort-suggestion?part=${part}`);
    if (r.status === "found" && r.suggestion) {
      suggestion = r.suggestion;
      const label = EFFORTS.find(([k]) => k === r.suggestion)![1];
      text = `Förslag från pulsen: ${label}. ${Math.floor((r.share ?? 0) * 100)} % av pulstiden låg i zon 2 eller högre. Du väljer själv.`;
    } else if (r.status === "found") {
      text = r.hasHeart
        ? "Klockan har pulsdata men inga zontider, så inget förslag. Du väljer själv."
        : "Aktiviteten på klockan saknar pulsdata, så inget förslag. Du väljer själv.";
    } else if (r.status === "choose") {
      text = part === "warmup"
        ? "Klockans aktivitet behöver väljas för uppvärmningen (efter passet), så inget förslag."
        : "Flera styrkepass på klockan startade nära det här passet, så inget förslag.";
    }
    else if (r.status === "error") text = `${r.message ?? "Kunde inte hämta pulsdata."} Inget förslag.`;
    else text = "Ingen pulsdata från klockan än, så inget förslag. Du väljer själv.";
  } catch {
    text = "Kunde inte hämta pulsdata, så inget förslag.";
  }
  if (document.getElementById(noteId) !== note) return; // the user has left the page
  note.textContent = text;
  if (part === "warmup") warmupSuggested = suggestion;
  else suggestedEffort = suggestion;
  updateEffortButtons();
}
actions.effort = (el) => {
  effort = el.dataset.e as Effort;
  updateEffortButtons();
};
actions["wu-effort"] = (el) => {
  warmupEffort = el.dataset.e as Effort;
  updateEffortButtons();
};
actions["save-finish"] = async () => {
  if (!current) return;
  const body: { effort: Effort; warmupEffort?: Effort; minutes?: number; weightKg?: number } = { effort };
  if (current.warmup) body.warmupEffort = warmupEffort;
  const minutes = inputValue("minutes");
  if (minutes !== undefined) {
    if (!minutes.trim()) return toast("Ange hur länge du tränade.");
    body.minutes = Number(minutes);
  }
  const weight = inputValue("weight");
  if (weight !== undefined && !(finishHadNoWeight && weight.trim() === "")) body.weightKg = parseDecimal(weight);
  await viewSummary(await api<Workout>("POST", `/api/workouts/${current.id}/finish`, body));
};

/** The finished workout. Fetches the watch's calories on its own when Intervals.icu is connected. */
async function viewSummary(w: Workout) {
  editing = null;
  clearTimer();
  profileBack = async () => viewSummary(await api<Workout>("GET", `/api/workouts/${w.id}`));
  const profile = await api<Profile>("GET", "/api/profile");
  const fresh = (): PartState => ({ busy: false, note: "", candidates: null });
  const state: SummaryState = { w, connected: profile.intervals.connected, parts: { warmup: fresh(), strength: fresh() } };
  summary = state;
  tab = "warmup";
  renderSummary(state);
  scrollTo(0, 0);
  if (!state.connected) return;
  // One after the other: an activity used for one part is not offered for the other.
  if (w.caloriesSource !== "watch") await runWatch(state, "strength");
  if (summary === state && state.w.warmup && state.w.warmup.caloriesSource !== "watch") await runWatch(state, "warmup");
}

const kcalText = (calories: number | null, source: "watch" | "estimate" | null) =>
  calories === null ? null : source === "watch" ? fmtWatchKcal(calories) : fmtKcal(calories);
const sourceText = (source: "watch" | "estimate" | null) => (source === "watch" ? "från klockan" : source === "estimate" ? "uppskattning" : "");
const activityLabel = (type: string) =>
  WARMUP_TYPES.filter((t) => WARMUP_ACTIVITY_TYPES[t].includes(type)).map((t) => WARMUP_LABELS[t])[0] ??
  (type === "WeightTraining" ? "Styrketräning" : type || "Okänd typ");

/** Calories of the warm-up and the strength part together. A part without a number is named. */
function totalCalorieBox(w: Workout): string {
  const u = w.warmup!;
  const have = [
    { name: "uppvärmningen", calories: u.calories, source: u.caloriesSource },
    { name: "styrkan", calories: w.calories, source: w.caloriesSource },
  ].filter((p) => p.calories !== null);
  if (!have.length) {
    // Before a body weight is saved there is nothing to estimate from.
    return w.effort !== null ? calorieBox(null) : `<div class="card stat"><span class="muted">Kalorier totalt</span><span class="stat-value">–</span></div>`;
  }
  const sum = have.reduce((n, p) => n + p.calories!, 0);
  const text = have.every((p) => p.source === "watch") ? fmtWatchKcal(sum) : fmtKcal(sum);
  return `<div class="card stat"><span class="muted">Kalorier totalt${have.length === 1 ? ` · bara ${have[0].name}` : ""}</span><span class="stat-value">${text}</span></div>`;
}

/** The watch box of one part: fetching, choosing between activities, or the button. */
function watchCard(st: SummaryState, part: Part): string {
  const p = st.parts[part];
  const source = part === "warmup" ? st.w.warmup!.caloriesSource : st.w.caloriesSource;
  const startedAt = part === "warmup" ? st.w.warmup!.watchStartedAt : st.w.watchStartedAt;
  if (p.busy) return `<div class="card muted" role="status">Hämtar från klockan…</div>`;
  if (p.candidates) {
    const rows = p.candidates
      .map(
        (c) => `<div class="row" style="padding:6px 0"><span>${part === "warmup" ? `${esc(activityLabel(c.type))} · ` : ""}Start ${fmtTime(c.startedAt)} · <b>${fmtWatchKcal(c.calories)}</b></span>
          <button class="btn sm p" data-act="watch-pick" data-part="${part}" data-id="${esc(c.id)}">Använd</button></div>`,
      )
      .join("");
    const why =
      part === "warmup"
        ? `Appen hittade inte en tydlig aktivitet av typen ${WARMUP_LABELS[st.w.warmup!.type].toLowerCase()}. Välj vilken som är uppvärmningen, om någon.`
        : "Flera styrkepass på klockan startade nära det här passet. Välj vilket som är rätt.";
    return `<div class="card"><b>Välj aktivitet</b><div class="muted">${why}</div>${rows}</div>`;
  }
  const text =
    source === "watch" && startedAt !== null
      ? `Kalorierna kommer från klockan (passet startade ${fmtTime(startedAt)}).`
      : !st.connected
        ? "Lägg till Intervals.icu på profilsidan för att hämta kalorier från klockan."
        : p.note;
  return `<div class="card">${text ? `<div class="muted" role="status" style="margin-bottom:8px">${esc(text)}</div>` : ""}
    <button class="btn block" data-act="watch-fetch" data-part="${part}">${source === "watch" ? "Hämta igen" : "Hämta från klockan"}</button></div>`;
}

function renderSummary(st: SummaryState) {
  const w = st.w;
  const u = w.warmup;
  const showCalories = w.effort !== null || w.caloriesSource === "watch";
  const exercises = `<div class="card">${
    w.exercises.map((e) => `<div class="row" style="padding:3px 0"><span>${esc(e.nameSv)}</span><b>${fmtVolume(e.volume)}</b></div>`).join("") ||
    `<span class="muted">Inga övningar</span>`
  }</div>`;
  const strength = `${exercises}${watchCard(st, "strength")}${heartCard(w.heart)}`;
  const partInfo = (calories: number | null, source: "watch" | "estimate" | null, level: Effort | null) => {
    const line = (label: string, value: string) => `<div class="row" style="padding:3px 0"><span>${label}</span><b>${value}</b></div>`;
    return `${line(`Kalorier${source ? ` (${sourceText(source)})` : ""}`, kcalText(calories, source) ?? "–")}
      ${level ? line("Nivå", EFFORTS.find(([k]) => k === level)![1]) : ""}`;
  };
  const top = u
    ? totalCalorieBox(w)
    : showCalories
      ? calorieBox(kcalText(w.calories, w.caloriesSource), sourceText(w.caloriesSource))
      : "";
  const body = u
    ? `${tabBar()}
      ${panel(
        "warmup",
        `<div class="card"><b>${WARMUP_LABELS[u.type]} · ${fmtMin(u.lengthSec)}</b><div class="muted">Start ${fmtTime(u.startedAt)}</div>
          ${partInfo(u.calories, u.caloriesSource, u.effort)}</div>${watchCard(st, "warmup")}${heartCard(u.heart)}`,
      )}
      ${panel("strength", `<div class="card">${partInfo(w.calories, w.caloriesSource, w.effort)}</div>${strength}`)}`
    : strength;
  app.innerHTML = `
    <h2>Passet klart</h2>
    <div class="muted" style="margin:-8px 0 8px">${fmtDate(w.startedAt)}</div>
    <div class="stats"><div class="card stat"><span class="muted">Totalt lyft</span><span class="stat-value">${fmtVolume(w.totalVolume)}</span></div>
      ${top}</div>
    ${body}
    <button class="btn block" style="margin-bottom:8px" data-act="edit-workout">Ändra pass</button>
    <div id="err" class="error" role="alert"></div>
    <button class="btn p block" data-act="home">Klar</button>`;
}

/** Heart rate from the watch: average, max and time in each zone. Nothing is shown when the activity had none. */
function heartCard(h: HeartData | null): string {
  if (!h) return "";
  const line = (label: string, value: string) => `<div class="row" style="padding:3px 0"><span>${label}</span><b>${value}</b></div>`;
  const total = h.zones?.reduce((sum, z) => sum + z.seconds, 0) ?? 0;
  const zones = h.zones
    ? `<div class="muted" style="margin:8px 0 2px">Tid i pulszoner (min:sek)</div>` +
      // Only used zones are shown (0.8.1); they keep their own numbers.
      usedZones(h.zones)
        .map(({ zone: z, number }) => {
          const limit = z.limitBpm === null ? "" : ` <span class="muted">upp till ${Math.round(z.limitBpm)}</span>`;
          const pct = total > 0 ? Math.round((z.seconds / total) * 100) : 0;
          return `<div class="row" style="padding:3px 0"><span>Zon ${number}${limit}</span><b>${fmtMinSec(z.seconds)}</b></div>
            <div class="zbar" aria-hidden="true"><i style="width:${pct}%"></i></div>`;
        })
        .join("")
    : "";
  return `<div class="card"><b>Puls från klockan</b>
    ${h.avgBpm !== null ? line("Snittpuls", `${Math.round(h.avgBpm)} slag/min`) : ""}
    ${h.maxBpm !== null ? line("Maxpuls", `${Math.round(h.maxBpm)} slag/min`) : ""}
    ${zones}</div>`;
}

/** Asks the server for the watch's calories for one part. A late answer is dropped if the user has left the page. */
async function runWatch(st: SummaryState, part: Part, activityId?: string) {
  const p = st.parts[part];
  p.busy = true;
  p.candidates = null;
  p.note = "";
  renderSummary(st);
  let failed = "";
  try {
    const r = await api<WatchAnswer>("POST", `/api/workouts/${st.w.id}/watch`, { part, ...(activityId ? { activityId } : {}) });
    if (summary !== st) return;
    st.w = r.workout;
    if (r.status === "none") p.note = "Ingen klockdata hittades än. Den kan dyka upp när klockan har synkat.";
    else if (r.status === "choose") p.candidates = r.candidates ?? [];
    else if (r.status === "error") p.note = r.message ?? "Något gick fel.";
    else if (r.status === "not_connected") st.connected = false;
  } catch (e) {
    failed = errMsg(e);
  }
  if (summary !== st) return;
  p.busy = false;
  p.note ||= failed;
  renderSummary(st);
}
actions["watch-fetch"] = async (el) => {
  if (!summary) return;
  if (!summary.connected) return viewProfile(profileBack);
  await runWatch(summary, el.dataset.part as Part);
};
actions["watch-pick"] = async (el) => {
  if (summary) await runWatch(summary, el.dataset.part as Part, el.dataset.id);
};


// =====================================================================
// Change a finished workout (0.6)
// =====================================================================
const pad2 = (n: number) => String(n).padStart(2, "0");
/** The value format of <input type="datetime-local">, in the phone's own time. */
const toLocalInput = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
let editEffort: Effort | null = null;

function viewEdit(w: Workout, note = "") {
  clearTimer();
  editing = w;
  profileBack = async () => viewEdit(await api<Workout>("GET", `/api/workouts/${w.id}`));
  const finishedAt = w.finishedAt ?? w.startedAt;
  const u = w.warmup;
  const strengthAt = w.strengthStartedAt ?? w.startedAt;
  const lengthMin = Math.max(1, Math.round((finishedAt - w.startedAt) / 60));
  const strengthMin = Math.max(1, Math.round((finishedAt - strengthAt) / 60));
  editEffort = w.effort;
  const effortButtons = EFFORTS.map(
    ([k, label]) =>
      `<button class="btn ${k === editEffort ? "p" : ""}" data-act="edit-effort" data-e="${k}" aria-pressed="${k === editEffort}">${label}</button>`,
  ).join("");
  const calories = kcalText(w.calories, w.caloriesSource);
  const source = sourceText(w.caloriesSource);
  const strengthStartCard = `<div class="card"><b>Styrkans starttid</b>
        <input id="edit-strength-start" type="datetime-local" value="${toLocalInput(strengthAt)}" aria-label="Styrkans starttid" style="margin-top:8px">
        <button class="btn p block" data-act="edit-save-strength">Spara styrkans starttid</button></div>`;
  const warmupBlock = u
    ? `${warmupCard(u, `<button class="btn block" data-act="edit-warmup">Ändra uppvärmningen</button>`)}
      <div class="card"><b>Hur tung var uppvärmningen?</b><div class="efforts">${EFFORTS.map(
        ([k, label]) => `<button class="btn ${k === u.effort ? "p" : ""}" data-act="edit-wu-effort" data-e="${k}" aria-pressed="${k === u.effort}">${label}</button>`,
      ).join("")}</div></div>
      ${strengthStartCard}`
    : `<button class="btn block" style="margin-bottom:10px" data-act="edit-warmup">+ Lägg till uppvärmning</button>${strengthAt !== w.startedAt ? strengthStartCard : ""}`;
  const cards = w.exercises
    .map((e) => {
      const rows = e.sets
        .map(
          (s, i) => `<div class="seteditrow" data-set="${s.id}"><span class="muted">Set ${i + 1}</span>
          <input type="number" inputmode="numeric" min="1" data-f="reps" value="${s.reps}" aria-label="Reps">
          <input type="number" inputmode="decimal" step="0.5" min="0" data-f="kg" value="${kg(s.weightKg).replace(",", ".")}" aria-label="Kg">
          <button class="btn sm p" data-act="edit-save-set" data-id="${s.id}">Spara</button>
          <button class="linkbtn" data-act="edit-del-set" data-id="${s.id}" aria-label="Ta bort set">✕</button></div>`,
        )
        .join("");
      return `<div class="card">
        <div class="row"><button class="namebtn" data-act="ex-from-workout" data-id="${e.exerciseId}">${esc(e.nameSv)}</button><button class="linkbtn" data-act="edit-del-ex" data-id="${e.id}">Ta bort</button></div>
        <div class="muted">Lyft: <b>${fmtVolume(e.volume)}</b></div>
        ${rows || `<div class="muted">Inga set</div>`}
        <div class="setform" data-we="${e.id}">
          <div><label>Reps</label><input type="number" inputmode="numeric" min="1" data-f="reps"></div>
          <div><label>Kg</label><input type="number" inputmode="decimal" step="0.5" min="0" data-f="kg"></div>
          <button class="btn p" style="align-self:end" data-act="edit-add-set" data-id="${e.id}">+ Set</button>
        </div></div>`;
    })
    .join("");
  app.innerHTML = `
    <div class="topbar"><h2>Ändra pass</h2><button class="linkbtn" data-act="edit-done">Klar</button></div>
    ${note ? `<div class="muted" role="status" style="margin-bottom:8px">${esc(note)}</div>` : ""}
    <div class="stats"><div class="card stat"><span class="muted">Totalt lyft</span><span class="stat-value">${fmtVolume(w.totalVolume)}</span></div>
      ${u ? totalCalorieBox(w) : calories === null ? `<div class="card stat"><span class="muted">Kalorier</span><span class="stat-value">–</span></div>` : calorieBox(calories, source)}</div>
    <div class="card"><b>Starttid</b>
      <div class="muted" style="margin:4px 0 8px">Sluttiden följer med, så passet behåller sin längd (${lengthMin} min).${u ? " Uppvärmningen och styrkans start flyttas lika mycket." : ""} Kalorier som redan hämtats från klockan ligger kvar tills du trycker på "Hämta igen" på sidan Passet klart.</div>
      <input id="edit-start" type="datetime-local" value="${toLocalInput(w.startedAt)}" aria-label="Starttid">
      <button class="btn p block" data-act="edit-save-start">Spara starttid</button></div>
    ${warmupBlock}
    <div class="card"><b>${u ? "Hur tung var styrkan?" : "Hur tungt var passet?"}</b>
      <div class="efforts">${effortButtons}</div>
      <label class="muted" for="edit-minutes" style="display:block;margin-top:10px">Minuter tränat</label>
      <input id="edit-minutes" inputmode="numeric" autocomplete="off" value="${w.durationSec !== null ? Math.max(1, Math.round(w.durationSec / 60)) : strengthMin}">
      <button class="btn p block" data-act="edit-save-effort">Spara</button>
      ${w.caloriesSource === "watch" ? `<div class="muted" style="margin-top:8px">Visade kalorier kommer från klockan. Ansträngning och minuter ändrar bara uppskattningen som ligger bakom.</div>` : ""}</div>
    ${cards}
    <button class="btn block" style="margin-bottom:8px" data-act="edit-pick">+ Lägg till övning</button>
    <button class="btn p block" data-act="edit-done">Klar</button>
    <div class="row"><span></span><button class="linkbtn danger" data-act="edit-delete">Ta bort hela passet</button></div>
    <div id="err" class="error" role="alert"></div>`;
  scrollTo(0, 0);
}
const editId = () => {
  if (!editing) throw new Error("Inget pass är öppet för ändring.");
  return editing.id;
};
actions["edit-workout"] = async () => {
  if (!summary) return;
  viewEdit(await api<Workout>("GET", `/api/workouts/${summary.w.id}`));
};
actions["edit-done"] = async () => viewSummary(await api<Workout>("GET", `/api/workouts/${editId()}`));
actions["edit-pick"] = () => viewPicker();
actions["edit-effort"] = (el) => {
  editEffort = el.dataset.e as Effort;
  for (const b of app.querySelectorAll<HTMLElement>('[data-act="edit-effort"]')) {
    b.classList.toggle("p", b.dataset.e === editEffort);
    b.setAttribute("aria-pressed", String(b.dataset.e === editEffort));
  }
};
actions["edit-save-start"] = async () => {
  const w = editing;
  if (!w) return;
  const value = inputValue("edit-start") ?? "";
  if (!value) return toast("Ange en starttid.");
  if (value === toLocalInput(w.startedAt)) return toast("Starttiden är oförändrad.");
  const startedAt = Math.floor(new Date(value).getTime() / 1000);
  if (!Number.isFinite(startedAt)) return toast("Ogiltig starttid.");
  viewEdit(await api<Workout>("PATCH", `/api/workouts/${w.id}`, { startedAt }), "Starttiden är sparad.");
};
actions["edit-warmup"] = async () => viewWarmup(await api<Workout>("GET", `/api/workouts/${editId()}`), "edit");
actions["edit-wu-effort"] = async (el) =>
  viewEdit(await api<Workout>("PATCH", `/api/workouts/${editId()}`, { warmupEffort: el.dataset.e }), "Sparat.");
actions["edit-save-strength"] = async () => {
  const w = editing;
  if (!w) return;
  const value = inputValue("edit-strength-start") ?? "";
  if (!value) return toast("Ange en starttid.");
  if (value === toLocalInput(w.strengthStartedAt ?? w.startedAt)) return toast("Starttiden är oförändrad.");
  const strengthStartedAt = Math.floor(new Date(value).getTime() / 1000);
  if (!Number.isFinite(strengthStartedAt)) return toast("Ogiltig starttid.");
  viewEdit(await api<Workout>("PATCH", `/api/workouts/${w.id}`, { strengthStartedAt }), "Styrkans starttid är sparad.");
};
actions["edit-save-effort"] = async () => {
  const w = editing;
  if (!w) return;
  if (!editEffort) return toast("Välj hur tungt passet var.");
  const body: { effort: Effort; minutes?: number } = { effort: editEffort };
  const minutes = (inputValue("edit-minutes") ?? "").trim();
  if (minutes) body.minutes = Number(minutes);
  viewEdit(await api<Workout>("PATCH", `/api/workouts/${w.id}`, body), "Sparat.");
};
actions["edit-save-set"] = async (el) => {
  const row = el.closest<HTMLElement>(".seteditrow")!;
  const reps = Number(row.querySelector<HTMLInputElement>('[data-f="reps"]')!.value);
  const weight = parseDecimal(row.querySelector<HTMLInputElement>('[data-f="kg"]')!.value || "0");
  viewEdit(await api<Workout>("PATCH", `/api/sets/${el.dataset.id}`, { reps, weightKg: weight }), "Setet är sparat.");
};
actions["edit-del-set"] = async (el) => {
  if (confirm("Ta bort setet?")) viewEdit(await api<Workout>("DELETE", `/api/sets/${el.dataset.id}`), "Setet är borttaget.");
};
actions["edit-del-ex"] = async (el) => {
  if (confirm("Ta bort övningen och dess set?")) viewEdit(await api<Workout>("DELETE", `/api/workout-exercises/${el.dataset.id}`), "Övningen är borttagen.");
};
actions["edit-add-set"] = async (el) => {
  const form = el.closest<HTMLElement>(".setform")!;
  const reps = Number(form.querySelector<HTMLInputElement>('[data-f="reps"]')!.value);
  const weight = parseDecimal(form.querySelector<HTMLInputElement>('[data-f="kg"]')!.value || "0");
  viewEdit(await api<Workout>("POST", `/api/workout-exercises/${el.dataset.id}/sets`, { reps, weightKg: weight }), "Setet är tillagt.");
};
actions["edit-delete"] = async () => {
  const id = editId();
  if (!confirm("Ta bort hela passet? Det går inte att ångra.")) return;
  await api("DELETE", `/api/workouts/${id}`);
  await viewHome();
};

// profile
let profileBack: () => void | Promise<void> = () => viewHome();
let profileReturn: () => void | Promise<void> = () => viewHome();
type Saved = "" | "weight" | "intervals" | "removed" | "training" | "window" | "api-mode" | "api-key" | "api-removed";
/** 0.14: a new key is shown on the profile page once, right after it was made, and is then dropped from memory. */
let newApiKey: string | null = null;
async function viewProfile(back: () => void | Promise<void>, saved: Saved = "") {
  const [p] = await Promise.all([api<Profile>("GET", "/api/profile"), loadMeta()]);
  clearTimer();
  profileReturn = back;
  const shownKey = newApiKey;
  newApiKey = null;
  const iv = p.intervals;
  const status = (text: string) => `<div class="muted" role="status" style="margin-top:8px">${text}</div>`;
  const training = `<div class="card"><b>Träning</b>
      <label class="muted" for="pct" style="display:block;margin-top:6px">Standardmål, procent av uppskattad max</label>
      <input id="pct" type="number" inputmode="numeric" min="${MIN_TARGET_PERCENT}" max="${MAX_TARGET_PERCENT}" step="1" autocomplete="off" value="${p.targetPercent}">
      <div class="muted" style="margin-bottom:8px">Förslaget på vikt är den här procenten av din uppskattade max (${MIN_TARGET_PERCENT} till ${MAX_TARGET_PERCENT}). Du kan ändra procenten för varje övning.</div>
      <label class="check"><input id="rir" type="checkbox" ${p.rirEnabled ? "checked" : ""}> Fråga hur många reps jag hade kvar efter varje set</label>
      <button class="btn p block" data-act="save-training">Spara</button>
      ${saved === "training" ? status("Sparat.") : ""}</div>`;
  const apiCard = `<div class="card"><b>Träningsminuter till andra program</b>
      <div class="muted" style="margin:4px 0 8px">Andra program, till exempel dina tamagotchis, kan hämta dina träningsminuter per dag. De anropar <span style="word-break:break-all">${esc(location.origin)}/api/v1/minutes</span> och skickar din nyckel i rubriken <span style="word-break:break-all">Authorization: Bearer …</span>. Nyckeln ger bara läsning av minuterna, ingenting annat i appen.</div>
      ${shownKey ? `<div class="muted">Din nyckel. Den visas bara nu, spara den på ett säkert ställe:</div>
        <div id="api-key-shown" style="word-break:break-all;user-select:all;margin:6px 0;font-family:monospace">${esc(shownKey)}</div>
        <button class="btn block" style="margin-bottom:8px" data-act="api-key-copy">Kopiera nyckeln</button>` : ""}
      ${p.api.hasKey ? `<div class="muted" style="margin-bottom:8px">Du har en nyckel${p.api.createdAt === null ? "" : `, skapad ${fmtDate(p.api.createdAt)}`}. Den visas inte igen.</div>` : `<div class="muted" style="margin-bottom:8px">Du har ingen nyckel än.</div>`}
      <button class="btn p block" data-act="api-key-make" data-has="${p.api.hasKey ? 1 : 0}">${p.api.hasKey ? "Byt nyckel" : "Skapa nyckel"}</button>
      ${p.api.hasKey ? `<button class="linkbtn danger" data-act="api-key-remove">Ta bort nyckeln</button>` : ""}
      ${saved === "api-key" ? status("Ny nyckel skapad.") : saved === "api-removed" ? status("Nyckeln är borttagen.") : ""}
      <label class="muted" for="api-mode" style="display:block;margin-top:12px">Flera pass samma dag</label>
      <select id="api-mode">
        <option value="sum" ${p.api.mode === "sum" ? "selected" : ""}>Lägg ihop minuterna per dag</option>
        <option value="each" ${p.api.mode === "each" ? "selected" : ""}>Visa varje pass för sig</option>
      </select>
      <button class="btn p block" data-act="api-mode-save">Spara</button>
      ${saved === "api-mode" ? status("Sparat.") : ""}</div>`;
  app.innerHTML = `
    <div class="topbar"><h2>Profil</h2><button class="linkbtn" data-act="profile-back">Tillbaka</button></div>
    <div class="card"><label class="muted" for="weight">Kroppsvikt (kg)</label>
      <input id="weight" inputmode="decimal" autocomplete="off" value="${p.weightKg === null ? "" : kg(p.weightKg)}">
      ${p.updatedAt === null ? "" : `<div class="muted" style="margin-bottom:8px">Senast uppdaterad: ${fmtDate(p.updatedAt)}</div>`}
      ${iv.connected ? `<button class="btn block" style="margin-bottom:8px" data-act="profile-weight-fetch">Hämta från Intervals.icu</button>
      <div class="muted" id="weight-note" role="status" style="margin-bottom:8px"></div>` : ""}
      <button class="btn p block" data-act="save-profile">Spara</button>
      ${saved === "weight" ? status("Sparat.") : ""}</div>
    <p class="muted">Kroppsvikten används för att uppskatta kalorier.</p>
    ${training}
    <div class="card"><b>Klockdata</b>
      <label class="muted" for="window" style="display:block;margin-top:6px">Sök så här många minuter före och efter starttiden</label>
      <input id="window" type="number" inputmode="numeric" min="${MIN_WINDOW_MINUTES}" max="${MAX_WINDOW_MINUTES}" step="1" autocomplete="off" value="${p.watchWindowMin}">
      <div class="muted" style="margin:4px 0 8px">Gäller både uppvärmning och styrka.</div>
      <button class="btn p block" data-act="save-window">Spara</button>
      ${saved === "window" ? status("Sparat.") : ""}</div>
    ${apiCard}
    <div class="card"><b>Klockan via Intervals.icu</b>
      <div class="muted" style="margin:4px 0 8px">Appen hämtar aktiva kalorier och puls för dina styrkepass och uppvärmningar från Intervals.icu. Den bara läser, och skickar eller ändrar ingenting där.</div>
      ${iv.connected ? `<div class="muted" style="margin-bottom:8px">Ansluten med athlete-ID ${esc(iv.athleteId)}. Nyckeln visas inte.</div>` : ""}
      <label class="muted" for="iv-key">API-nyckel</label>
      <input id="iv-key" type="password" autocomplete="off" autocapitalize="none" placeholder="${iv.connected ? "Sparad. Lämna tomt för att behålla." : ""}">
      <label class="muted" for="iv-id">Athlete-ID</label>
      <input id="iv-id" autocomplete="off" autocapitalize="none" placeholder="i123456" value="${esc(iv.athleteId ?? "")}">
      <div class="muted" style="margin-bottom:8px">Båda finns i Intervals.icu under Settings, Developer Settings.</div>
      <button class="btn p block" data-act="save-intervals">Spara</button>
      ${iv.connected ? `<button class="linkbtn danger" data-act="remove-intervals">Ta bort nyckeln</button>` : ""}
      ${saved === "intervals" ? status("Sparat.") : saved === "removed" ? status("Nyckeln är borttagen.") : ""}</div>
    <p class="muted srcline">OpenStrength är fri programvara (AGPL-3.0-or-later). <a href="${esc(meta.sourceUrl)}" target="_blank" rel="noopener">Källkod</a></p>
    <div id="err" class="error" role="alert"></div>`;
  scrollTo(0, 0);
}
actions.profile = () => viewProfile(() => viewHome());
actions["profile-from-workout"] = () => viewProfile(profileBack);
actions["profile-back"] = () => profileReturn();
/** Fills in the weight field with the latest weight from Intervals.icu. Nothing is saved until the user presses "Spara". */
actions["profile-weight-fetch"] = async (el) => {
  const note = document.getElementById("weight-note");
  if (!note) return;
  const button = el as HTMLButtonElement;
  button.disabled = true;
  note.textContent = "Hämtar vikt från Intervals.icu…";
  let text: string;
  try {
    const r = await api<{ status: string; weightKg?: number; date?: string; message?: string }>("GET", "/api/profile/intervals-weight");
    if (document.getElementById("weight-note") !== note) return; // the user has left the page
    if (r.status === "found" && r.weightKg !== undefined) {
      $<HTMLInputElement>("weight").value = kg(r.weightKg);
      text = `Hämtad från Intervals.icu (${r.date}). Tryck på Spara för att spara den.`;
    } else if (r.status === "none") text = "Ingen vikt hittades i Intervals.icu de senaste 30 dagarna.";
    else text = r.message ?? "Kunde inte hämta vikten.";
  } catch (e) {
    text = errMsg(e);
  }
  if (document.getElementById("weight-note") === note) {
    note.textContent = text;
    button.disabled = false;
  }
};
actions["save-profile"] = async () => {
  await api("PUT", "/api/profile", { weightKg: parseDecimal(inputValue("weight") ?? "") });
  await viewProfile(profileReturn, "weight");
};
actions["save-training"] = async () => {
  const pct = (inputValue("pct") ?? "").trim();
  await api("PUT", "/api/profile/training", {
    targetPercent: pct === "" ? undefined : Number(pct.replace(",", ".")),
    rirEnabled: (document.getElementById("rir") as HTMLInputElement | null)?.checked ?? true,
  });
  await viewProfile(profileReturn, "training");
};
actions["save-window"] = async () => {
  await api("PUT", "/api/profile/watch-window", { minutes: Number((inputValue("window") ?? "").trim() || NaN) });
  await viewProfile(profileReturn, "window");
};
actions["save-intervals"] = async () => {
  await api("PUT", "/api/profile/intervals", { apiKey: inputValue("iv-key") ?? "", athleteId: inputValue("iv-id") ?? "" });
  await viewProfile(profileReturn, "intervals");
};
// 0.14: the key of the training-minutes API. A new key replaces the old one, which stops working at once.
actions["api-key-make"] = async (el) => {
  if (el.dataset.has === "1" && !confirm("Byta nyckel? Den gamla slutar fungera direkt, så program som använder den måste få den nya.")) return;
  newApiKey = (await api<{ key: string }>("POST", "/api/profile/api-key")).key;
  await viewProfile(profileReturn, "api-key");
};
actions["api-key-remove"] = async () => {
  if (!confirm("Ta bort nyckeln? Program som använder den slutar få minuter.")) return;
  await api("DELETE", "/api/profile/api-key");
  await viewProfile(profileReturn, "api-removed");
};
actions["api-key-copy"] = async (el) => {
  const text = document.getElementById("api-key-shown")?.textContent ?? "";
  try {
    await navigator.clipboard.writeText(text);
    el.textContent = "Kopierad";
  } catch {
    el.textContent = "Kunde inte kopiera, markera nyckeln och kopiera själv";
  }
};
actions["api-mode-save"] = async () => {
  await api("PUT", "/api/profile/api-mode", { mode: $<HTMLSelectElement>("api-mode").value });
  await viewProfile(profileReturn, "api-mode");
};
actions["remove-intervals"] = async () => {
  if (!confirm("Ta bort nyckeln? Kalorier som redan hämtats ligger kvar.")) return;
  await api("DELETE", "/api/profile/intervals");
  await viewProfile(profileReturn, "removed");
};

// exercise picker
let pickQ = "";
let pickMuscle = "";
async function viewPicker() {
  clearTimer();
  await loadMeta();
  const chips = Object.entries(meta.muscles)
    .map(([k, v]) => `<button class="tag ${pickMuscle === k ? "on" : ""}" data-act="muscle" data-m="${esc(k)}">${esc(v)}</button>`)
    .join("");
  app.innerHTML = `
    <div class="topbar"><h2>Välj övning</h2><button class="linkbtn" data-act="back-workout">Tillbaka</button></div>
    <input id="q" placeholder="Sök övning…" value="${esc(pickQ)}" autocomplete="off">
    <div class="chips">${chips}</div>
    <div id="list"></div><div id="err" class="error"></div>`;
  let t: number | undefined;
  $<HTMLInputElement>("q").addEventListener("input", (e) => {
    pickQ = (e.target as HTMLInputElement).value;
    clearTimeout(t);
    t = window.setTimeout(loadPickList, 200);
  });
  await loadPickList();
}
/** One exercise card in the picker. The star is at the far right; it is its own button, so tapping it does not add the exercise. */
const pickCard = (e: Exercise) => {
  const muscles = [...e.primaryMuscles, ...e.secondaryMuscles].map((m) => meta.muscles[m] ?? m).join(" · ");
  const fav = !!e.favorite;
  return `<div class="card" data-act="add-ex" data-id="${e.id}" style="cursor:pointer"><div class="cardrow"><div><b>${esc(e.nameSv)}</b>
    <div class="muted">${esc(muscles || "–")}</div></div>
    <button class="star" data-act="fav" data-id="${e.id}" data-on="${fav ? 1 : 0}" aria-pressed="${fav}" aria-label="${fav ? "Ta bort från favoriter" : "Lägg till som favorit"}">${fav ? "★" : "☆"}</button></div></div>`;
};
async function loadPickList() {
  // Without a search or a muscle filter the list starts with "Favoriter" and "Mest använda" (0.8).
  const filtering = pickQ.trim() !== "" || pickMuscle !== "";
  const [list, quick] = await Promise.all([
    api<Exercise[]>("GET", `/api/exercises?q=${encodeURIComponent(pickQ)}&muscle=${encodeURIComponent(pickMuscle)}`),
    filtering ? Promise.resolve<QuickLists | null>(null) : api<QuickLists>("GET", "/api/exercises/quick"),
  ]);
  const el = document.getElementById("list");
  if (!el) return;
  const section = (title: string, items: Exercise[]) => (items.length ? `<h3 class="sect">${title}</h3>${items.map(pickCard).join("")}` : "");
  const top = quick ? section("Favoriter", quick.favorites) + section("Mest använda", quick.mostUsed) : "";
  const all = list.map(pickCard).join("");
  el.innerHTML = all ? `${top}${top ? `<h3 class="sect">Alla övningar</h3>` : ""}${all}` : `${top}<div class="muted">Inga träffar.</div>`;
}
actions.fav = async (el) => {
  await api("PUT", `/api/exercises/${el.dataset.id}/favorite`, { favorite: el.dataset.on !== "1" });
  const y = scrollY;
  await loadPickList();
  scrollTo(0, y);
};
actions.pick = () => viewPicker();
actions.muscle = async (el) => {
  pickMuscle = pickMuscle === el.dataset.m ? "" : el.dataset.m!;
  await viewPicker();
};
actions["back-workout"] = async () => {
  if (plans.editing()) return plans.show();
  if (editing) return viewEdit(await api<Workout>("GET", `/api/workouts/${editing.id}`));
  const w = await api<Workout | null>("GET", "/api/workouts/active");
  if (w) await viewWorkout(w);
  else await viewHome();
};
actions["add-ex"] = async (el) => {
  // 0.13: the next visit to the picker starts without the old search and muscle filter.
  pickQ = "";
  pickMuscle = "";
  if (plans.editing()) return plans.addExercise(Number(el.dataset.id));
  if (editing) {
    const w = await api<Workout>("POST", `/api/workouts/${editing.id}/exercises`, { exerciseId: Number(el.dataset.id) });
    return viewEdit(w, "Övningen är tillagd.");
  }
  if (!current) return;
  const w = await api<Workout>("POST", `/api/workouts/${current.id}/exercises`, { exerciseId: Number(el.dataset.id) });
  await viewWorkout(w);
};

// muscle statistics
type Period = "7" | "30" | "all";
let period: Period = "7";
const daysAgo = (d: number | null) =>
  d === null ? "aldrig som huvudmuskel" : d === 0 ? "idag" : d === 1 ? "1 dag sedan" : `${d} dagar sedan`;

async function viewStats() {
  clearTimer();
  const [stats] = await Promise.all([api<MuscleStat[]>("GET", `/api/stats?period=${period}`), loadMeta()]);
  const fills: Fills = {};
  for (const s of stats) if (s.level) fills[s.muscle] = `l${s.level}`;
  const tabs = ([["7", "7 dagar"], ["30", "30 dagar"], ["all", "Allt"]] as const)
    .map(([k, v]) => `<button class="btn ${period === k ? "p" : ""}" data-act="period" data-p="${k}" aria-pressed="${period === k}">${v}</button>`)
    .join("");
  app.innerHTML = `
    <div class="topbar"><h2>Muskelstatistik</h2><button class="linkbtn" data-act="home">Tillbaka</button></div>
    <div class="nav">${tabs}</div>
    ${bodyDrawing(fills)}
    ${legend([["skin", "Inget"], ["l1", "Lite"], ["l2", "Mellan"], ["l3", "Mycket"]])}
    <p class="muted">Hjälpmuskler räknas som halva, både för set och kilo.</p>
    ${stats
      .map(
        (s) => `<div class="card"><div class="row"><b>${esc(muscleName(s.muscle))}</b><span>${kg(s.sets)} set · ${fmtVolume(s.kg)}</span></div>
        <div class="muted">Senast: ${daysAgo(s.daysSince)}</div></div>`,
      )
      .join("")}
    <div id="err" class="error"></div>`;
}
actions.stats = () => viewStats();
actions.period = async (el) => {
  period = el.dataset.p as Period;
  await viewStats();
};

// exercise list and exercise page
let listQ = "";
let listMuscle = "";
const equipmentName = (e: string | null) => (e ? (meta.equipment[e] ?? e) : "–");

async function viewExercises() {
  clearTimer();
  await loadMeta();
  const options = Object.entries(meta.muscles)
    .map(([k, v]) => `<option value="${esc(k)}" ${listMuscle === k ? "selected" : ""}>${esc(v)}</option>`)
    .join("");
  app.innerHTML = `
    <div class="topbar"><h2>Övningar</h2><button class="linkbtn" data-act="home">Tillbaka</button></div>
    <input id="lq" placeholder="Sök övning" aria-label="Sök övning" value="${esc(listQ)}" autocomplete="off">
    <select id="lm" aria-label="Muskel"><option value="">Alla muskler</option>${options}</select>
    <div id="list"></div><div id="err" class="error"></div>`;
  let t: number | undefined;
  const reload = () => void loadExerciseList().catch((e) => toast(errMsg(e)));
  $<HTMLInputElement>("lq").addEventListener("input", (e) => {
    listQ = (e.target as HTMLInputElement).value;
    clearTimeout(t);
    t = window.setTimeout(reload, 200);
  });
  $<HTMLSelectElement>("lm").addEventListener("change", (e) => {
    listMuscle = (e.target as HTMLSelectElement).value;
    reload();
  });
  await loadExerciseList();
}
async function loadExerciseList() {
  const list = await api<Exercise[]>("GET", `/api/exercises?q=${encodeURIComponent(listQ)}&muscle=${encodeURIComponent(listMuscle)}`);
  const el = document.getElementById("list");
  if (!el) return;
  const cards = list
    .map((e) => {
      const info = [e.primaryMuscles.map(muscleName).join(", "), e.equipment ? equipmentName(e.equipment) : ""].filter(Boolean).join(" · ");
      return `<div class="card" data-act="ex-from-list" data-id="${e.id}" style="cursor:pointer"><b>${esc(e.nameSv)}</b>
        <div class="muted">${esc(info || "–")}</div></div>`;
    })
    .join("");
  const more = list.length >= 300 ? `<div class="muted">Visar de 300 första. Sök för att hitta fler.</div>` : "";
  el.innerHTML = cards ? cards + more : `<div class="muted">Inga träffar.</div>`;
}

/** The exercise page that is on screen (0.8), so the weight block can be redrawn after the percent changes. */
let exView: ExerciseDetail | null = null;
const starLabel = (fav: boolean) => `${fav ? "★" : "☆"} Favorit`;
/** 0.12: the Swedish instructions, with the note under them. Exercises added by the admin have none. */
function howCard(ex: ExerciseDetail): string {
  if (!ex.instructions.length) return "";
  return `<div class="card"><b>Så gör du</b><ol style="padding-left:20px;margin:8px 0">${ex.instructions.map((s) => `<li style="margin-bottom:4px">${esc(s)}</li>`).join("")}</ol>
    ${ex.warning ? `<div class="hint"><b>Obs! Håll koll på detta</b><div>${esc(ex.warning)}</div></div>` : ""}</div>`;
}
/** Estimated max, target percent and recommended weight for this exercise. The percent is the same one as while logging a set. */
function trainCard(ex: ExerciseDetail): string {
  const max =
    ex.estimatedMax === null
      ? `<div class="muted">Ingen uppskattad max än. Den räknas från ditt bästa set på högst 10 reps i ett avslutat pass de senaste 90 dagarna.</div>`
      : `<div>${ex.maxIsTested ? "Testat max" : "Uppskattad max"}: <b>ca ${kg(ex.estimatedMax)} kg</b></div>
        <div>Förslag på vikt: <b>${ex.recommendedKg === null ? "–" : `${kg(ex.recommendedKg)} kg`}</b> <span class="muted">(avrundat till närmaste 2,5 kg)</span></div>`;
  return `<div class="card" id="train"><b>Vikt och procent av max</b>
    ${max}
    <div class="pctrow"><label class="muted">Mål <input type="number" inputmode="numeric" min="${MIN_TARGET_PERCENT}" max="${MAX_TARGET_PERCENT}" step="1"
      data-pct="${ex.targetIsCustom ? "own" : "default"}" data-ctx="exercise" data-ex="${ex.id}" value="${ex.targetPercent}" aria-label="Mål i procent av max"> % av max</label>
      ${ex.targetIsCustom ? `<button class="linkbtn" data-act="pct-reset" data-ctx="exercise" data-ex="${ex.id}">Använd standard</button>` : ""}</div>
    <div class="muted">${ex.targetIsCustom ? "Din egen procent för den här övningen." : "Standardprocenten från din profil."}</div></div>`;
}
function renderTrainCard() {
  const el = document.getElementById("train");
  if (el && exView) el.replaceWith(htmlToElement(trainCard(exView)));
}
actions["fav-ex"] = async (el) => {
  if (!exView) return;
  const on = !exView.favorite;
  await api("PUT", `/api/exercises/${exView.id}/favorite`, { favorite: on });
  exView.favorite = on;
  el.textContent = starLabel(on);
  el.classList.toggle("p", on);
  el.setAttribute("aria-pressed", String(on));
};

async function viewExercise(id: string, backAct: "exercises" | "back-workout") {
  clearTimer();
  const [ex] = await Promise.all([api<ExerciseDetail>("GET", `/api/exercises/${id}`), loadMeta()]);
  exView = ex;
  const fills: Fills = {};
  for (const m of ex.secondaryMuscles) fills[m] = "l1";
  for (const m of ex.primaryMuscles) fills[m] = "l3";
  const names = (list: string[]) => esc(list.map(muscleName).join(", ") || "–");
  const history = ex.last
    ? `<p class="muted">Senast du gjorde övningen: ${fmtDate(ex.last.startedAt)}</p>
      <div class="card">${ex.last.sets.map((s, i) => `<div>Set ${i + 1}: ${s.reps} × ${kg(s.weightKg)} kg</div>`).join("")}</div>`
    : `<p class="muted">Du har inte gjort övningen i något avslutat pass än.</p>`;
  app.innerHTML = `
    <div class="topbar"><h2>${esc(ex.nameSv)}</h2><button class="linkbtn" data-act="${backAct}">Tillbaka</button></div>
    <button class="btn ${ex.favorite ? "p" : ""}" style="margin-bottom:10px" data-act="fav-ex" aria-pressed="${ex.favorite}">${starLabel(ex.favorite)}</button>
    ${bodyDrawing(fills)}
    ${legend([["l3", "Huvudmuskel"], ["l1", "Hjälpmuskel"]])}
    <div class="card"><div><b>${ex.primaryMuscles.length > 1 ? "Huvudmuskler" : "Huvudmuskel"}:</b> ${names(ex.primaryMuscles)}</div>
      <div><b>${ex.secondaryMuscles.length === 1 ? "Hjälpmuskel" : "Hjälpmuskler"}:</b> ${names(ex.secondaryMuscles)}</div>
      <div><b>Utrustning:</b> ${esc(equipmentName(ex.equipment))}</div></div>
    ${howCard(ex)}
    ${trainCard(ex)}
    ${ex.estimatedMax === null ? "" : `<button class="btn p block" style="margin-bottom:10px" data-act="mt-setup" data-id="${ex.id}" data-from="exercise" data-back="${backAct}">Testa din maxstyrka</button>`}
    ${history}
    <div id="err" class="error"></div>`;
  scrollTo(0, 0);
}
actions.exercises = () => viewExercises();
actions["ex-from-list"] = (el) => viewExercise(el.dataset.id!, "exercises");
actions["ex-from-workout"] = (el) => viewExercise(el.dataset.id!, "back-workout");

// 0.11: planned workouts.
const plans = initPlans({
  app, actions, api, esc, kg, toast,
  home: () => viewHome(),
  pick: () => viewPicker(),
  clearTimer,
  started: async (workout) => {
    stopRest();
    await viewWorkout(workout as Workout);
  },
});

async function startUser() {
  try {
    const me = await api<{ username: string }>("GET", "/api/me");
    username = me.username;
    await viewHome();
  } catch {
    viewLogin();
  }
}

// =====================================================================
// Admin app (desktop-oriented, /admin)
// =====================================================================
let aTab: "exercises" | "users" = "exercises";
let aQ = "";
let editingId: number | null = null;
let adminErr = "";

function viewAdminLogin() {
  app.className = "";
  app.innerHTML = `
    <h1 style="margin-top:40px">Admin</h1>
    <p class="muted">OpenStrength</p>
    <input id="pw" type="password" placeholder="Adminlösenord" autocomplete="current-password">
    <div class="error" id="err" role="alert">${esc(adminErr)}</div>
    <button class="btn p block" data-act="admin-login">Logga in</button>
    <div style="text-align:center;margin-top:10px">${themeBtn}</div>`;
  $("pw").addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Enter") void actions["admin-login"]($("pw"));
  });
}
actions["admin-login"] = async () => {
  try {
    await api("POST", "/api/admin/login", { password: $<HTMLInputElement>("pw").value });
    adminErr = "";
    await viewAdmin();
  } catch (e) {
    adminErr = errMsg(e);
    viewAdminLogin();
  }
};
actions["admin-logout"] = async () => {
  await api("POST", "/api/admin/logout");
  viewAdminLogin();
};

async function viewAdmin() {
  app.className = "wide";
  if (!Object.keys(meta.muscles).length) meta = await api<Meta>("GET", "/api/meta");
  app.innerHTML = `
    <div class="topbar"><h2>Admin – ${aTab === "exercises" ? "övningar" : "användare"}</h2>
      <div>${themeBtn}<button class="linkbtn" data-act="admin-logout">Logga ut</button></div></div>
    <div class="nav" style="max-width:360px">
      <button class="btn ${aTab === "exercises" ? "p" : ""}" data-act="tab" data-t="exercises">Övningar</button>
      <button class="btn ${aTab === "users" ? "p" : ""}" data-act="tab" data-t="users">Användare</button></div>
    <div id="err" class="error"></div>
    <div id="panel"></div>`;
  try {
    if (aTab === "exercises") await renderAdminExercises();
    else await renderAdminUsers();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) viewAdminLogin();
    else toast(errMsg(e));
  }
}
actions.tab = async (el) => {
  aTab = el.dataset.t as typeof aTab;
  await viewAdmin();
};

const muscleChecks = (name: string, sel: string[]) =>
  Object.entries(meta.muscles)
    .map(([k, v]) => `<label style="margin-right:8px;white-space:nowrap"><input type="checkbox" style="width:auto;margin:0 3px 0 0" name="${name}" value="${esc(k)}" ${sel.includes(k) ? "checked" : ""}>${esc(v)}</label>`)
    .join("");

async function renderAdminExercises() {
  const panel = $("panel");
  panel.innerHTML = `
    <div class="gap" style="margin-bottom:10px"><input id="aq" placeholder="Sök övning…" style="max-width:320px;margin:0" value="${esc(aQ)}">
      <button class="btn p" data-act="new-ex">+ Ny övning</button></div>
    <div id="newform"></div><div id="extable"></div>`;
  let t: number | undefined;
  $<HTMLInputElement>("aq").addEventListener("input", (e) => {
    aQ = (e.target as HTMLInputElement).value;
    clearTimeout(t);
    t = window.setTimeout(() => void loadAdminExercises(), 200);
  });
  await loadAdminExercises();
}
async function loadAdminExercises() {
  const list = await api<Exercise[]>("GET", `/api/admin/exercises?q=${encodeURIComponent(aQ)}`);
  const rows = list
    .map((e) => {
      if (editingId === e.id) {
        return `<tr><td colspan="4" class="card">
          <input id="e-name" value="${esc(e.nameSv)}" aria-label="Svenskt namn">
          <div class="muted">Originalnamn: ${esc(e.nameEn ?? "–")}</div>
          <div style="margin:6px 0"><b class="muted">Primära muskler</b><br>${muscleChecks("e-prim", e.primaryMuscles)}</div>
          <div style="margin:6px 0"><b class="muted">Sekundära muskler</b><br>${muscleChecks("e-sec", e.secondaryMuscles)}</div>
          <div class="gap"><button class="btn p sm" data-act="save-ex" data-id="${e.id}">Spara</button><button class="btn sm" data-act="cancel-edit">Avbryt</button></div></td></tr>`;
      }
      return `<tr class="${e.hidden ? "hidden-row" : ""}"><td>${esc(e.nameSv)}${e.custom ? ' <span class="tag">Egen</span>' : ""}</td><td>${esc(e.nameEn ?? "–")}</td>
        <td><span class="tag">${e.hidden ? "Dold" : "Synlig"}</span></td>
        <td><div class="gap"><button class="btn sm" data-act="edit-ex" data-id="${e.id}">Redigera</button>
        <button class="btn sm" data-act="toggle-ex" data-id="${e.id}" data-hidden="${e.hidden ? 0 : 1}">${e.hidden ? "Visa" : "Dölj"}</button></div></td></tr>`;
    })
    .join("");
  const el = document.getElementById("extable");
  if (el) el.innerHTML = `<div class="card"><table><tr><th>Svenskt namn</th><th>Originalnamn</th><th>Status</th><th></th></tr>${rows}</table>
    ${list.length >= 300 ? '<div class="muted">Visar de 300 första. Sök för att hitta fler.</div>' : ""}</div>`;
}
const checked = (name: string) => [...document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`)].map((i) => i.value);
actions["edit-ex"] = async (el) => {
  editingId = Number(el.dataset.id);
  await loadAdminExercises();
};
actions["cancel-edit"] = async () => {
  editingId = null;
  await loadAdminExercises();
};
actions["save-ex"] = async (el) => {
  await api("PATCH", `/api/admin/exercises/${el.dataset.id}`, {
    nameSv: $<HTMLInputElement>("e-name").value,
    primaryMuscles: checked("e-prim"),
    secondaryMuscles: checked("e-sec"),
  });
  editingId = null;
  await loadAdminExercises();
};
actions["toggle-ex"] = async (el) => {
  await api("PATCH", `/api/admin/exercises/${el.dataset.id}`, { hidden: el.dataset.hidden === "1" });
  await loadAdminExercises();
};
actions["new-ex"] = () => {
  $("newform").innerHTML = `<div class="card"><h2>Ny övning</h2>
    <input id="n-sv" placeholder="Svenskt namn"><input id="n-en" placeholder="Originalnamn (valfritt)">
    <div style="margin:6px 0"><b class="muted">Primära muskler</b><br>${muscleChecks("n-prim", [])}</div>
    <div style="margin:6px 0"><b class="muted">Sekundära muskler</b><br>${muscleChecks("n-sec", [])}</div>
    <div class="gap"><button class="btn p" data-act="create-ex">Skapa</button><button class="btn" data-act="cancel-new">Avbryt</button></div></div>`;
};
actions["cancel-new"] = () => {
  $("newform").innerHTML = "";
};
actions["create-ex"] = async () => {
  await api("POST", "/api/admin/exercises", {
    nameSv: $<HTMLInputElement>("n-sv").value,
    nameEn: $<HTMLInputElement>("n-en").value,
    primaryMuscles: checked("n-prim"),
    secondaryMuscles: checked("n-sec"),
  });
  $("newform").innerHTML = "";
  await viewAdmin();
};

async function renderAdminUsers() {
  const users = await api<AdminUser[]>("GET", "/api/admin/users");
  $("panel").innerHTML = `
    <div class="card"><b>Ny användare</b>
      <div class="gap" style="margin-top:8px"><input id="nu" placeholder="Användarnamn" style="max-width:220px;margin:0">
      <input id="np" placeholder="PIN (6 siffror)" inputmode="numeric" maxlength="6" style="max-width:180px;margin:0">
      <button class="btn p" data-act="create-user">Lägg till</button></div></div>
    <div class="card"><table><tr><th>Användare</th><th>Status</th><th></th></tr>${users
      .map(
        (u) => `<tr class="${u.active ? "" : "hidden-row"}"><td>${esc(u.username)}</td>
        <td><span class="tag">${u.active ? (u.locked ? "Låst" : "Aktiv") : "Avstängd"}</span></td>
        <td><div class="gap"><button class="btn sm" data-act="reset-pin" data-id="${u.id}">Ny PIN</button>
        ${u.locked ? `<button class="btn sm" data-act="unlock" data-id="${u.id}">Lås upp</button>` : ""}
        <button class="btn sm" data-act="toggle-user" data-id="${u.id}" data-active="${u.active ? 0 : 1}">${u.active ? "Stäng av" : "Aktivera"}</button></div></td></tr>`,
      )
      .join("")}</table></div>`;
}
actions["create-user"] = async () => {
  await api("POST", "/api/admin/users", { username: $<HTMLInputElement>("nu").value.trim(), pin: $<HTMLInputElement>("np").value });
  await viewAdmin();
};
actions["reset-pin"] = async (el) => {
  const p = prompt("Ny PIN (6 siffror):");
  if (p === null) return;
  await api("PATCH", `/api/admin/users/${el.dataset.id}`, { pin: p });
  toast("PIN uppdaterad.");
};
actions.unlock = async (el) => {
  await api("PATCH", `/api/admin/users/${el.dataset.id}`, { unlock: true });
  await viewAdmin();
};
actions["toggle-user"] = async (el) => {
  await api("PATCH", `/api/admin/users/${el.dataset.id}`, { active: el.dataset.active === "1" });
  await viewAdmin();
};

async function startAdmin() {
  try {
    await api("GET", "/api/admin/session");
    await viewAdmin();
  } catch {
    viewAdminLogin();
  }
}

// Needed for "install app" in Chrome; failure only means no install option.
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

// 0.14: the back gesture goes one step back in the app (see back.ts).
initBack(app, isAdminPage);

if (isAdminPage) void startAdmin();
else void startUser();
