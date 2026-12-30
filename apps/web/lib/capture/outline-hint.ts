/** What the viewfinder tells the user about the outline; the copy lives here and nowhere else. */
export const HINTS = {
  searching: "Fit the whole receipt in view",
  tracking: "Hold steady",
  unsure: "Edges unclear. You can crop it after.",
} as const;
export const SURE_ANNOUNCEMENT = "Receipt found";

/** How long each state must last before its hint shows. */
export const SEARCHING_HINT_AFTER_MS = 1500;
export const TRACKING_HINT_AFTER_MS = 1500;
export const UNSURE_HINT_AFTER_MS = 4000;
/** An outline this steady that is still not sure won't become sure by holding the phone better. */
export const UNSURE_STEADY_MS = 2000;
/** "Hold steady" is only for an outline that moved within this time. */
export const MOVING_MS = 500;
/** A hint stays at least this long once shown. */
export const HINT_MIN_SHOW_MS = 3000;
/** A message is announced only after holding this long, and not again within the gap. */
export const ANNOUNCE_AFTER_MS = 1000;
export const ANNOUNCE_GAP_MS = 5000;

export type OutlineState = "searching" | "tracking" | "sure";

/**
 * The hint the state has earned by now, or null. `stateMs` is how long the state has lasted,
 * `steadyMs` how long the outline has held still. `shown` is the hint on screen: "Edges unclear"
 * stays for as long as the outline does, rather than turning back into "Hold steady".
 */
export function wantedHint(
  state: OutlineState,
  stateMs: number,
  steadyMs: number,
  shown: string | null = null,
): string | null {
  if (state === "searching") return stateMs >= SEARCHING_HINT_AFTER_MS ? HINTS.searching : null;
  if (state === "sure") return null;
  if (shown === HINTS.unsure || (stateMs >= UNSURE_HINT_AFTER_MS && steadyMs >= UNSURE_STEADY_MS)) {
    return HINTS.unsure;
  }
  return stateMs >= TRACKING_HINT_AFTER_MS && steadyMs < MOVING_MS ? HINTS.tracking : null;
}

export type ShownHint = { text: string; since: number };

/** The hint to show given the one wanted: a shown hint is kept for HINT_MIN_SHOW_MS. */
export function holdHint(shown: ShownHint | null, wanted: string | null, now: number) {
  if (shown && wanted === shown.text) return shown;
  if (shown && now - shown.since < HINT_MIN_SHOW_MS) return shown;
  return wanted ? { text: wanted, since: now } : null;
}

/** Decides when a message may reach the screen reader, so a wavering outline does not chatter. */
export function createAnnouncer() {
  let wanted: { text: string; since: number; said: boolean } | null = null;
  const lastAt = new Map<string, number>();
  return (text: string | null, now: number): string | null => {
    if (!text) {
      wanted = null;
      return null;
    }
    if (wanted?.text !== text) wanted = { text, since: now, said: false };
    if (wanted.said || now - wanted.since < ANNOUNCE_AFTER_MS) return null;
    const last = lastAt.get(text);
    if (last !== undefined && now - last < ANNOUNCE_GAP_MS) return null;
    wanted.said = true;
    lastAt.set(text, now);
    return text;
  };
}

/** The rectangle an `object-contain` video fills inside its stage, in the stage's pixels. */
export function containBox(stageW: number, stageH: number, videoW: number, videoH: number) {
  if (!stageW || !stageH || !videoW || !videoH) return null;
  const scale = Math.min(stageW / videoW, stageH / videoH);
  const width = videoW * scale;
  const height = videoH * scale;
  return { left: (stageW - width) / 2, top: (stageH - height) / 2, width, height };
}
