import type { Detection } from "../detect/detect-quad";
import type { Quad } from "../geometry";
import { quadIoU } from "./quad-iou";

/*
 * Turns the viewfinder's noisy per-check detections into one steady outline. The values are
 * the measured ones from the crop detector report (.research/receipts/benchmarks/crop/
 * detector-improvements.md, section 4): EMA alpha 0.4 and IoU 0.85 at 4 checks a second,
 * a different outline after 2 checks, hide after 2 misses, sure after 3 and dropped after 2.
 * Each is kept as a duration or time constant (those counts at 4 Hz), so the outline behaves
 * the same at the 6 checks a second the camera runs. The report found that keeping the 4 Hz
 * counts at a higher rate makes the outline jumpier.
 */

/** Two corners-worth of overlap: a detection above this IoU with the shown outline is the same paper. */
export const MATCH_IOU = 0.85;
/** EMA time constant: alpha 0.4 at a 250 ms check, so alpha = 1 - exp(-dt / tau) at any rate. */
export const SMOOTHING_TAU_MS = 489;
/** How long a different outline must hold before the outline jumps to it. */
export const JUMP_AFTER_MS = 500;
/** How long checks may find nothing before the outline is hidden. */
export const HIDE_AFTER_MS = 500;
/** How long checks must say `apply` before the outline is sure, and how long without before it is not. */
export const SURE_AFTER_MS = 750;
export const UNSURE_AFTER_MS = 500;
/** A run needs at least this many checks as well, so a slow device cannot jump on one frame. */
export const MIN_RUN_CHECKS = 2;
/** The outline may not have moved more than this (share of the long side) to become sure. */
export const STEADY_MOVE = 0.02;

/** The shutter counts the outline as sure only if it has been this still. */
export const SHUTTER_STEADY_MS = 300;
/** With reduced motion the outline moves only when a corner is this far (share of the long side) from where it is drawn. */
export const REDUCED_MOTION_DEAD_ZONE = 0.02;

/** Time constant of the per-frame ease toward the steady quad. */
export const EASE_TAU_MS = 80;

export type Steady = {
  /** Smoothed outline, corners normalised 0..1, or null when nothing is shown. */
  quad: Quad | null;
  /** Detection has called the outline sure for long enough that a crop may start on it. */
  sure: boolean;
  /** Milliseconds the outline has stayed within STEADY_MOVE; 0 with no outline. */
  steadyMs: number;
  /** Counts up each time the outline jumped to a different one, so a drawing can fade across. */
  jumps: number;
};

export type StabiliserOptions = {
  /** The frame's size in pixels; corner distances are shares of its long side. */
  width: number;
  height: number;
};

export type Stabiliser = {
  /** Feeds one check taken at `timeMs` (null when the check failed); times must not decrease. */
  push(detection: Pick<Detection, "quad" | "level"> | null, timeMs: number): Steady;
  reset(): void;
};

/** Largest corner distance between two quads, as a share of the long side. */
export function quadDistance(a: Quad, b: Quad, width: number, height: number) {
  let far = 0;
  for (let i = 0; i < 4; i++) {
    far = Math.max(far, Math.hypot((a[i]!.x - b[i]!.x) * width, (a[i]!.y - b[i]!.y) * height));
  }
  return far / Math.max(width, height);
}

/** `q` with its corners turned (or reversed) to pair with `ref`'s: the detector may start at any corner. */
function alignCorners(ref: Quad, q: Quad, width: number, height: number): Quad {
  let best = q;
  let bestCost = Infinity;
  for (const order of [q, [...q].reverse() as Quad]) {
    for (let k = 0; k < 4; k++) {
      const turned = [0, 1, 2, 3].map((i) => order[(i + k) % 4]!) as Quad;
      const cost = turned.reduce(
        (sum, p, i) => sum + Math.hypot((p.x - ref[i]!.x) * width, (p.y - ref[i]!.y) * height),
        0,
      );
      if (cost < bestCost) {
        bestCost = cost;
        best = turned;
      }
    }
  }
  return best;
}

/** A run of consecutive checks of one kind: how many, and when the check before it was. */
type Run = { count: number; before: number };

