import type { CornerModel } from "@receipt-ocr/ocr-local/corners-runtime";
import { detectQuad, type Detection, type ModelCorners, type Pixels } from "@receipt-ocr/vision";
import {
  MODEL_SIZE,
  MODEL_WAIT_MS,
  type OutlineReply,
  type OutlineRequest,
  type WorkerModelState,
} from "./outline-protocol";

type Closable = { width: number; height: number; close(): void };

export type OutlineWorkerDeps<B extends Closable> = {
  /** Loads the corner model; called once, on the first check that sends a square. */
  loadModel: () => Promise<CornerModel>;
  /** The bitmap drawn at `width` x `height` as RGBA, or null when no canvas is available. */
  readPixels: (bitmap: B, width: number, height: number) => Pixels | null;
  now?: () => number;
  detect?: (pixels: Pixels) => Detection;
};

/**
 * What the outline worker does with each check, apart from the worker plumbing, so it is tested
 * without a worker. The classical detector answers at once; the model loads in the background on
 * the first square and answers once ready. A still photo (`wait`) may wait for a loading model
 * until MODEL_WAIT_MS after the load began. Model calls run one at a time. A model that fails to
 * load or to run is not tried again for this worker's life.
 */
export function createOutlineWorker<B extends Closable>({
  loadModel,
  readPixels,
  now = () => performance.now(),
  detect = detectQuad,
}: OutlineWorkerDeps<B>) {
  let loading: Promise<CornerModel | null> | null = null;
  let loadStarted = 0;
  let model: CornerModel | null = null;
  let failed = false;
  let queue: Promise<unknown> = Promise.resolve();

  const startLoad = () => {
    loadStarted = now();
    loading = loadModel()
      .then((loaded) => (model = loaded))
      .catch(() => {
        failed = true;
        return null;
      });
    return loading;
  };

  async function readyModel(wait: boolean) {
    if (failed) return null;
    const pending = loading ?? startLoad();
    if (model || !wait) return model;
    const left = loadStarted + MODEL_WAIT_MS - now();
    if (left <= 0) return null;
    return Promise.race([
      pending,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), left)),
    ]);
  }

  async function corners(square: B, wait: boolean): Promise<ModelCorners | null> {
    const ready = await readyModel(wait);
    if (!ready) return null;
    const pixels = readPixels(square, MODEL_SIZE, MODEL_SIZE);
    if (!pixels) return null;
    // A camera check and a still photo can arrive together; the session runs one call at a time.
    const run = queue.then(() => ready.run(pixels.data, MODEL_SIZE, MODEL_SIZE));
    queue = run.catch(() => undefined);
    try {
      return await run;
    } catch {
      failed = true;
      model = null;
      return null;
    }
  }

  const state = (asked: boolean): WorkerModelState =>
    failed ? "failed" : model ? "ready" : asked ? "loading" : "off";

  return {
    async handle(
      request: Omit<OutlineRequest, "frame" | "square"> & {
        frame: B | null;
        square: B | null;
      },
    ): Promise<OutlineReply> {
      const { id, frame, square, wait } = request;
      const reply: OutlineReply = { id, classical: null, model: null, modelState: "off" };
      try {
        if (frame) {
          const pixels = readPixels(frame, frame.width, frame.height);
          reply.classical = pixels ? detect(pixels) : null;
        }
        if (square) reply.model = await corners(square, wait);
      } catch {
        // Nothing from this check; the page asks again on the next tick.
      } finally {
        frame?.close();
        square?.close();
      }
      reply.modelState = state(square !== null);
      return reply;
    },
  };
}
