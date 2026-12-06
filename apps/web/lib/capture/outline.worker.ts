import type { CornerModel } from "@receipt-ocr/ocr-local/corners-runtime";
import { detectQuad, type Detection, type ModelCorners } from "@receipt-ocr/vision";
import {
  MODEL_SIZE,
  MODEL_WAIT_MS,
  type OutlineReply,
  type OutlineRequest,
} from "./outline-protocol";

// The app's tsconfig has the DOM lib, not the worker one; this is the part of the worker scope used.
const scope = self as unknown as {
  postMessage(message: OutlineReply): void;
  onmessage: ((event: MessageEvent<OutlineRequest>) => void) | null;
};

let loading: Promise<CornerModel | null> | null = null;
let loadStarted = 0;
let model: CornerModel | null = null;
let failed = false;

/** Starts the model on first use; the runtime is a separate chunk, so classical checks never wait for it. */
function loadModel() {
  loadStarted = performance.now();
  loading = import("@receipt-ocr/ocr-local/corners-runtime")
    .then(({ loadCornerModel }) => loadCornerModel())
    .then((loaded) => (model = loaded))
    .catch(() => {
      failed = true;
      return null;
    });
  return loading;
}

async function readyModel(wait: boolean) {
  if (failed) return null;
  const pending = loading ?? loadModel();
  if (model || !wait) return model;
  const left = loadStarted + MODEL_WAIT_MS - performance.now();
  if (left <= 0) return null;
  return Promise.race([
    pending,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), left)),
  ]);
}

let queue: Promise<unknown> = Promise.resolve();
let frameCanvas: OffscreenCanvas | null = null;
let squareCanvas: OffscreenCanvas | null = null;

function pixels(bitmap: ImageBitmap, width: number, height: number, reuse: OffscreenCanvas | null) {
  const canvas =
    reuse && reuse.width === width && reuse.height === height
      ? reuse
      : new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { canvas, data: null };
  ctx.drawImage(bitmap, 0, 0, width, height);
  return { canvas, data: ctx.getImageData(0, 0, width, height) };
}

function classical(frame: ImageBitmap): Detection | null {
  const { canvas, data } = pixels(frame, frame.width, frame.height, frameCanvas);
  frameCanvas = canvas;
  return data ? detectQuad(data) : null;
}

async function corners(square: ImageBitmap, wait: boolean): Promise<ModelCorners | null> {
  const ready = await readyModel(wait);
  if (!ready) return null;
  const { canvas, data } = pixels(square, MODEL_SIZE, MODEL_SIZE, squareCanvas);
  squareCanvas = canvas;
  if (!data) return null;
  // A camera check and a still photo can arrive together; the session runs one call at a time.
  const run = queue.then(() => ready.run(data.data, MODEL_SIZE, MODEL_SIZE));
  queue = run.catch(() => undefined);
  try {
    return await run;
  } catch {
    // A model that fails once is not trusted again in this worker: checks go on with v2 alone.
    failed = true;
    model = null;
    return null;
  }
}

scope.onmessage = async (event) => {
  const { id, frame, square, wait } = event.data;
  const reply: OutlineReply = { id, classical: null, model: null };
  try {
    if (frame) reply.classical = classical(frame);
    if (square) reply.model = await corners(square, wait);
  } catch {
    // Nothing from this check; the page asks again on the next tick.
  } finally {
    frame?.close();
    square?.close();
  }
  scope.postMessage(reply);
};
