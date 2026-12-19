import {
  detectUpright,
  errorDetail,
  errorKind,
  readPage,
  SUMOOCR_TINY,
  type WorkerReply,
  type WorkerRequest,
} from "@receipt-ocr/ocr-local";
import { loadModel, type LoadedModel } from "@receipt-ocr/ocr-local/runtime";
import { pixels } from "./pixels";

// The app's tsconfig has the DOM lib, not the worker one; this is the part of the worker scope used.
const scope = self as unknown as {
  postMessage(message: WorkerReply): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};

let model: Promise<LoadedModel> | null = null;

/** Loads once; the request that starts the download gets its progress, in whole percents. */
function load(id: number): Promise<LoadedModel> {
  let percent = -1;
  model ??= loadModel(SUMOOCR_TINY, (loaded, total) => {
    const now = Math.floor((100 * loaded) / total);
    if (now === percent) return;
    percent = now;
    scope.postMessage({ type: "progress", id, loaded, total });
  }).catch((error: unknown) => {
    model = null;
    throw error;
  });
  return model;
}

async function handle(message: WorkerRequest): Promise<WorkerReply> {
  if (message.type === "init") {
    const t0 = performance.now();
    await load(message.id);
    return { type: "ready", id: message.id, initMs: performance.now() - t0 };
  }
  if (message.type === "upright") {
    try {
      const loaded = await load(message.id);
      const page = pixels(message.bitmap);
      const result = await detectUpright(page, SUMOOCR_TINY, loaded.decoder, loaded.engine);
      return { type: "upright", id: message.id, result };
    } finally {
      message.bitmap.close();
    }
  }
  try {
    const loaded = await load(message.id);
    const t0 = performance.now();
    const page = pixels(message.bitmap);
    const decodeMs = performance.now() - t0;
    const result = await readPage(page, SUMOOCR_TINY, loaded.decoder, loaded.engine);
    return { type: "result", id: message.id, result, decodeMs };
  } finally {
    message.bitmap.close();
  }
}

// One request at a time: reads share one WASM heap, and interleaved awaits would mix their timings.
let queue: Promise<void> = Promise.resolve();

scope.onmessage = ({ data: message }) => {
  queue = queue.then(async () => {
    try {
      scope.postMessage(await handle(message));
    } catch (error) {
      scope.postMessage({
        type: "error",
        id: message.id,
        kind: errorKind(error),
        detail: errorDetail(error),
      });
    }
  });
};
