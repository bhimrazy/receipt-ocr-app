/**
 * The only module that imports ONNX Runtime, so everything else in the package runs (and is
 * tested) without WebAssembly. Meant for a module worker: one thread, no proxy worker (its Blob
 * worker breaks under CSP), no cross-origin isolation.
 */
import * as ort from "onnxruntime-web/wasm";
import type { ModelDescriptor, ModelFile } from "./models";
import { CtcDecoder } from "./post/ctc";
import type { Engine } from "./pipeline";

export class ModelIntegrityError extends Error {
  constructor(readonly file: string) {
    super(`checksum mismatch for ${file}`);
    this.name = "ModelIntegrityError";
  }
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Fetches a model file and refuses it unless its SHA-256 matches the descriptor. */
export async function fetchVerified(baseUrl: string, file: ModelFile): Promise<ArrayBuffer> {
  const res = await fetch(new URL(file.name, new URL(baseUrl, self.location.href)));
  if (!res.ok) throw new Error(`fetching ${file.name} failed with ${res.status}`);
  const bytes = await res.arrayBuffer();
  if ((await sha256Hex(bytes)) !== file.sha256) throw new ModelIntegrityError(file.name);
  return bytes;
}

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
        return (await run(detSession, input, width, height)).data;
      },
      async recognise(input, width, height) {
        const { data, dims } = await run(recSession, input, width, height);
        return { probs: data, steps: dims[1]! };
      },
    },
  };
}
