import type { Detection } from "../detect/detect-quad";
import type { Pixels, Quad } from "../geometry";
import { exposure, type Exposure } from "./exposure";
import { glare, type Glare } from "./glare";
import { QUALITY_EDGE, toLuma, toRgba } from "./luma";
import { quadMask } from "./mask";
import { sharpness, type Sharpness } from "./sharpness";

/** In the order they are reported: how much each hurts OCR, worst first. */
export const PHOTO_ISSUES = ["blurry", "dark", "glare", "overexposed", "no_outline"] as const;
export type PhotoIssue = (typeof PHOTO_ISSUES)[number];

/**
 * The issues a UI may show. `blurry` is measured and reported, but not shown until its threshold
 * is calibrated on real photos: on the real fixtures it warns on legible receipts.
 */
export const PHOTO_WARNINGS: readonly PhotoIssue[] = ["dark", "glare", "overexposed"];

export type PhotoThresholds = {
  /** Warn "blurry" below this contrast-normalised Laplacian variance. */
  minSharpness: number;
  /** Warn "dark" when the masked luma p95 (the paper's tone) is below this. */
  maxDarkP95: number;
  /**
   * Warn "overexposed" when more than `maxClipped` is clipped, contrast is under `minContrast`
   * and under `minInked` of the receipt is dark print.
   */
  maxClipped: number;
  minContrast: number;
  minInked: number;
  /** Warn "glare" when the largest highlight covers more than this share of the receipt. */
  maxGlareShare: number;
};

/**
 * Starting values, set so that a missed bad photo is preferred to a warning on a good one.
 * They are not calibrated on real photos yet (see docs/research on photo check).
 */
export const PHOTO_THRESHOLDS: PhotoThresholds = {
  minSharpness: 0.08,
  maxDarkP95: 90,
  maxClipped: 0.5,
  minContrast: 50,
  // A short receipt or a screenshot is mostly clipped white, but its print is still black.
  minInked: 0.0005,
  maxGlareShare: 0.05,
};

/** Bump when an algorithm or threshold changes, so telemetry compares like with like. */
export const PHOTO_CHECK_VERSION = "q2";

/** Floor for the contrast a Laplacian score is divided by, so a blank receipt doesn't blow it up. */
const MIN_RANGE = 40;
/** Smallest mask, in pixels at QUALITY_EDGE, that is worth judging. */
const MIN_AREA = 1000;

export type PhotoCheck = {
  version: string;
  /** Ordered by how much each hurts OCR. */
  issues: PhotoIssue[];
  sharpness: Sharpness & {
    /** `score` over the squared print contrast: faded print in focus is not blur. */
    normalised: number;
  };
  exposure: Exposure;
  glare: Glare;
};

const FULL: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

/**
 * Checks a photo of a receipt without a model. `rgb` is the crop box, at most about
 * `QUALITY_EDGE` on its long edge (larger input is area-averaged down first). `quad` is the
 * receipt's outline in 0..1 of that box (null: the whole box). `level` is the detector's, and
 * `expectOutline` says a missing outline is worth a warning (a camera photo the user did not
 * crop by hand).
 */
export function checkPhoto(
  rgb: Pixels,
  quad: Quad | null,
  level: Detection["level"],
  { expectOutline = false, thresholds = PHOTO_THRESHOLDS } = {} as {
    expectOutline?: boolean;
    thresholds?: PhotoThresholds;
  },
): PhotoCheck {
  const small = toRgba(rgb, QUALITY_EDGE);
  const grey = toLuma(small, QUALITY_EDGE);
  const mask = quadMask(quad ?? FULL, grey.width, grey.height);
  const sharp = sharpness(grey, mask);
  const light = exposure(grey, mask);
  const flare = glare(small, mask, sharp.score);
  const range = Math.max(MIN_RANGE, light.p95 - light.p5);
  const normalised = sharp.score / (range * range);

  // A mask this small is not a receipt (a degenerate quad, a sliver): there is nothing to judge.
  let area = 0;
  for (let i = 0; i < mask.length; i++) area += mask[i]!;
  const issues: PhotoIssue[] = [];
  if (area >= MIN_AREA) {
    if (sharp.textTiles > 0 && normalised < thresholds.minSharpness) issues.push("blurry");
    if (light.p95 < thresholds.maxDarkP95) issues.push("dark");
    if (flare.largest > thresholds.maxGlareShare) issues.push("glare");
    // Washed out means the print is gone too, not just that white paper clips.
    if (
      light.clipped > thresholds.maxClipped &&
      light.p95 - light.p5 < thresholds.minContrast &&
      light.inked < thresholds.minInked &&
      sharp.textTiles <= 0.1 * sharp.tiles
    )
      issues.push("overexposed");
  }
  if (expectOutline && level === "none") issues.push("no_outline");

  return {
    version: PHOTO_CHECK_VERSION,
    issues,
    sharpness: { ...sharp, normalised },
    exposure: light,
    glare: flare,
  };
}
