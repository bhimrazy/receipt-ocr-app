import { PHOTO_WARNINGS, type PhotoCheck, type PhotoIssue } from "@receipt-ocr/vision";
import { editKey, type EditState } from "./edit-state";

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

// With Retake on screen the fix is the action, so the line is short. Without it (a picked file or
// the phone's camera app) the line only states the risk; the screen never asks for what it can't do.
const RETAKE: Record<PhotoIssue, string> = {
  dark: "Photo looks dark. Retake it in more light.",
  glare: "Glare may hide text. Tilt the receipt and retake.",
  overexposed: "Photo looks too bright. Retake it out of direct light.",
  blurry: "Photo looks blurry. Hold still and retake.",
  no_outline: "The receipt's edges weren't found. Retake with the whole receipt in view.",
};
const NOTE: Record<PhotoIssue, string> = {
  dark: "Photo looks dark, so some text may not be read.",
  glare: "Glare may hide some text.",
  overexposed: "Photo looks too bright, so some text may not be read.",
  blurry: "Photo looks blurry, so some text may not be read.",
  no_outline: "The receipt's edges weren't found. Drag the corners to the receipt.",
};
const SHORT: Record<PhotoIssue, string> = {
  dark: "dark",
  glare: "glare",
  overexposed: "too bright",
  blurry: "blurry",
  no_outline: "no edges",
};

/** The issues worth showing: all of them except those still only measured (see `PHOTO_WARNINGS`). */
export const warnedIssues = (issues: readonly PhotoIssue[]) =>
  issues.filter((issue) => PHOTO_WARNINGS.includes(issue));

/** One line for the worst issue, naming the rest; null when there is nothing to say. */
export function photoHint(
  issues: readonly PhotoIssue[],
  canRetake: boolean,
  /** In the Crop step the corners can be dragged; in Preview the Crop button reaches them. */
  adjusting = true,
): string | null {
  const [first, ...rest] = issues;
  if (!first) return null;
  const line =
    first === "no_outline" && !canRetake && !adjusting
      ? "The receipt's edges weren't found. Crop it, or upload it as it is."
      : (canRetake ? RETAKE : NOTE)[first];
  return rest.length === 0 ? line : `${line} Also: ${rest.map((i) => SHORT[i]).join(", ")}.`;
}

/** The edit's shape (crop and turn, not the filter): what the photo check depends on. */
export const shapeKeyOf = (id: string, edit: EditState) =>
  `${id}:${editKey({ ...edit, filter: "original" })}`;

/** The photo check of one photo's crop, tagged with the shape it was made for. */
export type Checked = {
  key: string;
  check: PhotoCheck;
  info: PhotoCheckInfo;
  /** Made from a small copy while the photo was off screen: marks the strip, never reaches telemetry. */
  background?: boolean;
  /** The photo would upload whole. Only on a background check: an opened photo has its own edit. */
  uncropped?: boolean;
};

/**
 * The telemetry to send with a photo: only a full-size check made for the crop being sent. A
 * background check (small copy, possibly another crop) and a stale one are never sent.
 */
export function checkToSend(
  made: Checked | undefined,
  id: string,
  saved: EditState | undefined,
): PhotoCheckInfo | undefined {
  if (!made || !saved || made.background) return undefined;
  return made.key === shapeKeyOf(id, saved) ? made.info : undefined;
}

/** Adds a check unless the photo already has one: a background result never replaces a real one. */
export function addCheck(
  all: Record<string, Checked>,
  id: string,
  made: Checked,
): Record<string, Checked> {
  return all[id] ? all : { ...all, [id]: made };
}

/**
 * What the live region should say now: `prefix` plus the warning, "" to clear it (a clean
 * photo), or null to leave it. `seen` holds the last warning text per photo and is updated. Within
 * a photo it speaks only when the warning text changes; on moving to another photo (`switched`)
 * it always says that photo's state.
 */
export function announcementFor(
  seen: Record<string, string>,
  id: string,
  warning: string | null,
  prefix = "",
  switched = false,
): string | null {
  if (!switched && seen[id] === (warning ?? "")) return null;
  seen[id] = warning ?? "";
  return warning ? `${prefix}${warning}` : "";
}
