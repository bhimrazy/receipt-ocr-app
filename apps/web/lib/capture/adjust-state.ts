import { isDetected, isFullFrame, type EditState } from "./edit-state";

/**
 * What the Crop step shows and offers, from the edit alone.
 * - `finding`: no edit yet (decoding or detecting).
 * - `on-outline`: the crop is on the receipt we found.
 * - `full-kept`: the user chose the full image where a receipt was found.
 * - `unsure-full`: the photo started whole because the receipt's edges were unsure.
 * - `adjusted`: the crop was moved by hand, with a receipt found.
 * - `none-found`: detection found nothing.
 */
export type AdjustState =
  "finding" | "on-outline" | "full-kept" | "unsure-full" | "adjusted" | "none-found";

/** `chose`: the user has already pressed Auto crop, Full image or Done on this photo. */
export function adjustState(edit: EditState | null, chose = false): AdjustState {
  if (!edit) return "finding";
  if (!edit.detected) return "none-found";
  if (isDetected(edit)) return "on-outline";
  if (!isFullFrame(edit.quad)) return "adjusted";
  return edit.start === "full" && !chose ? "unsure-full" : "full-kept";
}

/**
 * The photo uploads whole though the user never said so: it started that way, because the receipt's
 * edges were unsure or not found, and nobody has settled its crop.
 */
export const isUncropped = (edit: EditState, chose: boolean) =>
  isFullFrame(edit.quad) && edit.start === "full" && !chose;

/**
 * The photo is cropped to an outline the two detectors disagree on, and nobody has settled it. Such
 * an outline is often wrong, so it must never look like a sure crop.
 */
export const isUnsureCrop = (edit: EditState, chose: boolean) =>
  edit.start === "outline" && edit.level === "suggest" && isDetected(edit) && !chose;

/** Which tools act now. An unavailable one is `aria-disabled`, not `disabled`, so focus stays. */
export function adjustTools(edit: EditState | null) {
  return {
    rotate: edit !== null,
    autoCrop: edit !== null && edit.detected !== null && !isDetected(edit),
    fullImage: edit !== null && !isFullFrame(edit.quad),
  };
}

/** The one polite announcement when a photo's edit is first ready. */
export function foundAnnouncement(edit: EditState): string {
  if (!edit.detected) return "Couldn't find the receipt's edges.";
  return isDetected(edit)
    ? "Receipt found and cropped. Check the edges."
    : "Receipt edges unclear. Starting with the full image.";
}

export const AUTO_CROP_ANNOUNCEMENT = "Cropped to the receipt.";
export const FULL_IMAGE_ANNOUNCEMENT = "Using the full image.";