export function createStabiliser({ width, height }: StabiliserOptions): Stabiliser {
  let shown: Quad | null = null;
  let anchor: Quad | null = null;
  let anchorMs = 0;
  let pending: { quad: Quad; run: Run } | null = null;
  let jumps = 0;
  let sure = false;
  let lastMs: number | null = null;
  let sureRun: (Run & { from: Quad }) | null = null;
  let unsureRun: Run | null = null;
  let missRun: Run | null = null;

  const clear = () => {
    shown = anchor = null;
    pending = null;
    sure = false;
    sureRun = unsureRun = missRun = null;
  };

  const place = (q: Quad, t: number) => {
    shown = anchor = q;
    anchorMs = t;
    pending = null;
  };

  const extend = (run: Run | null, t: number): Run =>
    run ? { ...run, count: run.count + 1 } : { count: 1, before: lastMs ?? t };
  const held = (run: Run, t: number, ms: number) =>
    run.count >= MIN_RUN_CHECKS && t - run.before >= ms;

  return {
    reset() {
      clear();
      jumps = 0;
      lastMs = null;
    },
    push(detection, t) {
      const found = detection?.quad ?? null;
      const dt = lastMs === null ? 0 : t - lastMs;

      if (!found) {
        missRun = extend(missRun, t);
        pending = null;
        if (shown && held(missRun, t, HIDE_AFTER_MS)) clear();
      } else {
        missRun = null;
        if (!shown) place(found, t);
        else if (quadIoU(found, shown) > MATCH_IOU) {
          pending = null;
          const w = 1 - Math.exp(-dt / SMOOTHING_TAU_MS);
          const prev: Quad = shown;
          const aligned = alignCorners(prev, found, width, height);
          shown = prev.map((p, i) => ({
            x: p.x + (aligned[i]!.x - p.x) * w,
            y: p.y + (aligned[i]!.y - p.y) * w,
          })) as Quad;
          if (anchor && quadDistance(shown, anchor, width, height) > STEADY_MOVE) {
            anchor = shown;
            anchorMs = t;
          }
        } else {
          // A different outline: one odd frame is ignored; one that holds is a new outline.
          const same = pending !== null && quadIoU(found, pending.quad) > MATCH_IOU;
          const run = extend(same ? pending!.run : null, t);
          pending = { quad: found, run };
          if (held(run, t, JUMP_AFTER_MS)) {
            place(found, t);
            jumps++;
            sure = false;
            sureRun = unsureRun = null;
          }
        }
      }

      const isSure = found !== null && detection?.level === "apply" && pending === null;
      if (shown && isSure) {
        unsureRun = null;
        const moved =
          sureRun !== null && quadDistance(shown, sureRun.from, width, height) > STEADY_MOVE;
        if (!sureRun || moved) {
          // Moving: not sure until it holds still again, even if it was.
          if (moved) sure = false;
          sureRun = { ...extend(null, t), from: shown };
        } else sureRun = { ...extend(sureRun, t), from: sureRun.from };
        if (held(sureRun, t, SURE_AFTER_MS)) sure = true;
      } else if (shown) {
        sureRun = null;
        unsureRun = extend(unsureRun, t);
        if (held(unsureRun, t, UNSURE_AFTER_MS)) sure = false;
      }
      lastMs = t;

      return {
        quad: shown,
        sure: shown !== null && sure,
        steadyMs: shown ? Math.max(0, t - anchorMs) : 0,
        jumps,
      };
    },
  };
}

/**
 * Moves `quad` toward `target` by the share of the gap that `dtMs` of an exponential ease
 * covers; with no `quad` yet it starts on the target. Call every animation frame.
 */
export function interpolate(quad: Quad | null, target: Quad, dtMs: number): Quad {
  if (!quad) return target;
  const k = 1 - Math.exp(-Math.max(dtMs, 0) / EASE_TAU_MS);
  return quad.map((p, i) => ({
    x: p.x + (target[i]!.x - p.x) * k,
    y: p.y + (target[i]!.y - p.y) * k,
  })) as Quad;
}

/**
 * Where to draw `target` under reduced motion: it stays where it was drawn until a corner is
 * REDUCED_MOTION_DEAD_ZONE away, so a held phone does not make the outline step six times a second.
 */
export function snapQuad(drawn: Quad | null, target: Quad, width: number, height: number): Quad {
  if (!drawn || quadDistance(drawn, target, width, height) >= REDUCED_MOTION_DEAD_ZONE)
    return target;
  return drawn;
}
