/**
 * The pipeline in Bun or Node, for benchmarks: ONNX Runtime Web's own WASM build on one thread,
 * with the model files read from disk and checked against the descriptor. Never bundled into the app.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as ort from "onnxruntime-web";
import { ModelIntegrityError } from "../src/load";
import type { ModelDescriptor, ModelFile } from "../src/models";
import type { Engine } from "../src/pipeline";
import { CtcDecoder } from "../src/post/ctc";

/** `dir` holds the descriptor's files, e.g. `apps/web/public` + `model.baseUrl`. */
export async function loadModelFromDisk(model: ModelDescriptor, dir: string) {
  const read = (file: ModelFile) => {
    const bytes = readFileSync(path.join(dir, file.name));
    if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) {
      throw new ModelIntegrityError(file.name);
    }
    return bytes;
  };
  ort.env.wasm.numThreads = 1;
  const options = { executionProviders: ["wasm"], graphOptimizationLevel: "all" } as const;
  const det = await ort.InferenceSession.create(read(model.files.det), options);
  const rec = await ort.InferenceSession.create(read(model.files.rec), options);
  const classes = JSON.parse(read(model.files.classes).toString()) as string[];

  const run = async (session: ort.InferenceSession, input: Float32Array, w: number, h: number) => {
    const out = await session.run({
      [session.inputNames[0]!]: new ort.Tensor("float32", input, [1, 3, h, w]),
    });
    return out[session.outputNames[0]!]!;
  };
  const engine: Engine = {
    async detect(input, w, h) {
      return (await run(det, input, w, h)).data as Float32Array;
    },
    async recognise(input, w, h) {
      const y = await run(rec, input, w, h);
      return { probs: y.data as Float32Array, steps: y.dims[1]! };
    },
  };
  return { engine, decoder: new CtcDecoder(classes, model.rec) };
}
