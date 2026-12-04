import type { LocalOcr } from "@/lib/ocr-local/client";

type ClientModule = Pick<
  typeof import("@/lib/ocr-local/client"),
  "createLocalOcr" | "LocalOcrError"
>;

/** The on-device reader for the page: loading or loaded, and whether the visitor dropped it. */
export type Reader = {
  ocr: LocalOcr | null;
  ready: Promise<LocalOcr>;
  loaded: boolean;
  dropped: boolean;
};

/** A read on an old phone can pass the client's 10 s default; the page waits longer before giving up. */
export const WARM_TIMEOUT_MS = 30_000;

/**
 * Starts loading the reader: the client module, then the worker and its models. The module is
 * imported on the visitor's first action, never on page load.
 */
export function startReader(
  onProgress: (entry: Reader, loaded: number, total: number) => void,
  load: () => Promise<ClientModule> = () => import("@/lib/ocr-local/client"),
): Reader {
  const entry: Reader = { ocr: null, loaded: false, dropped: false, ready: null! };
  entry.ready = (async () => {
    const { createLocalOcr, LocalOcrError } = await load();
    const ocr = createLocalOcr({
      onProgress: (loaded, total) => onProgress(entry, loaded, total),
      warmTimeoutMs: WARM_TIMEOUT_MS,
    });
    entry.ocr = ocr;
    // Cancelled while the module loaded: don't start a download nobody will stop.
    if (entry.dropped) {
      ocr.dispose();
      throw new LocalOcrError("disposed");
    }
    await ocr.init();
    entry.loaded = true;
    return ocr;
  })();
  // Failures are handled where `ready` is awaited; this keeps an early Cancel quiet.
  entry.ready.catch(() => undefined);
  return entry;
}

/** Ends the reader's worker and any download in flight; the next read starts a new one. */
export function dropReader(entry: Reader | null) {
  if (!entry) return;
  entry.dropped = true;
  entry.ocr?.dispose();
}
