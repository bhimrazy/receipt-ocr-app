import type { Quad } from "@receipt-ocr/vision";
import { isDetected, isFullFrame, type EditState } from "./edit-state";

/**
 * What the Crop step shows and offers, from the edit in the editor alone.
 * - `finding`: no edit yet (decoding or detecting).
 * - `on-outline`: the crop is on the receipt we found.
 * - `unsure-outline`: the same, but detection only suggested that outline and nobody has settled it.
 * - `full-kept`: the user chose the whole photo where a receipt was found.
 * - `adjusted`: the crop was moved by hand, with a receipt found.
 * - `none-found`: detection found nothing.
 */
export type AdjustState =
  "finding" | "on-outline" | "unsure-outline" | "full-kept" | "adjusted" | "none-found";

/** `chose`: the user has already pressed Auto crop, Whole photo, Use this crop or Done here. */
export function adjustState(edit: EditState | null, chose = false): AdjustState {
  if (!edit) return "finding";
  if (!edit.detected) return "none-found";
  if (isDetected(edit)) return edit.level === "suggest" && !chose ? "unsure-outline" : "on-outline";
  return isFullFrame(edit.quad) ? "full-kept" : "adjusted";
}

/**
 * The photo uploads whole though the user never said so: it started that way, because the receipt's
 * edges were unsure or not found, and nobody has settled its crop.
 */
export const isUncropped = (edit: EditState, chose: boolean) =>
  isFullFrame(edit.quad) && edit.start === "full" && !chose;

/**
 * The outline of a photo left whole because we weren't sure of it: drawn on the photo in Preview,
 * and where the frame starts in Crop. Null when there is none or the user has settled the crop.
 */
export const guessOf = (edit: EditState, chose: boolean): Quad | null =>
  isUncropped(edit, chose) ? edit.detected : null;

/** The user took the outline we weren't sure of, so they can also go back to the whole photo. */
export const tookGuess = (edit: EditState, chose: boolean) =>
  edit.start === "full" && isDetected(edit) && chose;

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
    : "Not sure of the receipt's edges. The whole photo is kept.";
}

export const AUTO_CROP_ANNOUNCEMENT = "Cropped to the receipt.";
export const TOOK_GUESS_ANNOUNCEMENT = "Cropped to our best guess. Check that nothing is cut off.";
export const FULL_IMAGE_ANNOUNCEMENT = "Using the whole photo.";
