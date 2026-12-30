import { DOC_CORNER_LEAN, ortWasmUrl } from "@receipt-ocr/ocr-local";
import type { ModelFallback } from "./outline-protocol";

/** In localStorage only while the corner model loads and first runs, so one found later was left by a page that died. */
export const LOAD_MARKER_KEY = "receiptocr.corner-model";
/**
 * How long a crash keeps the model off. A device that crashes every time then crashes at most
 * once a month, about how often phones get browser updates, and a page that died for another
 * reason mid-load costs a month of the classical outline.
 */
export const RETRY_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

type Marker = { version: string; at: number };

/** Changes with the model file and with the runtime binary (its name carries a content hash). */
export const modelVersion = () =>
  `${DOC_CORNER_LEAN.file.sha256.slice(0, 12)}:${ortWasmUrl().pathname.split("/").at(-1)}`;

function crashedBefore(): boolean {
  const raw = localStorage.getItem(LOAD_MARKER_KEY);
  if (!raw) return false;
  try {
    const { version, at } = JSON.parse(raw) as Marker;
    // abs: a clock that was wrong when the marker was written can't keep the model off for good.
    return version === modelVersion() && Math.abs(Date.now() - at) < RETRY_AFTER_MS;
  } catch {
    return false;
  }
}

/**
 * Why the model must not load here, or null. Without storage or Web Locks a crash would go
 * unnoticed and repeat on every visit, so the model stays off.
 */
export function modelLoadRefusal(): ModelFallback | null {
  try {
    if (!navigator.locks) return "unsupported";
    return crashedBefore() ? "crashed" : null;
  } catch {
    return "unsupported";
  }
}

function writeMarker() {
  const marker: Marker = { version: modelVersion(), at: Date.now() };
  localStorage.setItem(LOAD_MARKER_KEY, JSON.stringify(marker));
}

function clearMarker() {
  try {
    localStorage.removeItem(LOAD_MARKER_KEY);
  } catch {
    // Storage was blocked after the load began; nothing was left to clear.
  }
}

export type ModelLoad = {
  /** Null once the model may load, or why it may not. Waits while another tab is loading it. */
  granted: Promise<ModelFallback | null>;
  /** The load is over (ready, failed or abandoned): clears the marker. */
  end(): void;
};

/**
 * Loading the model, which includes its first run (`loadCornerModel`), can end the whole page (a
 * browser crash in WebAssembly), and no code here survives to report it. So the marker is written
 * before the load and cleared after it, and a page that finds one keeps the model off.
 *
 * The lock is held for the whole load and the browser releases it when a page dies, so the holder
 * knows a marker it finds is not another tab's running load. The marker is lifted while the page
 * is hidden or being left: phones end background pages, and that is not a crash.
 */
export function beginModelLoad(): ModelLoad {
  let over = false;
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));

  const load = async (grant: (refusal: ModelFallback | null) => void) => {
    if (over) return;
    const refusal = modelLoadRefusal();
    if (refusal) return grant(refusal);
    const sync = () => {
      if (document.visibilityState === "hidden") return clearMarker();
      try {
        writeMarker();
      } catch {
        // The load is already running; it goes on without a marker.
      }
    };
    writeMarker();
    if (document.visibilityState === "hidden") clearMarker();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", clearMarker);
    grant(null);
    await finished;
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("pagehide", clearMarker);
    clearMarker();
  };

  return {
    granted: new Promise((resolve) => {
      const unavailable = () => resolve("unsupported");
      try {
        navigator.locks.request(LOAD_MARKER_KEY, () => load(resolve)).catch(unavailable);
      } catch {
        unavailable();
      }
    }),
    end() {
      over = true;
      finish();
    },
  };
}
