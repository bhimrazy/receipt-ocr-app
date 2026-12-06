import { unsupportedReason } from "@receipt-ocr/ocr-local";
import {
  DETECT_EDGE,
  detectQuad,
  gateDetections,
  type Detection,
  type GatedDetection,
} from "@receipt-ocr/vision";
import {
  MODEL_SIZE,
  MODEL_WAIT_MS,
  type OutlineReply,
  type OutlineRequest,
} from "./outline-protocol";
import { cornerModelRequested } from "./corner-prefetch";
import { detectOnBitmap } from "./render";

/** Viewfinder outline checks a second; each runs off the main thread where the browser allows. */
export const OUTLINE_CHECKS_PER_SECOND = 6;
export const OUTLINE_INTERVAL_MS = 1000 / OUTLINE_CHECKS_PER_SECOND;
/** A worker that has not answered after this long is given up on and the checks move to the page. */
const WORKER_TIMEOUT_MS = 2000;
/** How long the shared detector outlives its last user, so the review sheet finds the model warm. */
const SHARED_IDLE_MS = 30_000;

export type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "addEventListener">;

export type OutlineDetector = {
  /**
   * Looks for the receipt in the current video frame. `undefined` means the check was skipped
   * because the previous one is still running; `null` means the check itself failed.
   */
  detect(video: HTMLVideoElement): Promise<GatedDetection | null | undefined>;
  /** The gated detection of a still photo; the classical one alone when the model can't answer. */
  detectStill(bitmap: ImageBitmap): Promise<GatedDetection>;
  close(): void;
};

type Options = {
  createWorker?: () => WorkerLike | null;
  /** Whether frames go to the corner model as well as the classical detector. */
  useModel?: boolean;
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

/** The model runs where its runtime can, unless the browser asks to save data. */
export function modelAllowed(
  env: { unsupported: string | null; connection?: Connection } = {
    unsupported: unsupportedReason(),
    connection: (navigator as Navigator & { connection?: Connection }).connection,
  },
): boolean {
  return env.unsupported === null && env.connection?.saveData !== true;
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
 * a 224 px square for it; the page then gates the two (`gateDetections`). If the browser cannot
 * do that, or the worker fails or stalls, every later check runs the classical detector on the
 * page, as before the model. The model is loaded by the worker on first use, in the background.
 */
export function createOutlineDetector({
  createWorker = defaultWorker,
  useModel = true,
  classicalStill,
}: Options = {}): OutlineDetector {
  let worker = createWorker();
  let liveBusy = false;
  let closed = false;
  let canvas: HTMLCanvasElement | null = null;
  let nextId = 1;
  const waiting = new Map<number, (reply: OutlineReply | null) => void>();

  const dropWorker = () => {
    worker?.terminate();
    worker = null;
    for (const answer of [...waiting.values()]) answer(null);
  };

  worker?.addEventListener("message", (event) => {
    const reply = (event as MessageEvent<OutlineReply>).data;
    waiting.get(reply.id)?.(reply);
  });
  worker?.addEventListener("error", dropWorker);

  const ask = (request: Omit<OutlineRequest, "id">, timeoutMs: number) =>
    new Promise<OutlineReply | null>((resolve) => {
      const id = nextId++;
      const timer = setTimeout(dropWorker, timeoutMs);
      waiting.set(id, (reply) => {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(reply);
      });
      const transfer = [request.frame, request.square].filter((b): b is ImageBitmap => !!b);
      worker!.postMessage({ ...request, id } satisfies OutlineRequest, transfer);
    });

  async function viaWorker(video: HTMLVideoElement) {
    const size = detectSize(video);
    const [frame, small] = await Promise.all([
      createImageBitmap(video, {
        resizeWidth: size.width,
        resizeHeight: size.height,
        resizeQuality: "low",
      }),
      useModel ? square(video).catch(() => null) : null,
    ]);
    // Closed while the frame was being made, or an engine that ignores the resize options.
    if (closed || !worker || Math.max(frame.width, frame.height) > DETECT_EDGE * 1.5) {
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
        if (worker) {
          try {
            const reply = await viaWorker(video);
            // Null: the worker was dropped during this check; the next one runs on the page.
            return reply ? gateDetections(reply.classical, reply.model) : null;
          } catch {
            dropWorker();
          }
        }
        if (closed) return undefined;
        canvas ??= document.createElement("canvas");
        return gateDetections(mainThreadDetect(video, canvas), null);
      } finally {
        liveBusy = false;
      }
    },
    async detectStill(bitmap) {
      const classical = (classicalStill ?? detectOnBitmap)(bitmap);
      if (!useModel || !worker || closed) return gateDetections(classical, null);
      const small = await square(bitmap).catch(() => null);
      if (!small || !worker) {
        small?.close();
        return gateDetections(classical, null);
      }
      const reply = await ask(
        { frame: null, square: small, wait: true },
        WORKER_TIMEOUT_MS + MODEL_WAIT_MS,
      );
      return gateDetections(classical, reply?.model ?? null);
    },
    close() {
      closed = true;
      dropWorker();
      if (canvas) canvas.width = canvas.height = 0;
    },
  };
}

let shared: {
  detector: OutlineDetector;
  users: number;
  idle?: ReturnType<typeof setTimeout>;
} | null = null;

/**
 * One detector, and so one worker and one loaded model, for the camera and the review sheet.
 * It is closed (the worker ends and the model's memory is freed) once nobody has held it for
 * SHARED_IDLE_MS, which covers the step from the camera to the review sheet.
 */
export function acquireOutlineDetector(): { detector: OutlineDetector; release: () => void } {
  if (!shared) {
    cornerModelRequested();
    shared = { detector: createOutlineDetector({ useModel: modelAllowed() }), users: 0 };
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

/** The gated detection of one still photo through the shared detector. */
export async function detectStillPhoto(bitmap: ImageBitmap): Promise<GatedDetection> {
  const { detector, release } = acquireOutlineDetector();
  try {
    return await detector.detectStill(bitmap);
  } finally {
    release();
  }
}
