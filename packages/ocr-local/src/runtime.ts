/**
 * The only module that imports ONNX Runtime, so everything else in the package runs (and is
 * tested) without WebAssembly. Meant for a module worker: one thread, no proxy worker (its Blob
 * worker breaks under CSP), no cross-origin isolation.
 */
import * as ort from "onnxruntime-web/wasm";
import { checkDetectorOutput, checkRecogniserOutput, fetchVerified } from "./load";
import type { ModelDescriptor } from "./models";
import type { Engine } from "./pipeline";
import { CtcDecoder } from "./post/ctc";

export type LoadedModel = { engine: Engine; decoder: CtcDecoder };

export async function loadModel(model: ModelDescriptor): Promise<LoadedModel> {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const [det, rec, classes] = await Promise.all([
    fetchVerified(model.baseUrl, model.files.det),
    fetchVerified(model.baseUrl, model.files.rec),
    fetchVerified(model.baseUrl, model.files.classes),
  ]);
  const options: ort.InferenceSession.SessionOptions = {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  };
  const detSession = await ort.InferenceSession.create(new Uint8Array(det), options);
  const recSession = await ort.InferenceSession.create(new Uint8Array(rec), options);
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
