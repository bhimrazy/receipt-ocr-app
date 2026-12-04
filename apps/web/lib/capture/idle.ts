/** Spacing between background tasks where the browser has no idle callback (Safari). */
export const IDLE_FALLBACK_MS = 200;

const down = new Set<number>();
let tracking = false;

function trackPointers() {
  if (tracking) return;
  tracking = true;
  const id = (event: Event) => (event as PointerEvent).pointerId ?? 0;
  window.addEventListener("pointerdown", (e) => down.add(id(e)), true);
  window.addEventListener("pointerup", (e) => down.delete(id(e)), true);
  window.addEventListener("pointercancel", (e) => down.delete(id(e)), true);
  window.addEventListener("blur", () => down.clear());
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
  trackPointers();
  let handle = 0;
  const attempt = () => {
    if (down.size > 0) handle = window.setTimeout(attempt, IDLE_FALLBACK_MS);
    else task();
  };
  handle = window.setTimeout(attempt, IDLE_FALLBACK_MS);
  return () => window.clearTimeout(handle);
}
