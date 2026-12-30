import type { Quad } from "@receipt-ocr/vision";
import { editKey, initialEdit, rotateClockwise, type EditState } from "./edit-state";
import type { Filter } from "./filters";

/**
 * Remembers which photo, and which edit of it, each upload file was made from, so the full photo
 * can be sent after the receipt (`send-originals`). Holds the picked file or camera JPEG, never
 * decoded pixels.
 */

/** The form field carrying the edit, as JSON; read by POST /api/receipts/[id]/original. */
export const ORIGINAL_EDIT_FIELD = "edit";

export type OriginalPhoto = {
  blob: Blob;
  /** Corners 0..1 across the photo itself (EXIF orientation applied), before `rotation`. */
  corners: Quad;
  rotation: EditState["rotation"];
  filter: Filter;
};

const UNEDITED = editKey(initialEdit());
const originals = new WeakMap<File, OriginalPhoto>();

/** The crop as it lies on the photo before it was turned, its corners again from the top left. */
export function cornersOnPhoto(edit: EditState): Quad {
  let state = edit;
  while (state.rotation !== 0) state = rotateClockwise(state);
  return state.quad;
}

/** Notes the photo behind `file`; nothing for an unedited one, whose upload already shows it all. */
export function noteOriginal(file: File, blob: Blob, edit: EditState) {
  if (editKey(edit) === UNEDITED) return;
  originals.set(file, {
    blob,
    corners: cornersOnPhoto(edit),
    rotation: edit.rotation,
    filter: edit.filter,
  });
}

/** The photo noted for `file`, once: it is forgotten here, so an unsent one isn't kept in memory. */
export function takeOriginal(file: File): OriginalPhoto | undefined {
  const original = originals.get(file);
  originals.delete(file);
  return original;
}
