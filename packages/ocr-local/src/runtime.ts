/**
 * The only module that imports ONNX Runtime, so everything else in the package runs (and is
 * tested) without WebAssembly. Meant for a module worker: one thread, no proxy worker (its Blob
 * worker breaks under CSP), no cross-origin isolation.
 */
import * as ort from "onnxruntime-web/wasm";
import { checkDetectorOutput, checkRecogniserOutput, fetchBytes, fetchVerified } from "./load";
import type { ModelDescriptor } from "./models";
import { FIRST_VISIT_BYTES, ORT_WASM_BYTES } from "./payload";
import type { Engine } from "./pipeline";
import { CtcDecoder } from "./post/ctc";

export type LoadedModel = { engine: Engine; decoder: CtcDecoder };

/** Bytes downloaded so far of `total`: the runtime and the model files together. */
export type OnProgress = (loaded: number, total: number) => void;

/**
 * The runtime ONNX Runtime's bundle would fetch itself, at the URL the bundler emitted for the
 * pinned package (the same file, so one copy is emitted). Fetching it here gives download progress.
 */
const WASM_URL = new URL("onnxruntime-web/ort-wasm-simd-threaded.wasm", import.meta.url);

let runtimeReady = false;

export async function loadModel(
  model: ModelDescriptor,
  onProgress?: OnProgress,
): Promise<LoadedModel> {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const loaded = { wasm: runtimeReady ? ORT_WASM_BYTES : 0, det: 0, rec: 0, classes: 0 };
  const track = (part: keyof typeof loaded) => (bytes: number) => {
    loaded[part] = bytes;
    onProgress?.(loaded.wasm + loaded.det + loaded.rec + loaded.classes, FIRST_VISIT_BYTES);
  };
  const [wasm, det, rec, classes] = await Promise.all([
    runtimeReady ? null : fetchBytes(WASM_URL, track("wasm")),
    fetchVerified(model.baseUrl, model.files.det, fetch, track("det")),
    fetchVerified(model.baseUrl, model.files.rec, fetch, track("rec")),
    fetchVerified(model.baseUrl, model.files.classes, fetch, track("classes")),
  ]);
  // Compiled from a buffer, not streamed. Emscripten's glue keeps its own reference to it, so
  // clearing the env field below does not free the 14.8 MB.
  if (wasm) ort.env.wasm.wasmBinary = wasm;
  const options: ort.InferenceSession.SessionOptions = {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  };
  const detSession = await ort.InferenceSession.create(new Uint8Array(det), options);
  const recSession = await ort.InferenceSession.create(new Uint8Array(rec), options);
  runtimeReady = true;
  ort.env.wasm.wasmBinary = undefined;
  const labels = JSON.parse(new TextDecoder().decode(classes)) as string[];

  const run = async (
    session: ort.InferenceSession,
    input: Float32Array,
    width: number,
    height: number,
  ) => {
    const x = new ort.Tensor("float32", input, [1, 3, height, width]);
    const out = await session.run({ [session.inputNames[0]!]: x });
    const y = out[session.outputNames[0]!]!;
    const data = (await y.getData()) as Float32Array;
    x.dispose();
    y.dispose();
    return { data, dims: y.dims };
  };

  return {
    decoder: new CtcDecoder(labels, { blank: model.rec.blank, spaceBias: model.rec.spaceBias }),
    engine: {
      async detect(input, width, height) {
        const { data, dims } = await run(detSession, input, width, height);
        checkDetectorOutput(dims, data.length, width, height);
        return data;
      },
      async recognise(input, width, height) {
        const { data, dims } = await run(recSession, input, width, height);
        checkRecogniserOutput(dims, data.length, labels.length);
        return { probs: data, steps: dims[1]! };
      },
    },
  };
}
