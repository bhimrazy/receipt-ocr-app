import { DOC_CORNER_LEAN, unsupportedReason } from "@receipt-ocr/ocr-local";
import { DETECT_EDGE, detectQuad, gateDetections, type Detection } from "@receipt-ocr/vision";
import { cornerModelRequested, cornerModelSwitchedOff } from "./corner-prefetch";
import { beginModelLoad, type ModelLoad } from "./model-load-guard";
import {
  MODEL_SIZE,
  MODEL_WAIT_MS,
  type ModelFallback,
  type OutlineDetection,
  type OutlineReply,
  type OutlineRequest,
  type WorkerMessage,
  type WorkerModelState,
} from "./outline-protocol";
import { detectOnBitmap } from "./render";

/** Viewfinder outline checks a second; each runs off the main thread where the browser allows. */
export const OUTLINE_CHECKS_PER_SECOND = 6;
export const OUTLINE_INTERVAL_MS = 1000 / OUTLINE_CHECKS_PER_SECOND;
/** A worker that has not answered a camera check after this long is dropped; a still also gets MODEL_WAIT_MS. */
const WORKER_TIMEOUT_MS = 2000;
/** A dropped worker is started again this many times, so one stall does not end the model for the session. */
const WORKER_RESTARTS = 1;
/** How long a camera check, and a still photo, wait for leave to load the model (another tab may be loading it). */
const LIVE_LEAVE_MS = 50;
const STILL_LEAVE_MS = 500;
/** How long the shared detector outlives its last user, so the review sheet finds the model warm. */
export const SHARED_IDLE_MS = 30_000;
/** Must match MODEL_CACHE in public/sw.js. */
export const MODEL_CACHE = "receiptocr-models-v1";

export type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "addEventListener">;

export type OutlineDetector = {
  /**
   * Looks for the receipt in the current video frame. `undefined` means the check was skipped
   * because the previous one is still running; `null` means the check itself failed.
   */
  detect(video: HTMLVideoElement): Promise<OutlineDetection | null | undefined>;
  /** The gated detection of a still photo; the classical one alone when the model can't answer. */
  detectStill(bitmap: ImageBitmap): Promise<OutlineDetection>;
  close(): void;
};

type Options = {
  createWorker?: () => WorkerLike | null;
  /** Why the model is off for this detector; null runs it. */
  modelOff?: ModelFallback | null;
  /** Asks for leave to load the model, once per worker (`beginModelLoad`). */
  beginLoad?: () => ModelLoad;
  /** The classical detection of a still photo, run on the page. */
  classicalStill?: (bitmap: ImageBitmap) => Detection;
};

