import { DOC_CORNER_LEAN, ortWasmUrl } from "@receipt-ocr/ocr-local";
import type { ModelFallback } from "./outline-protocol";

/** In localStorage only while the corner model loads and first runs, so one found later was left by a page that died. */
export const LOAD_MARKER_KEY = "receiptocr.corner-model";
/**
 * How long the model stays off after a page died loading it. The first time may be the phone
 * ending a page that was only short of memory, so it is tried again after a day. A second time in
 * a row looks like a phone that can't run it; a month is about how often browsers get updates.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
export const RETRY_AFTER_MS = { first: DAY_MS, again: 30 * DAY_MS };

/** `deaths`: pages in a row that died loading this version, this one included if it dies too. */
type Marker = { version: string; at: number; deaths: number };

/** Changes with the model file and with the runtime binary (its name carries a content hash). */
export const modelVersion = () =>
  `${DOC_CORNER_LEAN.file.sha256.slice(0, 12)}:${ortWasmUrl().pathname.split("/").at(-1)}`;

/** What an earlier page left behind by dying while it loaded this version, or null. */
function leftBehind(): Marker | null {
  const raw = localStorage.getItem(LOAD_MARKER_KEY);
  if (!raw) return null;
  try {
    const marker = JSON.parse(raw) as Marker;
    return marker.version === modelVersion() && marker.deaths > 0 ? marker : null;
  } catch {
    return null;
  }
}

function tooSoon({ at, deaths }: Marker): boolean {
  // abs: a clock that was wrong when the marker was written can't keep the model off for good.
  return Math.abs(Date.now() - at) < RETRY_AFTER_MS[deaths > 1 ? "again" : "first"];
}

/**
 * Why the model must not load here, or null. Without storage or Web Locks a crash would go
 * unnoticed and repeat on every visit, so the model stays off.
 */
export function modelLoadRefusal(): ModelFallback | null {
  try {
    if (!navigator.locks) return "unsupported";
    const marker = leftBehind();
    return marker && tooSoon(marker) ? "crashed" : null;
  } catch {
    return "unsupported";
  }
}

function writeMarker(marker: Marker) {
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
    const before = leftBehind();
    const mark = () =>
      writeMarker({ version: modelVersion(), at: Date.now(), deaths: (before?.deaths ?? 0) + 1 });
    /** Not a crash if the page goes now; what an earlier page left still counts. */
    const lift = () => {
      if (!before) return clearMarker();
      try {
        writeMarker(before);
      } catch {
        // Storage was blocked after the load began.
      }
    };
    const sync = () => {
      if (document.visibilityState === "hidden") return lift();
      try {
        mark();
      } catch {
        // The load is already running; it goes on without a marker.
      }
    };
    mark();
    if (document.visibilityState === "hidden") lift();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", lift);
    grant(null);
    await finished;
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("pagehide", lift);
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
