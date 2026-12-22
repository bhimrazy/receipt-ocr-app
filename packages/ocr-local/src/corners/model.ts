import { quadFromCorners, type ModelCorners } from "@receipt-ocr/vision";
import type { ModelFile } from "../models";

/**
 * A document-corner model: one image in, four corners and a "document present" logit out. The
 * input is the whole frame stretched to `size` x `size` (no letterbox), RGB, `x / 255` then
 * per-channel `(x - mean) / std`, NHWC float32.
 */
export type CornerModelDescriptor = {
  id: string;
  version: string;
  source: { repo: string; revision: string };
  licence: string;
  /** Same-origin, versioned and immutable: a new model or release gets a new path. */
  baseUrl: string;
  file: ModelFile;
  size: number;
  mean: readonly [number, number, number];
  std: readonly [number, number, number];
};

/**
 * DocCornerNet LEAN from scanic-ml 0.2.0 (MIT): MobileNetV2 with a SimCC head, 456K parameters.
 * Outputs `coords` (x, y for top-left, top-right, bottom-right, bottom-left, normalised) and
 * `score_logit`.
 */
export const DOC_CORNER_LEAN: CornerModelDescriptor = {
  id: "doccornernet-lean",
  version: "0.2.0",
  source: {
    repo: "https://github.com/marquaye/scanic",
    revision: "1c936ca8a1081876b0d2626bb3305e38747608db",
  },
  licence: "MIT",
  baseUrl: "/ocr/doccornernet-lean-0.2.0-1c936ca/",
  file: {
    name: "model.onnx",
    bytes: 1_823_651,
    sha256: "4882f465e4fc57b6b1ade4d50efe0f245fd73e5bb294f74f2d97256ca4fcf48c",
  },
  size: 224,
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225],
};

/** The model returned tensors of another shape than the descriptor implies. */
export class CornerShapeError extends Error {
  constructor() {
    super("unexpected corner model output shape");
    this.name = "CornerShapeError";
  }
}

/** Per channel, byte value to normalised float, so a frame costs one lookup per value. */
function lookupTables({ mean, std }: CornerModelDescriptor) {
  return [0, 1, 2].map((c) => {
    const table = new Float32Array(256);
    for (let v = 0; v < 256; v++) table[v] = (v / 255 - mean[c]!) / std[c]!;
    return table;
  }) as [Float32Array, Float32Array, Float32Array];
}

const tables = new Map<string, ReturnType<typeof lookupTables>>();

/** RGBA pixels already stretched to the model's size, as its NHWC float32 input. */
export function cornerInput(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  model: CornerModelDescriptor = DOC_CORNER_LEAN,
): Float32Array {
  if (width !== model.size || height !== model.size || rgba.length !== width * height * 4) {
    throw new RangeError(`corner model input must be ${model.size} x ${model.size} RGBA`);
  }
  let lut = tables.get(model.id);
  if (!lut) tables.set(model.id, (lut = lookupTables(model)));
  const [r, g, b] = lut;
  const out = new Float32Array(width * height * 3);
  for (let i = 0, k = 0; i < rgba.length; i += 4, k += 3) {
    out[k] = r[rgba[i]!]!;
    out[k + 1] = g[rgba[i + 1]!]!;
    out[k + 2] = b[rgba[i + 2]!]!;
  }
  return out;
}

/** The model's two outputs as corners in this app's order and a 0..1 document score. */
export function readCorners(coords: ArrayLike<number>, scoreLogit: number): ModelCorners {
  if (coords.length !== 8 || !Number.isFinite(scoreLogit)) throw new CornerShapeError();
  for (let i = 0; i < 8; i++) if (!Number.isFinite(coords[i]!)) throw new CornerShapeError();
  return { quad: quadFromCorners(coords), score: 1 / (1 + Math.exp(-scoreLogit)) };
}
