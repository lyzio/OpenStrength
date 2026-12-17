// 0.11: the rest timer. It counts from a point in time, so it stays right after the app has been in the background.
// The screen is kept on while it counts; at zero the phone vibrates and beeps if the app is in front.
import { fmtRest } from "../shared/goals.ts";
import { tr } from "./i18n.ts";

const STEP_SEC = 15;
let endsAt = 0;
let totalSec = 0;
let setNo = 0;
let done = false;
let ticker: number | undefined;
let lock: { release(): Promise<void>; released: boolean } | null = null;
let audio: AudioContext | null = null;

const active = () => totalSec > 0;
const left = () => Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));

async function keepScreenOn() {
  const wl = (navigator as { wakeLock?: { request(type: "screen"): Promise<NonNullable<typeof lock>> } }).wakeLock;
  if (!wl || document.visibilityState !== "visible" || (lock && !lock.released)) return;
  try {
    const got = await wl.request("screen");
    if (active() && !done) lock = got;
    else await got.release();
  } catch {
    // Not allowed right now (for example battery saver): the timer works without it.
  }
}
function releaseScreen() {
  void lock?.release().catch(() => {});
  lock = null;
}
/** Sound must be set up during a tap, otherwise the browser keeps it silent. */
function prepareSound() {
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch {
    audio = null;
  }
}
function signal() {
  if (document.visibilityState !== "visible") return;
  navigator.vibrate?.([300, 150, 300]);
  if (!audio) return;
  for (const at of [0, 0.35]) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.2;
    osc.connect(gain).connect(audio.destination);
    osc.start(audio.currentTime + at);
    osc.stop(audio.currentTime + at + 0.2);
  }
}

function inner(): string {
  const clock = `<div class="muted">${tr("Vila")}</div><div class="rest-clock" role="timer">${fmtRest(left())}</div>`;
  if (done) return `${clock}<div style="margin-bottom:8px"><b>${tr("Vilan är slut: set {n}", { n: setNo })}</b></div><button class="btn p block" data-rest="close">${tr("Stäng")}</button>`;
  return `${clock}<div class="zbar"><i style="width:${Math.min(100, (left() / totalSec) * 100)}%"></i></div>
    <div class="restbtns"><button class="btn sm" data-rest="less">−${STEP_SEC} ${tr("s")}</button><button class="btn sm" data-rest="more">+${STEP_SEC} ${tr("s")}</button><button class="btn sm" data-rest="close">${tr("Hoppa över")}</button></div>`;
}
const element = () => document.getElementById("rest");
function draw() {
  const el = element();
  if (!el) return;
  el.classList.toggle("done", done);
  el.innerHTML = inner();
}
function tick() {
  if (!done && left() === 0) {
    done = true;
    releaseScreen();
    signal();
    draw();
    clearInterval(ticker);
    return;
  }
  // Only the numbers change while counting, so the buttons stay put under the finger.
  const el = element();
  const clock = el?.querySelector<HTMLElement>(".rest-clock");
  const bar = el?.querySelector<HTMLElement>(".zbar i");
  if (clock) clock.textContent = fmtRest(left());
  if (bar) bar.style.width = `${Math.min(100, (left() / totalSec) * 100)}%`;
}

export function startRest(seconds: number, afterSet: number) {
  prepareSound();
  totalSec = seconds;
  setNo = afterSet;
  done = false;
  endsAt = Date.now() + seconds * 1000;
  clearInterval(ticker);
  ticker = window.setInterval(tick, 250);
  void keepScreenOn();
  draw();
}
export function stopRest() {
  clearInterval(ticker);
  releaseScreen();
  totalSec = 0;
  done = false;
  element()?.remove();
}
/** The card for the workout page. Empty when no rest is going on. */
export const restCard = (): string => (active() ? `<div class="card rest ${done ? "done" : ""}" id="rest">${inner()}</div>` : "");

document.addEventListener("click", (ev) => {
  const b = (ev.target as HTMLElement).closest<HTMLElement>("[data-rest]");
  if (!b) return;
  if (b.dataset.rest === "close") return stopRest();
  const change = (b.dataset.rest === "more" ? STEP_SEC : -STEP_SEC) * 1000;
  endsAt = Math.max(Date.now(), endsAt + change);
  totalSec = Math.max(totalSec, left());
  tick();
});
// The browser drops the screen lock when the app is hidden; take it again on return.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !active() || done) return;
  tick();
  if (!done) void keepScreenOn();
});
