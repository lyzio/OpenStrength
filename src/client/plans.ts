// 0.11: planned workouts: the list on the home screen and the screen where a plan is set up.
import { dateLocale, goalLabel, tr, warmupLabel } from "./i18n.ts";
import { recommendedWeight } from "../shared/strength.ts";
import { effectiveGoal, fmtRest, GOAL_ROWS, MAX_PLAN_PERCENT, MIN_PLAN_PERCENT, type Goal } from "../shared/goals.ts";
import { MAX_WARMUP_MINUTES, WARMUP_LABELS, WARMUP_TYPES, type WarmupType } from "../shared/warmup.ts";

export interface PlanListItem {
  id: number; name: string; date: string | null; keep: boolean; exerciseCount: number;
  warmup: { type: WarmupType; minutes: number } | null;
}
/** Fields are kept as typed text until the plan is saved. */
interface DraftSet { reps: string; percent: string; kg: string }
interface DraftExercise { exerciseId: number; nameSv: string; goal: Goal | null; estimatedMax: number | null; targetPercent: number; sets: DraftSet[] }
interface Draft { id: number | null; name: string; date: string; keep: boolean; warmupType: string; warmupMin: string; exercises: DraftExercise[] }
interface PlanOut {
  id: number; name: string; date: string | null; keep: boolean; warmup: { type: WarmupType; minutes: number } | null;
  exercises: (Omit<DraftExercise, "sets"> & { sets: { reps: number; percent: number | null; weightKg: number | null }[] })[];
}

export interface PlanDeps {
  app: HTMLElement;
  actions: Record<string, (el: HTMLElement) => void | Promise<void>>;
  api<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  esc(s: unknown): string;
  kg(n: number): string;
  toast(msg: string): void;
  home(): Promise<void>;
  pick(): Promise<void>;
  clearTimer(): void;
  started(workout: unknown): Promise<void>;
}

const fmtPlanDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "short" });
const num = (s: string) => Number(s.trim().replace(",", "."));

