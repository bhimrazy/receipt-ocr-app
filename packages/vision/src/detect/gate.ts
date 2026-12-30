import { growQuad, isConvex, quadArea, type Quad } from "../geometry";
import { quadIoU } from "../stabilise/quad-iou";
import type { Detection } from "./detect-quad";
import { orderCorners } from "./outline";

/*
 * Combines a learned corner model with `detectQuad`. The model finds the paper far more often
 * (bad outlines 90 to 29 of 364 real photos), but its own score says only that a document is
 * present, not that the corners are right. Agreement with `detectQuad` does: at IoU 0.9 between
 * the two, 154 of those 364 photos pass, 142 of them precise (IoU 0.9 or more with the hand-drawn
 * paper) and none under 0.7. See docs/plans/2026-12-06-learned-corner-model.md.
 */

/** IoU between the model's quad and `detectQuad`'s at or above which the outline may be applied. */
export const AGREE_IOU = 0.9;
/** Below this the model reports no document; the lowest score on a real receipt photo was 0.53. */
export const MODEL_MIN_SCORE = 0.5;
/** A model quad covering less of the frame than this is not trusted as a receipt. */
export const MODEL_MIN_COVER = 0.05;

/**
 * How far outside the found edges the outline is drawn and cropped, as a share of the receipt's
 * size on each side. Both detectors run slightly inside the paper, which cost characters at its
 * edge. Measured in docs/architecture/vision.md (`bun run bench:corners --margins`).
 */
export const CROP_MARGIN = 0.02;

/** A corner model's answer: the quad (normalised, top-left first, clockwise) and its document score. */
export type ModelCorners = { quad: Quad; score: number };
/** `model` when a corner model's answer went into the gate; `classical` when `detectQuad` alone decided. */
export type Detector = "model" | "classical";
export type GatedDetection = Detection & { detector: Detector };

const NONE: Detection = { quad: null, confidence: 0, level: "none" };
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * `quad` with the crop margin, or as it is where the photo's edge leaves no room for one: limited to
 * the frame, the grown quad can fold (which `warpQuad` refuses) or become the whole photo (which
 * reads as "nothing cropped").
 */
function withMargin(quad: Quad): Quad {
  const grown = growQuad(quad, CROP_MARGIN);
  return isConvex(grown) && quadArea(grown) < 1 - 1e-6 ? grown : quad;
}

/**
 * Eight numbers (x0, y0 ... x3, y3, normalised, any start corner and winding) as a quad inside
 * the frame, in this package's order: the corner nearest the top-left first, then clockwise.
 */
export function quadFromCorners(xy: ArrayLike<number>): Quad {
  const points = [0, 1, 2, 3].map((i) => ({ x: clamp01(xy[2 * i]!), y: clamp01(xy[2 * i + 1]!) }));
  return orderCorners(points);
}

/**
 * The outline and level to use for one frame or photo. With no model (not loaded, failed, or
 * switched off) `classical` is used as it is. Once a model is loaded, the outline only ever comes
 * from it: its quad is `apply` only when `classical` found nearly the same quad, else `suggest`.
 * A model answer that is no use (low score, not convex, too small), or none from a loaded model
 * (`loaded`), gives no outline, never `classical`'s: on a blurred hand-held frame that is the
 * huge quad over the hand and the background. A steadied outline then holds through its miss
 * grace and fades.
 *
 * The one place CROP_MARGIN is added: the viewfinder, the crop frame and Auto crop all use this
 * quad, so what is drawn is what is cropped, and nothing after it grows the quad again.
 */
export function gateDetections(
  classical: Detection | null,
  model: ModelCorners | null,
  { loaded = false }: { loaded?: boolean } = {},
): GatedDetection {
  const base = classical ?? NONE;
  const unsure: GatedDetection = { ...NONE, detector: "model" };
  if (!model) {
    if (loaded) return unsure;
    const quad = base.quad && withMargin(base.quad);
    return { ...base, quad, detector: "classical" };
  }
  const usable =
    model.score >= MODEL_MIN_SCORE &&
    isConvex(model.quad) &&
    quadArea(model.quad) >= MODEL_MIN_COVER;
  if (!usable) return unsure;
  const agreement = base.quad ? quadIoU(model.quad, base.quad) : 0;
  return {
    quad: withMargin(model.quad),
    confidence: agreement,
    level: agreement >= AGREE_IOU ? "apply" : "suggest",
    detector: "model",
  };
}
