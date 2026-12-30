import { encodeUpload, MODEL_LONG_EDGE } from "@/lib/upload-prep";
import { ORIGINAL_EDIT_FIELD, type OriginalPhoto } from "./original-photo";
import type { OriginalToSend } from "./original-queue";
import { loadImage } from "./render";
import { WORKSPACE_HEADER } from "./upload-request";

/** The heavy half of `original-queue`, which loads it when there is a photo to send. */

/** Decoded pixels are at most this many, enough for the encoder to draw at Sharpest. */
const DECODE_PIXELS = MODEL_LONG_EDGE ** 2;

/** One request may take this long; without a limit a hung one would hold up every photo after it. */
export const SEND_TIMEOUT_MS = 60_000;

/** The whole photo at Sharpest's size, as a new JPEG. The bitmap is closed before this returns. */
export async function encodeOriginal(photo: OriginalPhoto): Promise<File> {
  const bitmap = await loadImage(photo.blob, DECODE_PIXELS);
  try {
    return await encodeUpload(bitmap, "original.jpg", { size: "larger" });
  } finally {
    bitmap.close();
  }
}

/** Resolves to whether another try could help: no answer in time, or a server error. */
export async function postOriginal(
  { receiptId, organizationId, photo }: OriginalToSend,
  file: File,
): Promise<boolean> {
  const form = new FormData();
  form.set("file", file);
  form.set(ORIGINAL_EDIT_FIELD, JSON.stringify(photo.edit));
  try {
    const response = await fetch(`/api/receipts/${receiptId}/original`, {
      method: "POST",
      body: form,
      headers: organizationId ? { [WORKSPACE_HEADER]: organizationId } : undefined,
      priority: "low",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    return response.status >= 500;
  } catch {
    return true;
  }
}