export function initPlans(d: PlanDeps) {
  const { app, actions, api, esc, kg } = d;
  /** The message line is at the bottom of a long page, so it is scrolled into view. */
  const toast = (msg: string) => {
    d.toast(msg);
    document.getElementById("err")?.scrollIntoView({ block: "center" });
  };
  let draft: Draft | null = null;

  function homeList(list: PlanListItem[]): string {
    if (!list.length) return "";
    const cards = list
      .map((p) => {
        const info = [
          p.exerciseCount === 1 ? tr("1 övning") : tr("{n} övningar", { n: p.exerciseCount }),
          p.warmup ? tr("uppvärmning {type} {n} min", { type: warmupLabel(p.warmup.type), n: p.warmup.minutes }) : "",
          p.keep ? tr("sparas") : tr("tas bort efter passet"),
        ].filter(Boolean);
        return `<div class="card"><div class="row"><b>${esc(p.name)}</b><span class="muted">${p.date ? fmtPlanDate(p.date) : tr("inget datum")}</span></div>
          <div class="muted" style="margin:4px 0 8px">${info.join(" · ")}</div>
          <div class="row"><button class="btn p" data-act="plan-start" data-id="${p.id}">${tr("Starta")}</button><button class="btn" data-act="plan-edit" data-id="${p.id}">${tr("Ändra")}</button></div></div>`;
      })
      .join("");
    return `<h3 class="sect">${tr("Planerade pass")}</h3>${cards}`;
  }

  /** The weight a percent gives today, as shown next to it. Empty without history. */
  const kgFor = (e: DraftExercise, percent: string) => {
    const w = percent.trim() === "" ? null : recommendedWeight(e.estimatedMax, num(percent));
    return w === null ? "" : kg(w).replace(",", ".");
  };
  const shownKg = (e: DraftExercise, s: DraftSet) => (s.percent.trim() === "" ? s.kg : kgFor(e, s.percent));

  function exerciseCard(e: DraftExercise, i: number): string {
    const chips = (Object.keys(GOAL_ROWS) as Goal[])
      .map((g) => `<button class="tag ${e.goal === g ? "on" : ""}" data-act="plan-goal" data-i="${i}" data-g="${g}" aria-pressed="${e.goal === g}">${goalLabel(g)}</button>`)
      .join("");
    const row = e.goal ? GOAL_ROWS[e.goal] : null;
    const all = e.sets.length && e.sets.every((s) => s.percent === e.sets[0].percent) ? e.sets[0].percent : "";
    const field = (label: string, f: string, j: number, value: string, mode: string) =>
      `<label class="muted">${label}<input inputmode="${mode}" autocomplete="off" data-plan="${f}" data-i="${i}" data-j="${j}" value="${esc(value)}"></label>`;
    const sets = e.sets
      .map(
        (s, j) => `<div class="planset"><span>${j + 1}</span>${field(tr("Reps"), "reps", j, s.reps, "numeric")}${field(tr("% av max"), "percent", j, s.percent, "numeric")}${field(tr("Kg"), "kg", j, shownKg(e, s), "decimal")}
          <button class="linkbtn" data-act="plan-del-set" data-i="${i}" data-j="${j}" aria-label="${tr("Ta bort set")} ${j + 1}">✕</button></div>`,
      )
      .join("");
    return `<div class="card"><div class="row"><b>${esc(e.nameSv)}</b><button class="linkbtn" data-act="plan-del-ex" data-i="${i}">${tr("Ta bort")}</button></div>
      <div class="muted">${e.estimatedMax === null ? tr("Ingen historik: fyll i kg på gymmet") : `${tr("Uppskattad max")}: ${tr("ca {kg} kg", { kg: kg(e.estimatedMax) })}`}</div>
      <div class="muted" style="margin-top:8px">${tr("Träningsmål")}</div><div class="chips goals">${chips}</div>
      ${row ? `<div class="muted">${tr("Förslag:")} ${row.percent} % · ${row.reps} reps · ${tr("vila {time}", { time: fmtRest(row.restSec) })}</div>` : ""}
      <label class="muted">${tr("% av max för alla set")} <span>(${tr("ditt mål: {n} %", { n: e.targetPercent })})</span><input inputmode="numeric" autocomplete="off" data-plan="all" data-i="${i}" value="${esc(all)}"></label>
      ${sets}
      <button class="btn sm" style="margin-top:8px" data-act="plan-add-set" data-i="${i}">${tr("+ Set")}</button></div>`;
  }

  function show() {
    const p = draft;
    if (!p) return void d.home();
    d.clearTimer();
    const types = WARMUP_TYPES.map((t) => `<option value="${t}" ${p.warmupType === t ? "selected" : ""}>${warmupLabel(t)}</option>`).join("");
    const y = scrollY;
    app.innerHTML = `
      <div class="topbar"><h2>${p.id === null ? tr("Planera pass") : tr("Ändra plan")}</h2><button class="linkbtn" data-act="plan-cancel">${tr("Tillbaka")}</button></div>
      <div class="card"><label class="muted">${tr("Namn")}<input data-plan="name" maxlength="60" autocomplete="off" value="${esc(p.name)}"></label>
        <label class="muted">${tr("Datum (valfritt)")}<input type="date" data-plan="date" value="${esc(p.date)}"></label>
        <label class="check"><input type="checkbox" data-plan="keep" ${p.keep ? "checked" : ""}> ${tr("Spara planen efter att den använts")}</label></div>
      <div class="card"><b>${tr("Uppvärmning")}</b> <span class="muted">${tr("(valfritt)")}</span>
        <div class="planwarm"><label class="muted">${tr("Typ")}<select data-plan="warmupType"><option value="">${tr("Ingen vald")}</option>${types}</select></label>
        <label class="muted">${tr("Minuter")}<input inputmode="numeric" autocomplete="off" data-plan="warmupMin" value="${esc(p.warmupMin)}" placeholder="1–${MAX_WARMUP_MINUTES}"></label></div></div>
      ${p.exercises.map(exerciseCard).join("")}
      ${p.exercises.length ? `<p class="muted">${tr("Kg från procent räknas om när passet startas.")}</p>` : ""}
      <button class="btn block" style="margin-bottom:8px" data-act="plan-pick">${tr("+ Lägg till övning")}</button>
      <div id="err" class="error" role="alert"></div>
      <button class="btn p block" data-act="plan-save">${tr("Spara planen")}</button>
      ${p.id === null ? "" : `<div class="row"><span></span><button class="linkbtn danger" data-act="plan-delete">${tr("Ta bort planen")}</button></div>`}`;
    scrollTo(0, y);
  }

  const setInput = (f: string, i: number, j: number) => app.querySelector<HTMLInputElement>(`[data-plan="${f}"][data-i="${i}"][data-j="${j}"]`);
  /** Writes one set's values into its fields without drawing the page again, so the keyboard stays open. */
  function sync(i: number, j: number, skip: string) {
    const e = draft!.exercises[i];
    const s = e.sets[j];
    for (const [f, value] of [["percent", s.percent], ["kg", shownKg(e, s)]] as const) {
      const el = f === skip ? null : setInput(f, i, j);
      if (el) el.value = value;
    }
  }
  app.addEventListener("input", (ev) => {
    const t = ev.target as HTMLInputElement;
    const f = t.dataset.plan;
    if (!f || !draft) return;
    const i = Number(t.dataset.i);
    const j = Number(t.dataset.j);
    if (f === "name") draft.name = t.value;
    else if (f === "date") draft.date = t.value;
    else if (f === "keep") draft.keep = t.checked;
    else if (f === "warmupType") draft.warmupType = t.value;
    else if (f === "warmupMin") draft.warmupMin = t.value;
    else if (f === "all") {
      draft.exercises[i].sets.forEach((s, k) => {
        s.percent = t.value;
        if (t.value.trim() !== "") s.kg = "";
        sync(i, k, "");
      });
    } else {
      const e = draft.exercises[i];
      const s = e.sets[j];
      if (f === "reps") {
        s.reps = t.value;
        const g = e.goal && num(t.value) >= 1 ? effectiveGoal(e.goal, num(t.value)) : null;
        if (g && s.kg.trim() === "") s.percent = String(GOAL_ROWS[g].percent); // a typed weight is left alone
      } else if (f === "percent") {
        s.percent = t.value;
        if (t.value.trim() !== "") s.kg = "";
      } else {
        s.kg = t.value;
        s.percent = ""; // a typed weight replaces the percent
      }
      sync(i, j, f);
    }
  });

  const emptyDraft = (): Draft => ({ id: null, name: "", date: "", keep: false, warmupType: "", warmupMin: "", exercises: [] });
  actions["plan-new"] = () => {
    draft = emptyDraft();
    scrollTo(0, 0);
    show();
  };
  actions["plan-edit"] = async (el) => {
    const p = await api<PlanOut>("GET", `/api/plans/${el.dataset.id}`);
    draft = {
      id: p.id, name: p.name, date: p.date ?? "", keep: p.keep,
      warmupType: p.warmup?.type ?? "", warmupMin: p.warmup ? String(p.warmup.minutes) : "",
      exercises: p.exercises.map((e) => ({
        ...e,
        sets: e.sets.map((s) => ({ reps: String(s.reps), percent: s.percent === null ? "" : String(s.percent), kg: s.weightKg === null ? "" : String(s.weightKg) })),
      })),
    };
    scrollTo(0, 0);
    show();
  };
  actions["plan-cancel"] = () => d.home();
  actions["plan-pick"] = () => d.pick();
  actions["plan-goal"] = (el) => {
    const e = draft!.exercises[Number(el.dataset.i)];
    e.goal = e.goal === el.dataset.g ? null : (el.dataset.g as Goal);
    if (e.goal) {
      const row = GOAL_ROWS[e.goal];
      e.sets = (e.sets.length ? e.sets : [{ reps: "", percent: "", kg: "" }]).map(() => ({ reps: String(row.reps), percent: String(row.percent), kg: "" }));
    }
    show();
  };
  actions["plan-add-set"] = (el) => {
    const e = draft!.exercises[Number(el.dataset.i)];
    e.sets.push({ ...(e.sets[e.sets.length - 1] ?? { reps: "", percent: "", kg: "" }) });
    show();
  };
  actions["plan-del-set"] = (el) => {
    draft!.exercises[Number(el.dataset.i)].sets.splice(Number(el.dataset.j), 1);
    show();
  };
  actions["plan-del-ex"] = (el) => {
    if (!confirm(tr("Ta bort övningen ur planen?"))) return;
    draft!.exercises.splice(Number(el.dataset.i), 1);
    show();
  };

  async function addExercise(id: number) {
    const e = await api<{ id: number; nameSv: string; estimatedMax: number | null; targetPercent: number }>("GET", `/api/exercises/${id}`);
    draft?.exercises.push({
      exerciseId: e.id, nameSv: e.nameSv, goal: null, estimatedMax: e.estimatedMax, targetPercent: e.targetPercent,
      sets: [{ reps: "", percent: "", kg: "" }],
    });
    show();
  }

  actions["plan-save"] = async () => {
    const p = draft;
    if (!p) return;
    if (!p.name.trim()) return toast(tr("Ge passet ett namn."));
    const hasType = p.warmupType !== "";
    const hasMin = p.warmupMin.trim() !== "";
    if (hasType !== hasMin) return toast(tr("Ange både typ och minuter för uppvärmningen, eller ingetdera."));
    const exercises = [];
    for (const e of p.exercises) {
      const sets = [];
      for (const [j, s] of e.sets.entries()) {
        const where = tr("{name}, set {n}", { name: e.nameSv, n: j + 1 });
        const reps = num(s.reps);
        if (!Number.isInteger(reps) || reps < 1) return toast(tr("Ange antal reps ({where}).", { where }));
        const percent = s.percent.trim() === "" ? null : num(s.percent);
        if (percent !== null && (!Number.isInteger(percent) || percent < MIN_PLAN_PERCENT || percent > MAX_PLAN_PERCENT))
          return toast(tr("Procent av max ska vara {min}–{max} ({where}).", { min: MIN_PLAN_PERCENT, max: MAX_PLAN_PERCENT, where }));
        const weightKg = percent !== null || s.kg.trim() === "" ? null : num(s.kg);
        if (weightKg !== null && !(weightKg >= 0)) return toast(tr("Ogiltig vikt ({where}).", { where }));
        sets.push({ reps, percent, weightKg });
      }
      exercises.push({ exerciseId: e.exerciseId, goal: e.goal, sets });
    }
    const body = {
      name: p.name, date: p.date || null, keep: p.keep,
      warmup: hasType ? { type: p.warmupType, minutes: num(p.warmupMin) } : null,
      exercises,
    };
    await api(p.id === null ? "POST" : "PUT", p.id === null ? "/api/plans" : `/api/plans/${p.id}`, body);
    await d.home();
  };
  actions["plan-delete"] = async () => {
    if (draft?.id && confirm(tr("Ta bort planen?"))) {
      await api("DELETE", `/api/plans/${draft.id}`);
      await d.home();
    }
  };
  actions["plan-start"] = async (el) => {
    await d.started(await api("POST", `/api/plans/${el.dataset.id}/start`));
  };

  return {
    homeList,
    show,
    addExercise,
    editing: () => draft !== null,
    leave: () => {
      draft = null;
    },
  };
}
