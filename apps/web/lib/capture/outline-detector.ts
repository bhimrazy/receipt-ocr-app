import { DOC_CORNER_LEAN, unsupportedReason } from "@receipt-ocr/ocr-local";
import { DETECT_EDGE, detectQuad, gateDetections, type Detection } from "@receipt-ocr/vision";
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
import { frameBitmap, hasFrame } from "./video-frame";

/** Viewfinder outline checks a second; each runs off the main thread where the browser allows. */
export const OUTLINE_CHECKS_PER_SECOND = 6;
export const OUTLINE_INTERVAL_MS = 1000 / OUTLINE_CHECKS_PER_SECOND;
/** A worker that has not answered a camera check after this long is dropped. */
const WORKER_TIMEOUT_MS = 2000;
/** A still also waits for a model that is still loading. */
const STILL_TIMEOUT_MS = WORKER_TIMEOUT_MS + MODEL_WAIT_MS;
/**
 * Starting the model can keep the worker from answering for seconds on a slow phone; it gets this
 * long, added up from the waits of the checks it missed in a row. Not by the clock: a slow download
 * or a page the phone froze takes long too, and the worker is not at fault.
 */
const LOAD_TIMEOUT_MS = 15_000;
/** A dropped worker is started again this many times, so one stall does not end the model. */
const WORKER_RESTARTS = 1;
/** Answers in a row after which an earlier stall is forgiven, and WORKER_RESTARTS counts from zero. */
const FORGIVEN_AFTER = 20;
/** How long a still photo waits for leave to load the model (another tab may be loading it). */
const STILL_LEAVE_MS = 500;
/** How long the shared detector outlives its last user, so the review sheet finds the model warm. */
export const SHARED_IDLE_MS = 30_000;
/** Must match MODEL_CACHE in public/sw.js. */
export const MODEL_CACHE = "receiptocr-models-v1";

export type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "addEventListener">;

