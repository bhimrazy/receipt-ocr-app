import { detectQuad, DETECT_EDGE, type Detection } from "@receipt-ocr/vision";
import type { OutlineReply, OutlineRequest } from "./outline.worker";
import { frameBitmap, hasFrame } from "./video-frame";

/** Viewfinder outline checks a second; each runs off the main thread where the browser allows. */
export const OUTLINE_CHECKS_PER_SECOND = 6;
export const OUTLINE_INTERVAL_MS = 1000 / OUTLINE_CHECKS_PER_SECOND;
/** A worker that has not answered after this long is given up on and the checks move to the page. */
const WORKER_TIMEOUT_MS = 2000;

export type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "addEventListener">;

export type OutlineDetector = {
  /**
   * Looks for the receipt in the current video frame. `undefined` means the check was skipped
   * because the previous one is still running; `null` means nothing was found or the video had no
   * frame.
   */
  detect(video: HTMLVideoElement): Promise<Detection | null | undefined>;
  close(): void;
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

/**
 * One check at a time, never queued: while one runs, `detect` answers `undefined`. The frame
 * is shrunk by `createImageBitmap` and handed to a worker; if the browser ignores the resize, or
 * the worker fails or stalls, every later check runs on the page. A video with no frame to give
 * (the camera was interrupted) only misses that check: the worker is not at fault and stays.
 */
export function createOutlineDetector({
  createWorker = defaultWorker,
}: { createWorker?: () => WorkerLike | null } = {}): OutlineDetector {
  let worker = createWorker();
  let busy = false;
  let closed = false;
  let canvas: HTMLCanvasElement | null = null;
  let waiting: ((reply: OutlineReply) => void) | null = null;

  const dropWorker = () => {
    worker?.terminate();
    worker = null;
    waiting?.(null);
  };

  worker?.addEventListener("message", (event) => {
    waiting?.((event as MessageEvent<OutlineReply>).data);
  });
  worker?.addEventListener("error", dropWorker);

  const ask = (bitmap: ImageBitmap) =>
    new Promise<OutlineReply>((resolve) => {
      const timer = setTimeout(() => {
        dropWorker();
      }, WORKER_TIMEOUT_MS);
      waiting = (reply) => {
        clearTimeout(timer);
        waiting = null;
        resolve(reply);
      };
      worker!.postMessage({ bitmap } satisfies OutlineRequest, [bitmap]);
    });

  async function viaWorker(video: HTMLVideoElement) {
    const size = detectSize(video);
    const bitmap = await frameBitmap(video, {
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: "low",
    });
    if (!bitmap) return null;
    // Closed while the frame was being made, or an engine that ignores the resize options.
    if (closed || !worker || Math.max(bitmap.width, bitmap.height) > DETECT_EDGE * 1.5) {
      bitmap.close();
      throw new Error("frame not usable");
    }
    return ask(bitmap);
  }

  return {
    async detect(video) {
      if (busy || closed || !video.videoWidth) return undefined;
      if (!hasFrame(video)) return null;
      busy = true;
      try {
        if (worker) {
          try {
            return await viaWorker(video);
          } catch {
            dropWorker();
          }
        }
        if (closed) return undefined;
        canvas ??= document.createElement("canvas");
        return mainThreadDetect(video, canvas);
      } finally {
        busy = false;
      }
    },
    close() {
      closed = true;
      dropWorker();
      if (canvas) canvas.width = canvas.height = 0;
    },
  };
}
