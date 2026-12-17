// 0.14: the back gesture. Swiping back goes one step back in the app instead of closing it.
//
// The app is one page that redraws itself, so the browser's history has nothing to go back to. While a screen with a way
// back is showing, the app keeps one extra entry ("guard") on top of the history. A swipe back uses the guard up, and the
// app then does what the button on the screen does (Tillbaka, Klar or Till startsidan). On login and the home screen there
// is no guard, so the swipe closes the app. Nothing logged is changed by the gesture, only what is shown.

/** The buttons that go back. Compared by their action, not by their text. */
const BACK_ACTIONS = new Set(["home", "wu-back", "mt-back", "back-workout", "profile-back", "exercises", "plan-cancel", "edit-done"]);

/** The button on the screen that the gesture should press, or null on screens with no way back (login and home). */
export function findBack(app: ParentNode): HTMLElement | null {
  for (const el of app.querySelectorAll<HTMLElement>(".topbar [data-act]")) {
    if (BACK_ACTIONS.has(el.dataset.act ?? "")) return el;
  }
  // Screens without a back button in the top bar: "Till startsidan" (the workout and the warm-up) and "Klar" (Passet klart).
  return app.querySelector<HTMLElement>('[data-act="home"]');
}

export function initBack(app: HTMLElement, isAdminPage: boolean): void {
  /** True while the guard entry is the one the page is on. */
  let onGuard = (history.state as { osGuard?: number } | null)?.osGuard === 1; // still there after a reload
  /** How many "popstate" events come from the app taking its own guard away. */
  let own = 0;
  // The admin pages go to the start screen of the app, as decided.
  const hasBack = () => isAdminPage || findBack(app) !== null;
  // The browser may skip history entries that were added before the user has touched the page.
  const touched = () => (navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive !== false;

  const sync = () => {
    const want = hasBack();
    if (want && !onGuard) {
      if (!touched()) {
        addEventListener("pointerdown", sync, { once: true, capture: true });
        return;
      }
      history.pushState({ osGuard: 1 }, "");
      onGuard = true;
    } else if (!want && onGuard) {
      onGuard = false;
      own += 1;
      history.back();
      setTimeout(() => (own = 0), 500); // if the browser did not send the event, do not wait for it forever
    }
  };

  addEventListener("popstate", () => {
    if (own > 0) {
      own -= 1;
      return;
    }
    if (!onGuard) return; // not a swipe from a screen with a guard: the browser does what it normally does
    onGuard = false; // the swipe used the guard up
    if (isAdminPage) {
      location.assign("/");
      return;
    }
    findBack(app)?.click();
    // If the press changed nothing (for example it was refused), put the guard back.
    setTimeout(sync, 150);
  });
  // The screens replace everything inside the app element, so a change of its children means a new screen.
  new MutationObserver(sync).observe(app, { childList: true });
  sync();
}
