import { encodeUpload, MODEL_LONG_EDGE } from "@/lib/upload-prep";
import { whenIdle } from "./idle";
import { ORIGINAL_EDIT_FIELD, type OriginalPhoto } from "./original-photo";
import { loadImage } from "./render";
import { WORKSPACE_HEADER } from "./upload-request";

/**
 * Sends the full photos behind edited receipts, in the background, once those receipts are
 * uploaded. Best effort: one at a time, one retry, and any failure is dropped without a word. It
 * lives outside the page's components, so opening the scanned receipt doesn't cut it off.
 */

export type OriginalToSend = {
  receiptId: string;
  /** The workspace the receipt went to; the server refuses if the session has moved on. */
  organizationId?: string;
  photo: OriginalPhoto;
};

/** Pause before the one retry. */
const RETRY_MS = 5_000;

/** Decoded pixels are at most this many, enough for the encoder to draw at Sharpest. */
const DECODE_PIXELS = MODEL_LONG_EDGE ** 2;

/** The browser asks pages to use less data. Only Chromium has either signal. */
export function savesData(): boolean {
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  return (
    connection?.saveData === true ||
    window.matchMedia("(prefers-reduced-data: reduce)").matches === true
  );
}

/** The whole photo at Sharpest's size, as a new JPEG, so without its EXIF. The bitmap is closed before this returns. */
async function encode(photo: OriginalPhoto): Promise<File> {
  const bitmap = await loadImage(photo.blob, DECODE_PIXELS);
  try {
    return await encodeUpload(bitmap, "original.jpg", { size: "larger" });
  } finally {
    bitmap.close();
  }
}

/** Resolves to whether another try could help: no answer, or a server error. */
async function post({ receiptId, organizationId, photo }: OriginalToSend, file: File) {
  const form = new FormData();
  form.set("file", file);
  const { corners, rotation, filter } = photo;
  form.set(ORIGINAL_EDIT_FIELD, JSON.stringify({ corners, rotation, filter }));
  try {
    const response = await fetch(`/api/receipts/${receiptId}/original`, {
      method: "POST",
      body: form,
      headers: organizationId ? { [WORKSPACE_HEADER]: organizationId } : undefined,
      priority: "low",
    });
    return response.status >= 500;
  } catch {
    return true;
  }
}

export function createOriginalSender({
  encodePhoto = encode,
  send = post,
  idle = () => new Promise<void>((resolve) => whenIdle(resolve)),
  wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  skip = savesData,
}: {
  encodePhoto?: (photo: OriginalPhoto) => Promise<File>;
  send?: (original: OriginalToSend, file: File) => Promise<boolean>;
  idle?: () => Promise<void>;
  wait?: (ms: number) => Promise<void>;
  skip?: () => boolean;
} = {}) {
  /** Added, waiting for `flush`. */
  let held: OriginalToSend[] = [];
  let queue: OriginalToSend[] = [];
  let running = false;

  async function sendOne(original: OriginalToSend) {
    await idle();
    const file = await encodePhoto(original.photo);
    if (!(await send(original, file))) return;
    await wait(RETRY_MS);
    await send(original, file);
  }

  async function run() {
    if (running) return;
    running = true;
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        await sendOne(next);
      } catch {
        // The photo couldn't be decoded or encoded: the receipt has its cropped copy.
      }
    }
    running = false;
  }

  return {
    /** Holds the photo of a receipt that has uploaded, until `flush`. */
    add(original: OriginalToSend) {
      if (!skip()) held.push(original);
    },
    /** Starts sending what is held. Called when no receipt is waiting to upload, so none competes. */
    flush() {
      queue = [...queue, ...held];
      held = [];
      return run();
    },
  };
}

export const originalSender = createOriginalSender();
