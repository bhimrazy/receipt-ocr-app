import { isDetected, isFullFrame, type EditState } from "./edit-state";

/**
 * What the Adjust corners step shows and offers, from the edit alone.
 * - `finding`: no edit yet (decoding or detecting).
 * - `on-outline`: the crop is on the receipt we found.
 * - `unsure-outline`: the same, but detection only suggested that outline.
 * - `full-kept`: the user chose the full image where a receipt was found.
 * - `unsure-full`: the photo started whole because the receipt's edges were unsure.
 * - `adjusted`: the crop was moved by hand, with a receipt found.
 * - `none-found`: detection found nothing.
 */
export type AdjustState =
  | "finding"
  | "on-outline"
  | "unsure-outline"
  | "full-kept"
  | "unsure-full"
  | "adjusted"
  | "none-found";

/** `chose`: the user has already pressed Auto crop or Full image on this photo. */
export function adjustState(edit: EditState | null, chose = false): AdjustState {
  if (!edit) return "finding";
  if (!edit.detected) return "none-found";
  if (isDetected(edit)) return edit.level === "suggest" ? "unsure-outline" : "on-outline";
  if (!isFullFrame(edit.quad)) return "adjusted";
  return edit.start === "full" && !chose ? "unsure-full" : "full-kept";
}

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
  if (!isDetected(edit)) return "Receipt edges unclear. Starting with the full image.";
  return edit.level === "suggest"
    ? "Receipt cropped, but we're less sure of the edges. Check them before you continue."
    : "Receipt found and cropped. Check the edges.";
}

export const AUTO_CROP_ANNOUNCEMENT = "Cropped to the receipt.";
export const FULL_IMAGE_ANNOUNCEMENT = "Using the full image.";
