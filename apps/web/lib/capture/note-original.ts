import type { OriginalEdit } from "@receipt-ocr/core";
import type { Quad } from "@receipt-ocr/vision";
import { cropInfo, type CropOutcome } from "./crop-outcome";
import { editKey, initialEdit, rotateClockwise, type EditState } from "./edit-state";
import { rememberOriginal } from "./original-photo";

const UNEDITED = editKey(initialEdit());

/** Who placed the corners. A dropped outline counts as no crop: the corners are the whole photo. */
const CROP_SOURCE = {
  kept: "automatic",
  adjusted: "adjusted",
  manual: "manual",
  full_image: "none",
  none: "none",
} as const satisfies Record<CropOutcome, OriginalEdit["cropSource"]>;

/** The crop as it lies on the photo before it was turned, its corners again from the top left. */
export function cornersOnPhoto(edit: EditState): Quad {
  let state = edit;
  while (state.rotation !== 0) state = rotateClockwise(state);
  return state.quad;
}

/**
 * Notes the photo behind `file`; nothing for an unedited one, whose upload already shows it all.
 * `seen`: the photo was open in review, so a person let these corners stand.
 */
export function noteOriginal(file: File, blob: Blob, edit: EditState, seen: boolean) {
  if (editKey(edit) === UNEDITED) return;
  rememberOriginal(file, {
    blob,
    edit: {
      corners: cornersOnPhoto(edit),
      rotation: edit.rotation,
      filter: edit.filter,
      cropSource: CROP_SOURCE[cropInfo(edit, { seen }).outcome],
      seen,
    },
  });
}
