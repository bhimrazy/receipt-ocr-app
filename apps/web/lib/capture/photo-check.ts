import { PHOTO_WARNINGS, type PhotoCheck, type PhotoIssue } from "@receipt-ocr/vision";

/** What a photo check reports to the upload's wide event: aggregate numbers and fixed tokens only. */
export type PhotoCheckInfo = {
  version: string;
  issues: PhotoIssue[];
  /** Contrast-normalised Laplacian variance of the receipt. */
  sharpness: number;
  /** The raw p80 Laplacian variance behind `sharpness`, rounded. */
  laplacian: number;
  p95: number;
  p5: number;
  /** Largest glare blob as a share of the receipt. */
  glare: number;
  /** This photo replaced one the user retook. */
  retaken: boolean;
  /** How long the check took on this device, ms. */
  ms: number;
};

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

export function photoCheckInfo(check: PhotoCheck, ms: number, retaken = false): PhotoCheckInfo {
  return {
    version: check.version,
    issues: check.issues,
    sharpness: round(check.sharpness.normalised, 4),
    laplacian: Math.round(check.sharpness.score),
    p95: check.exposure.p95,
    p5: check.exposure.p5,
    glare: round(check.glare.largest, 3),
    retaken,
    ms: Math.round(ms),
  };
}

const LINES: Record<PhotoIssue, string> = {
  blurry: "Looks blurry. Hold still and retake if the text is hard to read.",
  dark: "Looks dark. More light helps.",
  glare: "Glare on the receipt may hide text. Tilt the receipt or the phone.",
  overexposed: "Looks washed out. Avoid direct light.",
  no_outline: "We couldn't find the receipt's edges. Check the whole receipt is in the photo.",
};

/** The issues worth showing: all of them except those still only measured (see `PHOTO_WARNINGS`). */
export const warnedIssues = (issues: readonly PhotoIssue[]) =>
  issues.filter((issue) => PHOTO_WARNINGS.includes(issue));

/** One line for the worst issue, with a count of the rest; null when there is nothing to say. */
export function photoHint(issues: readonly PhotoIssue[]): string | null {
  const [first, ...rest] = issues;
  if (!first) return null;
  if (rest.length === 0) return LINES[first];
  return `${LINES[first]} ${rest.length} more ${rest.length === 1 ? "issue" : "issues"} found.`;
}
