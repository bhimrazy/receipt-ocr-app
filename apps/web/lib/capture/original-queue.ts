import { whenIdle } from "./idle";
import type { OriginalPhoto } from "./original-photo";

/**
 * Sends the full photos behind edited receipts in the background, once those receipts are uploaded.
 * Best effort: one at a time, one retry, and any failure is dropped without a word. It lives outside
 * the page's components, so opening the scanned receipt doesn't cut it off. The code that encodes
 * and sends is loaded with the first photo: most uploads never need it.
 */

export type OriginalToSend = {
  receiptId: string;
  /** The workspace the receipt went to; the server refuses if the session has moved on. */
  organizationId?: string;
  photo: OriginalPhoto;
};

type Sender = {
  encodeOriginal: (photo: OriginalPhoto) => Promise<File>;
  /** Resolves to whether another try could help. */
  postOriginal: (original: OriginalToSend, file: File) => Promise<boolean>;
};

/** Pause before the one retry. */
const RETRY_MS = 5_000;

/** The browser asks pages to use less data. Only Chromium has either signal. */
export function savesData(): boolean {
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  return (
    connection?.saveData === true ||
    window.matchMedia("(prefers-reduced-data: reduce)").matches === true
  );
}

export function createOriginalQueue({
  load = () => import("./send-originals"),
  idle = () => new Promise<void>((resolve) => whenIdle(resolve)),
  wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  skip = savesData,
}: {
  load?: () => Promise<Sender>;
  idle?: () => Promise<void>;
  wait?: (ms: number) => Promise<void>;
  skip?: () => boolean;
} = {}) {
  const queue: (OriginalToSend & { retry?: true })[] = [];
  let busy = false;
  let running = false;

  async function run() {
    if (running) return;
    running = true;
    while (queue.length > 0) {
      await idle();
      if (busy) break;
      const next = queue.shift()!;
      try {
        const { encodeOriginal, postOriginal } = await load();
        const again = await postOriginal(next, await encodeOriginal(next.photo));
        if (again && !next.retry) {
          // Queued again rather than repeated here, so that a retry gives way to receipts too.
          queue.push({ ...next, retry: true });
          await wait(RETRY_MS);
        }
      } catch {
        // Couldn't be loaded, decoded or encoded: the receipt has its cropped copy.
      }
    }
    running = false;
  }

  return {
    /** Queues the photo of a receipt that has uploaded. */
    add(original: OriginalToSend) {
      if (skip()) return;
      queue.push(original);
      void run();
    },
    /** While busy (receipts uploading, camera or review open) no further photo is started. */
    setBusy(now: boolean) {
      busy = now;
      if (!busy) void run();
    },
  };
}

export const originalQueue = createOriginalQueue();
