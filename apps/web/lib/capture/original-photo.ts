import type { OriginalEdit } from "@receipt-ocr/core";

/**
 * Which photo, and which edit of it, each upload file was made from, so the full photo can be sent
 * after the receipt (`original-queue`). Holds the picked file or camera JPEG, never decoded pixels.
 * Part of the upload page's first load, so it imports no capture code; `note-original` fills it.
 */

/** The form field carrying the edit, as JSON; read by POST /api/receipts/[id]/original. */
export const ORIGINAL_EDIT_FIELD = "edit";

export type OriginalPhoto = { blob: Blob; edit: OriginalEdit };

const originals = new WeakMap<File, OriginalPhoto>();

export function rememberOriginal(file: File, original: OriginalPhoto) {
  originals.set(file, original);
}

/** The photo behind `file`, once: it is forgotten here, so it isn't kept in memory with the file. */
export function takeOriginal(file: File): OriginalPhoto | undefined {
  const original = originals.get(file);
  originals.delete(file);
  return original;
}
