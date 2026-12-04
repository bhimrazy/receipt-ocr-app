import { uploadInfo } from "@/lib/upload-prep";
import { setUploadInfo } from "@/lib/upload-telemetry";
import type { UploadOutcome } from "./batch-queue";

/** The workspace the page shows, sent with each upload; read by POST /api/receipts. */
export const WORKSPACE_HEADER = "x-workspace-id";

/** The id the client made for this file; the server uses it as the receipt's id, so a retry can't duplicate it. */
export const UPLOAD_ID_HEADER = "x-upload-id";

/**
 * POST /api/receipts with upload progress. XMLHttpRequest because fetch still has no
 * upload progress events in every browser.
 */
export function postReceipt(
  file: File,
  mode: "instant" | "queued",
  onProgress: (fraction: number) => void = () => {},
  /** The workspace the page shows; the server refuses the upload if the session moved on. */
  organizationId?: string,
  /** A v4 UUID that stays with the file across retries. */
  uploadId?: string,
): Promise<UploadOutcome> {
  const form = new FormData();
  form.set("file", file);
  form.set("mode", mode);
  if (organizationId) form.set("organizationId", organizationId);
  setUploadInfo(form, uploadInfo(file));
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/receipts");
    // Lets the server refuse a switched workspace before it reads the file.
    if (organizationId) xhr.setRequestHeader(WORKSPACE_HEADER, organizationId);
    if (uploadId) xhr.setRequestHeader(UPLOAD_ID_HEADER, uploadId);
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      const body = (xhr.response ?? null) as {
        receiptId?: string;
        error?: string;
        kind?: string;
        full?: boolean;
      } | null;
      if (xhr.status >= 200 && xhr.status < 300 && body?.receiptId) {
        resolve({ ok: true, receiptId: body.receiptId });
        return;
      }
      const retryAfter = Number(xhr.getResponseHeader("Retry-After"));
      resolve({
        ok: false,
        status: xhr.status,
        error: body?.error ?? "The upload failed. Try again.",
        retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
        ...(body?.kind === "storage" ? { storage: body.full === true ? "full" : "no-fit" } : {}),
        ...(body?.kind === "workspace" ? { workspaceChanged: true as const } : {}),
      });
    };
    xhr.onerror = () =>
      resolve({
        ok: false,
        error: "The upload didn't reach the server. Check your connection and try again.",
      });
    xhr.send(form);
  });
}
