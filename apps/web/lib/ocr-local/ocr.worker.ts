import {
  readPage,
  SUMOOCR_TINY,
  type ErrorKind,
  type WorkerReply,
  type WorkerRequest,
} from "@receipt-ocr/ocr-local";
import { loadModel, ModelIntegrityError, type LoadedModel } from "@receipt-ocr/ocr-local/runtime";

// The app's tsconfig has the DOM lib, not the worker one; this is the part of the worker scope used.
const scope = self as unknown as {
  postMessage(message: WorkerReply): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};

let model: Promise<LoadedModel> | null = null;

function load(): Promise<LoadedModel> {
  model ??= loadModel(SUMOOCR_TINY).catch((error: unknown) => {
    model = null;
    throw error;
  });
  return model;
}

function errorKind(error: unknown): ErrorKind {
  if (error instanceof ModelIntegrityError) return "model-integrity";
  // A WASM heap that can't grow surfaces as a RangeError (or ORT's "failed to allocate").
  if (error instanceof RangeError) return "oom";
  if (error instanceof Error && /alloc/i.test(error.message)) return "oom";
  return "runtime";
}

scope.onmessage = async ({ data: message }) => {
  try {
    if (message.type === "init") {
      const t0 = performance.now();
      await load();
      scope.postMessage({ type: "ready", initMs: performance.now() - t0 });
      return;
    }
    const loaded = await load();
    const t0 = performance.now();
    const { bitmap } = message;
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d context");
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const decodeMs = performance.now() - t0;
    const result = await readPage(
      { data: image.data, width: image.width, height: image.height },
      SUMOOCR_TINY,
      loaded.decoder,
      loaded.engine,
    );
    scope.postMessage({ type: "result", id: message.id, result, decodeMs });
  } catch (error) {
    scope.postMessage({
      type: "error",
      id: message.type === "read" ? message.id : undefined,
      kind: errorKind(error),
    });
  }
};
