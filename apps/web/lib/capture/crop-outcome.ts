import type { Detection, Detector } from "@receipt-ocr/vision";
import { isDetected, isFullFrame, type CropStart, type EditState } from "./edit-state";
import { MODEL_FALLBACKS, type ModelFallback } from "./outline-protocol";

export const CROP_OUTCOMES = ["kept", "adjusted", "full_image", "manual", "none"] as const;
export type CropOutcome = (typeof CROP_OUTCOMES)[number];
export const DETECTION_LEVELS = [
  "apply",
  "suggest",
  "none",
] as const satisfies readonly Detection["level"][];
/** Where the photo came from: the in-app camera, the phone's camera app, or a picked or dropped file. */
export const CROP_SOURCES = ["camera", "camera_app", "library"] as const;
/** Whether the corner model's gate set the level, or the classical detector alone. */
export const CROP_DETECTORS = ["model", "classical"] as const satisfies readonly Detector[];
export const CROP_FALLBACKS = MODEL_FALLBACKS;
export type CropSource = (typeof CROP_SOURCES)[number];
/** The quad the photo started on: the receipt's outline or the whole photo. */
export const CROP_STARTS = ["outline", "full"] as const satisfies readonly CropStart[];

export type CropInfo = {
  outcome: CropOutcome;
  level: Detection["level"];
  /** The photo was open in the review sheet; false means the starting edit went unseen. */
  seen: boolean;
  start: CropStart;
  source?: CropSource;
  detector?: Detector;
  fallback?: ModelFallback;
};

/**
 * What became of the detected crop in the edit that is uploaded: `none` when detection found no
 * outline and the photo stayed whole, `manual` when it found none and the user cropped anyway,
 * `kept` when the crop is still the outline, `full_image` when it was dropped for the whole
 * frame (including a suggestion nobody accepted), `adjusted` for any other crop.
 */
export function cropInfo(
  edit: EditState,
  { seen, source }: { seen: boolean; source?: CropSource },
): CropInfo {
  const { level } = edit;
  const base = {
    level,
    seen,
    start: edit.start,
    ...(source ? { source } : {}),
    ...(edit.detector ? { detector: edit.detector } : {}),
    ...(edit.fallback ? { fallback: edit.fallback } : {}),
  };
  if (!edit.detected) return { outcome: isFullFrame(edit.quad) ? "none" : "manual", ...base };
  if (isDetected(edit)) return { outcome: "kept", ...base };
  return { outcome: isFullFrame(edit.quad) ? "full_image" : "adjusted", ...base };
}
