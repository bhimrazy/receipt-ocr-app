import type { Detection } from "../detect/detect-quad";
import type { Quad } from "../geometry";

/*
 * Turns the viewfinder's noisy per-check detections into one steady outline. The values are
 * the design spec's starting values (docs/plans/2026-12-06-steady-camera-outline-spec.md,
 * section 3), not yet tuned on a phone. An EMA is used rather than a 1 euro filter: with a
 * dead zone and an outlier rule in front of it, a fixed alpha at a fixed check rate is
 * enough, and it is the filter the stability sweep measured
 * (.research/receipts/benchmarks/crop/improve/stability-sweep.md).
 */

/** Share of the way each check moves the target corners toward the new ones. */
export const SMOOTHING_ALPHA = 0.5;
/** Corner changes under this share of the frame's long side leave the target alone. */
export const DEAD_ZONE = 0.004;
/** The same, for people who asked for less motion, so the outline does not step on a held phone. */
export const DEAD_ZONE_REDUCED_MOTION = 0.02;
/** A corner this far from the target marks the check as an outlier, held back. */
export const OUTLIER_DISTANCE = 0.12;
/** Consecutive outliers that agree with each other before the target jumps to them. */
export const JUMP_AFTER = 2;
/** Consecutive checks (and at least this long) to enter sure, to leave it, and to lose the outline. */
export const SURE_AFTER_CHECKS = 3;
export const SURE_AFTER_MS = 400;
export const UNSURE_AFTER_CHECKS = 3;
export const UNSURE_AFTER_MS = 400;
export const LOST_AFTER_CHECKS = 2;
export const LOST_AFTER_MS = 300;
/** The target may not have moved more than this (share of the long side) to count as steady. */
export const STEADY_MOVE = 0.02;

/** Time constant of the per-frame ease toward the steady quad. */
export const EASE_TAU_MS = 80;

export type Steady = {
  /** Smoothed outline, corners normalised 0..1, or null when nothing is shown. */
  quad: Quad | null;
  /** Detection has called the outline sure for long enough that a crop may start on it. */
  sure: boolean;
  /** Milliseconds the target has stayed within STEADY_MOVE; 0 with no outline. */
  steadyMs: number;
  /** Counts up each time the target jumped to a different outline, so a drawing can fade across. */
  jumps: number;
};

export type StabiliserOptions = {
  /** The frame's size in pixels; corner distances are shares of its long side. */
  width: number;
  height: number;
  reducedMotion?: boolean;
};

export type Stabiliser = {
  /** Feeds one check taken at `timeMs` (null when the check failed); times must not decrease. */
  push(detection: Pick<Detection, "quad" | "level"> | null, timeMs: number): Steady;
  reset(): void;
};

/** Largest corner distance between two quads, as a share of the long side. */
export function quadDistance(a: Quad, b: Quad, width: number, height: number) {
  const long = Math.max(width, height);
  let far = 0;
  for (let i = 0; i < 4; i++) {
    far = Math.max(far, Math.hypot((a[i]!.x - b[i]!.x) * width, (a[i]!.y - b[i]!.y) * height));
  }
  return far / long;
}

/** A run of consecutive checks of one kind: how many, and when the check before it was. */
type Run = { count: number; before: number };

export function createStabiliser({
  width,
  height,
  reducedMotion = false,
}: StabiliserOptions): Stabiliser {
  const deadZone = reducedMotion ? DEAD_ZONE_REDUCED_MOTION : DEAD_ZONE;
  const apart = (a: Quad, b: Quad) => quadDistance(a, b, width, height);

  let target: Quad | null = null;
  let anchor: Quad | null = null;
  let anchorMs = 0;
  let pending: { quad: Quad; count: number } | null = null;
  let jumps = 0;
  let sure = false;
  let lastMs = 0;
  let sureRun: Run | null = null;
  let unsureRun: Run | null = null;
  let missRun: Run | null = null;
  /** The target when the current sure run began, to see whether it stayed put. */
  let sureRunStart: { quad: Quad } | null = null;

  const clear = () => {
    target = anchor = null;
    pending = null;
    sure = false;
    sureRun = unsureRun = missRun = null;
    sureRunStart = null;
  };

  const place = (q: Quad, t: number) => {
    target = q;
    anchor = q;
    anchorMs = t;
    pending = null;
  };

  const extend = (run: Run | null, t: number): Run =>
    run ? { ...run, count: run.count + 1 } : { count: 1, before: lastMs || t };
  const long = (run: Run, t: number, checks: number, ms: number) =>
    run.count >= checks && t - run.before >= ms;

  return {
    reset() {
      clear();
      jumps = 0;
    },
    push(detection, t) {
      const found = detection?.quad ?? null;

      if (!found) {
        missRun = extend(missRun, t);
        if (target && long(missRun, t, LOST_AFTER_CHECKS, LOST_AFTER_MS)) clear();
      } else {
        missRun = null;
        if (!target) place(found, t);
        else if (apart(found, target) > OUTLIER_DISTANCE) {
          // One odd frame is ignored; a run of outliers that agree is a new receipt or a big move.
          const agrees = pending !== null && apart(found, pending.quad) <= OUTLIER_DISTANCE;
          const count: number = agrees ? pending!.count + 1 : 1;
          pending = { quad: found, count };
          if (count >= JUMP_AFTER) {
            place(found, t);
            jumps++;
            sure = false;
            sureRun = unsureRun = null;
          }
        } else {
          pending = null;
          const prev: Quad = target;
          if (apart(found, prev) >= deadZone) {
            target = prev.map((p, i) => ({
              x: p.x + (found[i]!.x - p.x) * SMOOTHING_ALPHA,
              y: p.y + (found[i]!.y - p.y) * SMOOTHING_ALPHA,
            })) as Quad;
          }
          if (anchor && apart(target, anchor) > STEADY_MOVE) {
            anchor = target;
            anchorMs = t;
          }
        }
      }

      const isSure = found !== null && detection?.level === "apply";
      if (target && isSure) {
        unsureRun = null;
        if (!sureRun) sureRunStart = { quad: target };
        sureRun = extend(sureRun, t);
        const stayed = sureRunStart ? apart(target, sureRunStart.quad) <= STEADY_MOVE : true;
        if (!stayed) {
          sureRun = { count: 1, before: lastMs || t };
          sureRunStart = { quad: target };
        } else if (long(sureRun, t, SURE_AFTER_CHECKS, SURE_AFTER_MS)) sure = true;
      } else if (target) {
        sureRun = null;
        unsureRun = extend(unsureRun, t);
        if (long(unsureRun, t, UNSURE_AFTER_CHECKS, UNSURE_AFTER_MS)) sure = false;
      }
      lastMs = t;

      return {
        quad: target,
        sure: target !== null && sure,
        steadyMs: target ? Math.max(0, t - anchorMs) : 0,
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
