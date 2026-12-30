/**
 * The corner model's only ONNX Runtime import. Same pinned runtime and setup as the OCR worker
 * (`../runtime.ts`): one thread, no proxy worker. ONNX Runtime fetches its WASM itself and
 * compiles it while streaming, so the worker keeps no copy of the 14.8 MB binary.
 */
import type { ModelCorners } from "@receipt-ocr/vision";
import * as ort from "onnxruntime-web/wasm";
import { fetchVerified } from "../load";
import { ortWasmUrl } from "../wasm-url";
import { cornerInput, CornerShapeError, DOC_CORNER_LEAN, readCorners } from "./model";

/** The model is a background download: the camera runs without it until it arrives. */
const lowPriority: typeof fetch = (input, init) => fetch(input, { ...init, priority: "low" });

export type CornerModel = {
  /** Corners for one frame drawn at 224 x 224 RGBA. */
  run(rgba: Uint8ClampedArray, width: number, height: number): Promise<ModelCorners>;
};

/**
 * Resolves once the model has run on a blank frame. A first run can fail, or end the page, where
 * creating the session did not; inside the load, the page's crash guard covers it too.
 */
export async function loadCornerModel(
  model = DOC_CORNER_LEAN,
  fetchFn: typeof fetch = lowPriority,
): Promise<CornerModel> {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  // Only the SIMD binary the OCR worker also uses; the embedded glue means no `.mjs` is fetched.
  ort.env.wasm.wasmPaths = { wasm: ortWasmUrl().href };
  const bytes = await fetchVerified(model.baseUrl, model.file, fetchFn);
  const session = await ort.InferenceSession.create(new Uint8Array(bytes), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  const corners: CornerModel = {
    async run(rgba, width, height) {
      const input = new ort.Tensor("float32", cornerInput(rgba, width, height, model), [
        1,
        model.size,
        model.size,
        3,
      ]);
      const out = await session.run({ [session.inputNames[0]!]: input });
      input.dispose();
      const coords = out.coords;
      const score = out.score_logit;
      try {
        if (!coords || !score) throw new CornerShapeError();
        const xy = (await coords.getData()) as Float32Array;
        const logit = ((await score.getData()) as Float32Array)[0];
        return readCorners(xy, logit ?? Number.NaN);
      } finally {
        coords?.dispose();
        score?.dispose();
      }
    },
  };
  await corners.run(new Uint8ClampedArray(model.size * model.size * 4), model.size, model.size);
  return corners;
}