const defaultWorker = (): WorkerLike | null => {
  if (
    typeof Worker === "undefined" ||
    typeof OffscreenCanvas === "undefined" ||
    typeof createImageBitmap === "undefined"
  ) {
    return null;
  }
  try {
    return new Worker(new URL("./outline.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
};

type Connection = { saveData?: boolean };

/** Why the model doesn't run here (switched off, no runtime support, or Save-Data), or null. */
export function modelOffReason(
  env: { switchedOff?: boolean; unsupported: string | null; connection?: Connection } = {
    switchedOff: cornerModelSwitchedOff(),
    unsupported: unsupportedReason(),
    connection: (navigator as Navigator & { connection?: Connection }).connection,
  },
): ModelFallback | null {
  if (env.switchedOff) return "off";
  if (env.unsupported !== null) return "unsupported";
  return env.connection?.saveData === true ? "save_data" : null;
}

function mainThreadDetect(video: HTMLVideoElement, canvas: HTMLCanvasElement): Detection | null {
  const { width, height } = detectSize(video);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  return detectQuad(ctx.getImageData(0, 0, width, height));
}

function detectSize(video: HTMLVideoElement) {
  const scale = DETECT_EDGE / Math.max(video.videoWidth, video.videoHeight);
  return {
    width: Math.max(1, Math.round(video.videoWidth * scale)),
    height: Math.max(1, Math.round(video.videoHeight * scale)),
  };
}

/** The frame squashed to the model's square, or null where the engine ignores the resize. */
async function square(source: ImageBitmapSource): Promise<ImageBitmap | null> {
  const bitmap = await createImageBitmap(source, {
    resizeWidth: MODEL_SIZE,
    resizeHeight: MODEL_SIZE,
    resizeQuality: "medium",
  });
  if (bitmap.width === MODEL_SIZE && bitmap.height === MODEL_SIZE) return bitmap;
  bitmap.close();
  return null;
}

/**
 * Live checks run one at a time, never queued: while one runs, `detect` answers `undefined`.
 * Each check sends the worker a frame shrunk for the classical detector and, with the model on,
 * a 224 px square for it; the page then gates the two (`gateDetections`). The model loads in the
 * worker on first use, in the background. A camera check or still photo that stalls, or a worker
 * that errors, drops the worker; the next one starts a new worker, up to WORKER_RESTARTS times,
 * and after that the classical detector runs alone on the page, as before the model. A still
 * photo the worker never answered uses the classical detection. No square is sent, and so no model
 * loads, before `beginLoad` gives leave; a refusal keeps the model off for this detector.
 */
export function createOutlineDetector({
  createWorker = defaultWorker,
  modelOff = null,
  beginLoad = beginModelLoad,
  classicalStill = detectOnBitmap,
}: Options = {}): OutlineDetector {
  let worker: WorkerLike | null = null;
  let started = false;
  let restarts = 0;
  let liveBusy = false;
  let closed = false;
  let canvas: HTMLCanvasElement | null = null;
  let nextId = 1;
  /** The model as the worker last reported it; "failed" too once no worker is left. */
  let modelState: WorkerModelState = "off";
  /** Why the model is off here: set from the start, or once `beginLoad` refuses. */
  let off = modelOff;
  /** The current worker's leave to load the model, and whether it was given. */
  let load: ModelLoad | null = null;
  let mayLoad = false;
  const waiting = new Map<number, (reply: OutlineReply | null) => void>();

  const dropWorker = () => {
    worker?.terminate();
    worker = null;
    modelState = "off";
    load?.end();
    load = null;
    mayLoad = false;
    for (const answer of [...waiting.values()]) answer(null);
  };

  const attach = (w: WorkerLike) => {
    w.addEventListener("message", (event) => {
      const message = (event as MessageEvent<WorkerMessage>).data;
      if ("settled" in message) {
        if (worker === w) load?.end();
        return;
      }
      waiting.get(message.id)?.(message);
    });
    w.addEventListener("error", () => {
      if (worker === w) dropWorker();
    });
  };

  /** The worker, started on first use and again after a drop while restarts are left. */
  const ensureWorker = () => {
    if (worker || closed) return worker;
    if (started && restarts >= WORKER_RESTARTS) return null;
    if (started) restarts++;
    started = true;
    worker = createWorker();
    if (worker) attach(worker);
    return worker;
  };
  ensureWorker();

  /** No worker can be had any more: its model is as good as failed. */
  const workerGone = () => started && !worker && restarts >= WORKER_RESTARTS;

  async function leaveToLoad(w: WorkerLike, waitMs: number): Promise<boolean> {
    // Asked for a worker that is gone, nothing would ever end the load, and its marker would stay.
    if (worker !== w) return false;
    if (mayLoad || off) return mayLoad;
    const asked = (load ??= beginLoad());
    const answer = await Promise.race([
      asked.granted,
      new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), waitMs)),
    ]);
    // Dropped or closed meanwhile: this leave was the old worker's.
    if (load !== asked || answer === "waiting") return false;
    if (answer === null) mayLoad = true;
    else off = answer;
    return mayLoad;
  }

  const ask = (request: Omit<OutlineRequest, "id">, timeoutMs: number) =>
    new Promise<OutlineReply | null>((resolve) => {
      const id = nextId++;
      const finish = (reply: OutlineReply | null) => {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(reply);
      };
      const timer = setTimeout(dropWorker, timeoutMs);
      waiting.set(id, (reply) => {
        if (reply) modelState = reply.modelState;
        finish(reply);
      });
      const transfer = [request.frame, request.square].filter((b): b is ImageBitmap => !!b);
      try {
        worker!.postMessage({ ...request, id } satisfies OutlineRequest, transfer);
      } catch {
        for (const b of transfer) b.close();
        finish(null);
      }
    });

  /**
   * The gate over a classical detection and whatever the model said (or why it said nothing).
   * Only an answer from a ready model can rule an outline out; no reply at all cannot.
   */
  const gated = (classical: Detection | null, reply: OutlineReply | null): OutlineDetection => {
    if (reply?.model) return gateDetections(classical, reply.model);
    if (off) return { ...gateDetections(classical, null), fallback: off };
    if (reply?.modelState === "ready") return gateDetections(classical, null, { loaded: true });
    const fallback = modelState === "failed" || workerGone() ? "failed" : "not_loaded";
    return { ...gateDetections(classical, null), fallback };
  };

  async function viaWorker(video: HTMLVideoElement, w: WorkerLike) {
    const size = detectSize(video);
    const [frame, square224] = await Promise.all([
      createImageBitmap(video, {
        resizeWidth: size.width,
        resizeHeight: size.height,
        resizeQuality: "low",
      }),
      off ? null : square(video).catch(() => null),
    ]);
    const small = square224 && (await leaveToLoad(w, LIVE_LEAVE_MS)) ? square224 : null;
    if (!small) square224?.close();
    // Closed while the frame was being made, or an engine that ignores the resize options.
    if (closed || worker !== w || Math.max(frame.width, frame.height) > DETECT_EDGE * 1.5) {
      frame.close();
      small?.close();
      throw new Error("frame not usable");
    }
    return ask({ frame, square: small, wait: false }, WORKER_TIMEOUT_MS);
  }

  return {
    async detect(video) {
      if (liveBusy || closed || !video.videoWidth) return undefined;
      liveBusy = true;
      try {
        const w = ensureWorker();
        if (w) {
          try {
            const reply = await viaWorker(video, w);
            // Null: the worker was dropped during this check; the next one starts another.
            return reply ? gated(reply.classical, reply) : null;
          } catch {
            if (worker === w) dropWorker();
            return null;
          }
        }
        if (closed) return undefined;
        canvas ??= document.createElement("canvas");
        return gated(mainThreadDetect(video, canvas), null);
      } finally {
        liveBusy = false;
      }
    },
    async detectStill(bitmap) {
      const classical = classicalStill(bitmap);
      const w = off || closed ? null : ensureWorker();
      if (!w) return gated(classical, null);
      const small = await square(bitmap).catch(() => null);
      if (!small) return gated(classical, null);
      if (!(await leaveToLoad(w, STILL_LEAVE_MS)) || worker !== w) {
        small.close();
        return gated(classical, null);
      }
      const reply = await ask(
        { frame: null, square: small, wait: true },
        WORKER_TIMEOUT_MS + MODEL_WAIT_MS,
      );
      return gated(classical, reply);
    },
    close() {
      closed = true;
      dropWorker();
      if (canvas) canvas.width = canvas.height = 0;
    },
  };
}

