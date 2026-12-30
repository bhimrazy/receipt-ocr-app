import type { UploadOutcome } from "./batch-queue";
import { takeOriginal } from "./original-photo";
import { originalQueue } from "./original-queue";
import { postReceipt } from "./upload-request";

/** A file ready to upload. */
export type ReceiptUpload = {
  file: File;
  /** The workspace shown when the file was added, sent with its upload. */
  organizationId?: string;
};

/** With originals off, the photo this file was cropped from is let go now, not after the upload. */
export function receiptUpload(
  file: File,
  organizationId: string | undefined,
  keepsOriginals: boolean,
): ReceiptUpload {
  if (!keepsOriginals) takeOriginal(file);
  return { file, organizationId };
}

/** Uploads a receipt and answers for it alone; the photo it was cropped from follows in the background. */
export async function uploadReceipt(
  { file, organizationId }: ReceiptUpload,
  mode: "instant" | "queued",
  onProgress?: (fraction: number) => void,
  id?: string,
): Promise<UploadOutcome> {
  const outcome = await postReceipt(file, mode, onProgress, organizationId, id);
  try {
    const photo = outcome.ok && takeOriginal(file);
    if (photo) originalQueue.add({ receiptId: outcome.receiptId, organizationId, photo });
  } catch {
    // The receipt is uploaded; reporting this would show it as failed.
  }
  return outcome;
}
