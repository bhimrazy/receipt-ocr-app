import { DOC_CORNER_LEAN, ortWasmUrl, unsupportedReason } from "@receipt-ocr/ocr-local";
import { modelLoadRefusal } from "./model-load-guard";

type Connection = { saveData?: boolean; effectiveType?: string; type?: string };

/** Connection types a prefetch may use; a browser that does not say counts as unknown. */
const UNMETERED_TYPES = new Set([undefined, "wifi", "ethernet", "unknown"]);

/**
 * Whether to fetch the corner model ahead of the camera: only on a touch device (the camera is
 * offered there; desktops never get it), only when the browser reports the connection, its type
 * is Wi-Fi, Ethernet or unknown (never cellular), its effective type is `4g`, and Save-Data is
 * off. Safari reports no connection, so it loads the model when the camera opens.
 */
export function shouldPrefetch(env: {
  coarsePointer: boolean;
  modelRuns: boolean;
  connection: Connection | undefined;
}): boolean {
  const { coarsePointer, modelRuns, connection } = env;
  if (!coarsePointer || !modelRuns || !connection || connection.saveData === true) return false;
  return UNMETERED_TYPES.has(connection.type) && connection.effectiveType === "4g";
}

/**
 * Once a page load, and not at all once the camera's worker has asked for the model itself: later
 * mounts of the upload panel would only read the files back out of the cache.
 */
let prefetched = false;

/** The production off switch, inlined at build: `NEXT_PUBLIC_CORNER_MODEL=off` (docs/runbook.md). */
export const cornerModelSwitchedOff = () =>
  process.env.NEXT_PUBLIC_CORNER_MODEL?.trim().toLowerCase() === "off";

/** Called when the outline worker starts, which loads the model on its own. */
export function cornerModelRequested() {
  prefetched = true;
}

/** The files the camera's worker would fetch: the model and the runtime binary. */
export const prefetchUrls = () => [
  new URL(DOC_CORNER_LEAN.file.name, new URL(DOC_CORNER_LEAN.baseUrl, location.href)).href,
  ortWasmUrl().href,
];

/**
 * Fetches the corner model's files at low priority once the page is idle, so the HTTP cache (and
 * the service worker's model cache) hold them before the camera opens. Returns a cancel for a
 * prefetch that has not started; one under way finishes, since its bytes fill the same caches.
 * It only downloads: nothing is compiled before the camera or a photo asks for the model.
 */
export function prefetchCornerModel(): () => void {
  if (prefetched) return () => {};
  const env = {
    coarsePointer: window.matchMedia?.("(pointer: coarse)").matches === true,
    modelRuns:
      !cornerModelSwitchedOff() && unsupportedReason() === null && modelLoadRefusal() === null,
    connection: (navigator as Navigator & { connection?: Connection }).connection,
  };
  if (!shouldPrefetch(env)) return () => {};
  const run = () => {
    if (prefetched) return;
    prefetched = true;
    for (const url of prefetchUrls()) {
      fetch(url, { priority: "low" })
        .then((res) => res.arrayBuffer())
        .catch(() => {
          // A prefetch that fails costs nothing: the camera fetches the file when it needs it.
        });
    }
  };
  const idle = window.requestIdleCallback?.(run, { timeout: 10_000 });
  const timer = idle === undefined ? window.setTimeout(run, 3000) : undefined;
  return () => {
    if (idle !== undefined) window.cancelIdleCallback(idle);
    window.clearTimeout(timer);
  };
}
