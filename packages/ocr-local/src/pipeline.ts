import type { Pixels, Quad } from "@receipt-ocr/vision";
import type { ModelDescriptor } from "./models";
import { CtcDecoder } from "./post/ctc";
import { cropLine } from "./post/crop";
import { detectBoxes } from "./post/db";
import { readingOrder } from "./post/order";
import { resizeBilinear } from "./post/resize";
import { detectorSize, toPlanar } from "./post/tensor";

/** The two model calls, so the pipeline runs against ONNX Runtime in a browser or a stub in tests. */
export type Engine = {
  /** `3 x height x width` input to a `height x width` text probability map. */
  detect(input: Float32Array, width: number, height: number): Promise<Float32Array>;
  /** `3 x height x width` line to `steps x classes` softmax. */
  recognise(
    input: Float32Array,
    width: number,
    height: number,
  ): Promise<{ probs: Float32Array; steps: number }>;
};

export type OcrLine = {
  text: string;
  /** Mean and lowest character confidence, 0 to 1. */
  conf: number;
  minConf: number;
  /** Top-left first, in page pixels. */
  box: Quad;
};

export type Timings = {
  prepMs: number;
  detectMs: number;
  boxesMs: number;
  cropMs: number;
  recogniseMs: number;
  totalMs: number;
};

export type PageResult = {
  lines: OcrLine[];
  /** Boxes the detector found, before lines below the confidence floor were dropped. */
  boxes: number;
  detector: { width: number; height: number };
  timings: Timings;
};

/** Recogniser inputs are padded to a multiple of this many columns, as the reference does. */
const REC_PAD = 8;

export async function readPage(
  page: Pixels,
  model: ModelDescriptor,
  decoder: CtcDecoder,
  engine: Engine,
  now: () => number = () => performance.now(),
): Promise<PageResult> {
  const t0 = now();
  const size = detectorSize(page.width, page.height, model.det);
  const input = toPlanar(resizeBilinear(page, size.width, size.height), model.input);
  const t1 = now();
  const prob = await engine.detect(input, size.width, size.height);
  const t2 = now();
  const sx = page.width / size.width;
  const sy = page.height / size.height;
  const quads: Quad[] = [];
  for (const { quad } of detectBoxes({ data: prob, ...size }, model.det)) {
    const q = quad.map((p) => ({
      x: Math.min(page.width - 1, Math.max(0, p.x * sx)),
      y: Math.min(page.height - 1, Math.max(0, p.y * sy)),
    })) as Quad;
    const w = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
    const h = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y);
    if (w > 3 && h > 3) quads.push(q);
  }
  const t3 = now();
  const crops = quads.map((q) => cropLine(page, q, model.rec.height));
  const t4 = now();
  const lines: OcrLine[] = [];
  for (let i = 0; i < quads.length; i++) {
    const crop = crops[i];
    if (!crop || crop.width < 2) continue;
    const padded = Math.ceil(crop.width / REC_PAD) * REC_PAD;
    const { probs, steps } = await engine.recognise(
      toPlanar(crop, model.input, padded),
      padded,
      crop.height,
    );
    const read = decoder.decode(probs, steps);
    const text = read.text.trim();
    if (!text || read.conf < model.rec.textScore) continue;
    lines.push({ text, conf: read.conf, minConf: read.minConf, box: quads[i]! });
  }
  const t5 = now();
  return {
    lines: readingOrder(lines.map((l) => l.box)).map((i) => lines[i]!),
    boxes: quads.length,
    detector: size,
    timings: {
      prepMs: t1 - t0,
      detectMs: t2 - t1,
      boxesMs: t3 - t2,
      cropMs: t4 - t3,
      recogniseMs: t5 - t4,
      totalMs: t5 - t0,
    },
  };
}
