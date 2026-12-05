/** Longest the screen stays frozen waiting for Back to land, if the history step never commits. */
const MAX_WAIT_MS = 300;

let stepping = false;

/**
 * True from a Back tap until MAX_WAIT_MS after it lands. A second tap in that window lands on
 * whatever has replaced Back under the finger (the brand mark on a tab), so it is dropped.
 */
export const backInFlight = () => stepping;

/**
 * Calls `back` and settles once it has landed: when `screen` leaves the page, or without one on
 * popstate. Settles after MAX_WAIT_MS if neither happens. It can't wait for a frame: inside a view
 * transition's update callback the browser renders nothing, so requestAnimationFrame never fires.
 */
function stepBack(back: () => void, screen?: HTMLElement) {
  const cleanup = new AbortController();
  return new Promise<void>((resolve) => {
    if (screen) {
      const observer = new MutationObserver(() => {
        if (!screen.isConnected) resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      cleanup.signal.addEventListener("abort", () => observer.disconnect());
    } else {
      window.addEventListener("popstate", () => resolve(), { once: true, signal: cleanup.signal });
    }
    window.setTimeout(resolve, MAX_WAIT_MS);
    back();
  }).finally(() => {
    cleanup.abort();
    window.setTimeout(() => (stepping = false), MAX_WAIT_MS);
  });
}

/**
 * Calls `back` (a history step) inside a view transition that slides the pushed screen out to the
 * right. React commits a history step at once, without a view transition, so Back would otherwise
 * cut. Falls back to a plain `back()` without a pushed screen, without the View Transitions API,
 * or under prefers-reduced-motion.
 */
export function backWithTransition(back: () => void) {
  if (stepping) return;
  stepping = true;
  const screen = document.querySelector<HTMLElement>("[data-pushed-screen]");
  if (
    !screen ||
    typeof document.startViewTransition !== "function" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    void stepBack(back);
    return;
  }
  // The same class the forward push uses; its exit animation is in globals.css.
  screen.style.setProperty("view-transition-name", "pushed-screen");
  screen.style.setProperty("view-transition-class", "push-out");
  const transition = document.startViewTransition(() => stepBack(back, screen));
  // If the screen is still there (Back went nowhere), it must not keep the name: React names
  // elements for its own transitions, and two of a name would cancel them.
  void transition.finished.finally(() => {
    screen.style.removeProperty("view-transition-name");
    screen.style.removeProperty("view-transition-class");
  });
}