export type OutlineDetector = {
  /**
   * Looks for the receipt in the current video frame. `undefined` means the check was skipped
   * because the previous one is still running; `null` means the check itself failed, or the video
   * had no frame.
   */
  detect(video: HTMLVideoElement): Promise<OutlineDetection | null | undefined>;
  /** The gated detection of a still photo; the classical one alone when the model can't answer. */
  detectStill(bitmap: ImageBitmap): Promise<OutlineDetection>;
  /** When the last worker was lost (Date.now()), with no restart left; null while one can be had. */
  lostAt(): number | null;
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

/** The production off switch, inlined at build: `NEXT_PUBLIC_CORNER_MODEL=off` (docs/runbook.md). */
const cornerModelSwitchedOff = () =>
  process.env.NEXT_PUBLIC_CORNER_MODEL?.trim().toLowerCase() === "off";

/** A worker hung starting the model on this page; the next one would too, so it isn't tried again. */
let modelHung = false;

type Connection = { saveData?: boolean };

/** Why the model doesn't run here (switched off, hung, no runtime support, or Save-Data), or null. */
export function modelOffReason(
  env: { switchedOff?: boolean; unsupported: string | null; connection?: Connection } = {
    switchedOff: cornerModelSwitchedOff(),
    unsupported: unsupportedReason(),
    connection: (navigator as Navigator & { connection?: Connection }).connection,
  },
): ModelFallback | null {
  if (env.switchedOff) return "off";
  if (modelHung) return "failed";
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

/** One worker and everything known about it, so nothing carries over to the next one. */
type Session = {
  worker: WorkerLike;
  waiting: Map<number, (reply: OutlineReply | null) => void>;
  /** Leave to load the model: asked for once, and whether it was given. */
  load: ModelLoad | null;
  leave: Promise<void>;
  mayLoad: boolean;
  /** Since when the worker has been loading the model; null before the load and once it settled. */
  loadingSince: number | null;
  modelAsked: boolean;
  answers: number;
  /** How long the checks missed since the last answer waited, in all. */
  silentMs: number;
};

/**
 * Live checks run one at a time, never queued: while one runs, `detect` answers `undefined`.
 * Each check reads the video once, shrunk for the classical detector; the worker draws the corner
 * model's square from the same frame, and the page then gates the two (`gateDetections`). The
 * model loads in the worker on first use, in the background, and not before `beginLoad` gives
 * leave; a refusal keeps it off for this detector.
 *
 * Only a worker that is at fault is dropped: it errored, it answered nothing in time while not
 * loading the model, or it hung loading it. The next check starts another, up to WORKER_RESTARTS times in a row, and
 * after that the classical detector runs alone on the page. A still photo the worker never
 * answered uses the classical detection.
 */
export function createOutlineDetector({
  createWorker = defaultWorker,
  modelOff = null,
  beginLoad = beginModelLoad,
  classicalStill = detectOnBitmap,
}: Options = {}): OutlineDetector {
  let session: Session | null = null;
  let started = false;
  let restarts = 0;
  let lostAt: number | null = null;
  let liveBusy = false;
  let closed = false;
  let canvas: HTMLCanvasElement | null = null;
  let nextId = 1;
  /** The model as a worker last reported it; "failed" outlives that worker. */
  let modelState: WorkerModelState = "off";
  /** Why the model is off here: set from the start, or once `beginLoad` refuses. */
  let off = modelOff;

  const drop = (s: Session) => {
    if (session !== s) return;
    session = null;
    s.worker.terminate();
    s.load?.end();
    if (modelState !== "failed") modelState = "off";
    if (restarts >= WORKER_RESTARTS) lostAt = Date.now();
    for (const answer of [...s.waiting.values()]) answer(null);
  };

  const attach = (worker: WorkerLike): Session => {
    const s: Session = {
      worker,
      waiting: new Map(),
      load: null,
      leave: Promise.resolve(),
      mayLoad: false,
      loadingSince: null,
      modelAsked: false,
      answers: 0,
      silentMs: 0,
    };
    worker.addEventListener("message", (event) => {
      if (session !== s) return;
      const message = (event as MessageEvent<WorkerMessage>).data;
      if ("settled" in message) {
        s.loadingSince = null;
        s.load?.end();
        return;
      }
      s.silentMs = 0;
      modelState = message.modelState;
      if (++s.answers === FORGIVEN_AFTER) restarts = 0;
      s.waiting.get(message.id)?.(message);
    });
    worker.addEventListener("error", () => drop(s));
    return s;
  };

  /** This browser can't run the checks in a worker, so not the model either. */
  const unsupported = () => {
    off ??= "unsupported";
    lostAt = Date.now();
    if (session) drop(session);
  };

  /** The worker, started on first use and again after a drop while restarts are left. */
  const ensureSession = () => {
    if (session || closed || lostAt !== null) return session;
    if (started) restarts++;
    started = true;
    const worker = createWorker();
    if (worker) session = attach(worker);
    else unsupported();
    return session;
  };
  ensureSession();

  /** Asks for leave to load the model, once per worker; `mayLoad` or `off` is set when it comes. */
  const askLeave = (s: Session) => {
    if (s.load || off) return s.leave;
    const load = (s.load = beginLoad());
    s.leave = load.granted.then((refusal) => {
      // Dropped or closed meanwhile: the leave was that worker's.
      if (session !== s) return;
      if (refusal === null) s.mayLoad = true;
      else off = refusal;
    });
    return s.leave;
  };

  const ask = (s: Session, request: Omit<OutlineRequest, "id">, timeoutMs: number) =>
    new Promise<OutlineReply | null>((resolve) => {
      const id = nextId++;
      const timedOut = () => {
        if (!s.waiting.has(id)) return;
        s.silentMs += timeoutMs;
        if (s.loadingSince !== null) {
          // Busy starting the model, not stuck: this check is missed and the worker stays.
          if (s.silentMs < LOAD_TIMEOUT_MS) return finish(null);
          modelHung = true;
          off ??= "failed";
        }
        drop(s);
      };
      // One turn later, so an answer that arrived while the page itself was frozen still counts.
      const timer = setTimeout(() => setTimeout(timedOut, 0), timeoutMs);
      const finish = (reply: OutlineReply | null) => {
        clearTimeout(timer);
        s.waiting.delete(id);
        resolve(reply);
      };
      s.waiting.set(id, finish);
      try {
        s.worker.postMessage({ ...request, id } satisfies OutlineRequest, [request.image]);
        if (request.model && !s.modelAsked) {
          s.modelAsked = true;
          s.loadingSince = Date.now();
        }
      } catch {
        request.image.close();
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
    const fallback =
      modelState === "failed" ? "failed" : lostAt !== null ? "worker_lost" : "not_loaded";
    return { ...gateDetections(classical, null), fallback };
  };

  async function viaWorker(video: HTMLVideoElement, s: Session) {
    const size = detectSize(video);
    const frame = await frameBitmap(video, {
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: "low",
    });
    if (!frame) return null;
    if (session !== s) {
      frame.close();
      return null;
    }
    // An engine that ignores the resize options: the page draws the frame itself from now on.
    if (Math.max(frame.width, frame.height) > DETECT_EDGE * 1.5) {
      frame.close();
      unsupported();
      return null;
    }
    void askLeave(s);
    const reply = await ask(
      s,
      { image: frame, classical: true, model: s.mayLoad, wait: false },
      WORKER_TIMEOUT_MS,
    );
    return reply && gated(reply.classical, reply);
  }

  return {
    async detect(video) {
      if (liveBusy || closed || !video.videoWidth) return undefined;
      if (!hasFrame(video)) return null;
      liveBusy = true;
      try {
        const s = ensureSession();
        if (s) return await viaWorker(video, s);
        canvas ??= document.createElement("canvas");
        return gated(mainThreadDetect(video, canvas), null);
      } finally {
        liveBusy = false;
      }
    },
    async detectStill(bitmap) {
      const classical = classicalStill(bitmap);
      const s = off ? null : ensureSession();
      const small = s && (await square(bitmap).catch(() => null));
      if (!s || !small) return gated(classical, null);
      if (session === s) {
        await Promise.race([
          askLeave(s),
          new Promise((resolve) => setTimeout(resolve, STILL_LEAVE_MS)),
        ]);
      }
      // A load that already outlasted one photo's wait: don't make the next ones wait as well.
      const stillLoading =
        s.loadingSince !== null && Date.now() - s.loadingSince >= STILL_TIMEOUT_MS;
      if (session !== s || !s.mayLoad || stillLoading) {
        small.close();
        return gated(classical, null);
      }
      const reply = await ask(
        s,
        { image: small, classical: false, model: true, wait: true },
        STILL_TIMEOUT_MS,
      );
      return gated(classical, reply);
    },
    lostAt: () => lostAt,
    close() {
      closed = true;
      if (session) drop(session);
      if (canvas) canvas.width = canvas.height = 0;
    },
  };
}

type Shared = { detector: OutlineDetector; users: number; idle?: ReturnType<typeof setTimeout> };
let shared: Shared | null = null;

/**
 * One detector, and so one worker and one loaded model, for the camera and the review sheet.
 * It is closed (the worker ends and the model's memory is freed) once nobody has held it for
 * SHARED_IDLE_MS, which covers the step from the camera to the review sheet. One that lost its
 * worker is replaced after as long, so a long review gets the model back, and a phone where every
 * worker stalls waits for a new one at most that often.
 */
export function acquireOutlineDetector(
  create: () => OutlineDetector = () => createOutlineDetector({ modelOff: modelOffReason() }),
): { detector: OutlineDetector; release: () => void } {
  const lostAt = shared?.detector.lostAt() ?? null;
  if (shared?.users === 0 && lostAt !== null && Date.now() - lostAt >= SHARED_IDLE_MS) {
    clearTimeout(shared.idle);
    shared.detector.close();
    shared = null;
  }
  shared ??= { detector: create(), users: 0 };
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
