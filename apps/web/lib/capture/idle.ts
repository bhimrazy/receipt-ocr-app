/** Spacing between background tasks where the browser has no idle callback (Safari). */
export const IDLE_FALLBACK_MS = 200;

let pointerDown = false;
let tracking = false;

function trackPointer() {
  if (tracking) return;
  tracking = true;
  const set = (down: boolean) => () => {
    pointerDown = down;
  };
  window.addEventListener("pointerdown", set(true), true);
  window.addEventListener("pointerup", set(false), true);
  window.addEventListener("pointercancel", set(false), true);
}

/**
 * Runs `task` when the browser is idle; returns how to cancel it. No timeout: a task forced in
 * mid-gesture would stall a drag. Without an idle callback the task waits `IDLE_FALLBACK_MS`, and
 * again for as long as a pointer is down, so it never lands in the middle of a drag.
 */
export function whenIdle(task: () => void) {
  if (typeof window.requestIdleCallback === "function") {
    const handle = window.requestIdleCallback(task);
    return () => window.cancelIdleCallback(handle);
  }
  trackPointer();
  let handle = 0;
  const attempt = () => {
    if (pointerDown) handle = window.setTimeout(attempt, IDLE_FALLBACK_MS);
    else task();
  };
  handle = window.setTimeout(attempt, IDLE_FALLBACK_MS);
  return () => window.clearTimeout(handle);
}