type Shared = { detector: OutlineDetector; users: number; idle?: ReturnType<typeof setTimeout> };
let shared: Shared | null = null;

/**
 * One detector, and so one worker and one loaded model, for the camera and the review sheet.
 * It is closed (the worker ends and the model's memory is freed) once nobody has held it for
 * SHARED_IDLE_MS, which covers the step from the camera to the review sheet.
 */
export function acquireOutlineDetector(
  create: () => OutlineDetector = () => createOutlineDetector({ modelOff: modelOffReason() }),
): { detector: OutlineDetector; release: () => void } {
  if (!shared) {
    cornerModelRequested();
    shared = { detector: create(), users: 0 };
  }
  const held = shared;
  clearTimeout(held.idle);
  held.users++;
  let released = false;
  return {
    detector: held.detector,
    release() {
      if (released) return;
      released = true;
      held.users--;
      if (held.users > 0) return;
      held.idle = setTimeout(() => {
        held.detector.close();
        if (shared === held) shared = null;
      }, SHARED_IDLE_MS);
    },
  };
}

/** A device with a touch screen, where the camera and its model are offered. */
const touchCapable = () => window.matchMedia?.("(any-pointer: coarse)").matches === true;

/** The service worker already holds the model, so using it costs no download. */
async function modelCached(): Promise<boolean> {
  try {
    if (typeof caches === "undefined" || !(await caches.has(MODEL_CACHE))) return false;
    const url = new URL(DOC_CORNER_LEAN.file.name, new URL(DOC_CORNER_LEAN.baseUrl, location.href));
    return (await (await caches.open(MODEL_CACHE)).match(url.href)) !== undefined;
  } catch {
    return false;
  }
}

/**
 * The gated detection of one still photo through the shared detector. On a device without touch,
 * where the camera is never offered, a library photo uses the classical detector alone unless
 * the model is already cached, so a desktop upload downloads nothing extra.
 */
export async function detectStillPhoto(bitmap: ImageBitmap): Promise<OutlineDetection> {
  if (!touchCapable() && !(await modelCached())) {
    return { ...gateDetections(detectOnBitmap(bitmap), null), fallback: "desktop" };
  }
  const { detector, release } = acquireOutlineDetector();
  try {
    return await detector.detectStill(bitmap);
  } finally {
    release();
  }
}
