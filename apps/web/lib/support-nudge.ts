/*
 * The support launcher's nudge: one line beside it on a few public pages, at most once a visit.
 * Dismissing it or opening the panel rests it for 7 days; a note that left on its own rests one
 * day. Rules and copy in docs/archive/plans/2026-12-22-support-nudge.md.
 */
import { isProductionHost } from "@/lib/seo-hosts";
import type { SupportTopic } from "@/lib/support-widget";

export const NUDGE_TIMING = {
  afterMs: 30_000,
  endAt: 0.85,
  endAfterMs: 15_000,
  /** A note that can't show yet (typing, panel open, launcher hidden) tries again. */
  retryMs: 10_000,
  showMs: 8_000,
  /** The fade out; matches `duration-150` on the note. */
  fadeMs: 150,
  /** While hovered or focused, how often it checks whether it may leave. */
  holdMs: 2_000,
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const REST_AFTER_CLOSE_MS = 7 * DAY_MS;
export const REST_AFTER_SHOW_MS = DAY_MS;

export type Nudge = { question: string; topic: SupportTopic };
/** Ends every line; coloured as the action, since phones have no hover to show it. */
export const NUDGE_ACTION = "Ask us.";

// An allow-list: any other page (app, auth, legal, checkout) never gets a note.
const PAGES: Array<[RegExp, Nudge]> = [
  [/^\/$/, { question: "Questions before you start?", topic: "getting-started" }],
  [/^\/pricing\/?$/, { question: "Questions about plans?", topic: "use-case" }],
  [
    /^\/use-cases(\/[^/]+)?\/?$/,
    { question: "Not sure it fits your receipts?", topic: "getting-started" },
  ],
  [/^\/guides(\/[^/]+)?\/?$/, { question: "Stuck on a step?", topic: "getting-started" }],
];

export function nudgeFor(pathname: string): Nudge | null {
  return PAGES.find(([path]) => path.test(pathname))?.[1] ?? null;
}

type Store = Pick<Storage, "getItem" | "setItem">;
export type NudgeStores = { local: Store; session: Store };

const REST_KEY = "support-nudge-until";
const VISIT_KEY = "support-nudge-shown";

/** Null when site data is blocked (reading `localStorage` itself can throw), which keeps it quiet. */
export function browserStores(): NudgeStores | null {
  try {
    return { local: window.localStorage, session: window.sessionStorage };
  } catch {
    return null;
  }
}

/** Whether this visit may still get its note. */
export function mayNudge(stores: NudgeStores | null, now = Date.now()): boolean {
  if (!stores) return false;
  try {
    if (stores.session.getItem(VISIT_KEY) !== null) return false;
    const until = Number(stores.local.getItem(REST_KEY));
    return !(now < until);
  } catch {
    return false;
  }
}

function rest(stores: NudgeStores | null, ms: number, now: number): void {
  if (!stores) return;
  try {
    stores.session.setItem(VISIT_KEY, "1");
    const until = Number(stores.local.getItem(REST_KEY));
    // Never shortens a longer rest already running.
    stores.local.setItem(REST_KEY, String(Math.max(Number.isFinite(until) ? until : 0, now + ms)));
  } catch {
    // Not remembered.
  }
}

export const recordShown = (stores = browserStores(), now = Date.now()) =>
  rest(stores, REST_AFTER_SHOW_MS, now);

/** A dismissal, or the panel opened from anywhere. */
export const recordClosed = (stores = browserStores(), now = Date.now()) =>
  rest(stores, REST_AFTER_CLOSE_MS, now);

/** Off the production host, `?nudge` shows the page's line at once, for review and e2e. */
export function previewNudge(location: Pick<Location, "hostname" | "search">): boolean {
  return !isProductionHost(location.hostname) && new URLSearchParams(location.search).has("nudge");
}

export type NudgeMoment = {
  preview: boolean;
  /** `mayNudge` now; another tab or an open panel may have used up the visit's note. */
  allowed: boolean;
  visible: boolean;
  /** The panel, the header's phone menu or the install sheet is open, or the launcher is hidden. */
  busy: boolean;
  /** Text entry has focus, or the cookie banner holds the bottom slot. */
  crowded: boolean;
};

/**
 * What a due note does. A preview skips the memory and the crowding, but still waits for the
 * launcher. A background tab waits for the visibility change, which rearms the timer.
 */
export function nudgeStep(m: NudgeMoment): "show" | "retry" | "wait" | "stop" {
  if (!m.preview && !m.allowed) return "stop";
  if (!m.visible) return "wait";
  if (m.busy || (!m.preview && m.crowded)) return "retry";
  return "show";
}

/** True when the scroll position is near the end of a page with something to scroll. */
export function nearEnd(scrollY: number, scrollHeight: number, viewport: number): boolean {
  const max = scrollHeight - viewport;
  // A page barely taller than the window has no end to read to.
  return max > viewport / 2 && scrollY / max >= NUDGE_TIMING.endAt;
}
