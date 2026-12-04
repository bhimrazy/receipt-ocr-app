import type { Pixels, Quad } from "@receipt-ocr/vision";
import type { ModelDescriptor } from "./models";
import { CtcDecoder } from "./post/ctc";
import { cropLine, subImage } from "./post/crop";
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
  /** Boxes too long and thin to be one text line, not read. */
  skipped: number;
  /** The pixels the boxes refer to. */
  page: { width: number; height: number };
  /** Detector input size of each tile (one tile unless the page is long). */
  detector: { width: number; height: number }[];
  timings: Timings;
};

/** Longest side, in pixels, a page is reduced to before reading; callers downscale to this. */
export const MAX_INPUT_SIDE = 2560;

/** The size to draw a `width x height` image at so neither side exceeds `MAX_INPUT_SIDE`. */
export function inputSize(width: number, height: number) {
  const scale = Math.min(1, MAX_INPUT_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Recogniser inputs are padded to a multiple of this many columns, as the reference does. */
const REC_PAD = 8;
/** Width / height above which a box is not one line of text (rules, barcodes, merged rows). */
export const MAX_LINE_ASPECT = 50;

/**
 * Pages taller than this many widths are detected in overlapping tiles: one pass would shrink a
 * long receipt's text below what the detector can see (1080 x 6000 would become 224 x 1280).
 */
export const TILE_ASPECT = 2.5;

export type Tile = {
  y0: number;
  y1: number;
  /** Boxes whose centre falls in [keepFrom, keepTo) belong to this tile. */
  keepFrom: number;
  keepTo: number;
};

/**
 * Tiles two widths tall overlapping by a quarter width. A line no taller than the overlap is
 * whole in at least one tile, and the tile it belongs to is the one where its centre lies on
 * this side of the overlap's midline, so it is kept exactly once and cut copies are dropped.
 */
export function pageTiles(width: number, height: number): Tile[] {
  if (height <= width * TILE_ASPECT) {
    return [{ y0: 0, y1: height, keepFrom: -Infinity, keepTo: Infinity }];
  }
  const tile = Math.round(width * 2);
  const overlap = Math.round(width / 4);
  const starts: number[] = [];
  for (let y = 0; y + tile < height; y += tile - overlap) starts.push(y);
  starts.push(height - tile);
  return starts.map((y0, i) => {
    const y1 = y0 + tile;
    const prevEnd = i > 0 ? starts[i - 1]! + tile : 0;
    const nextStart = starts[i + 1];
    return {
      y0,
      y1,
      keepFrom: i === 0 ? -Infinity : (y0 + prevEnd) / 2,
      keepTo: nextStart === undefined ? Infinity : (nextStart + y1) / 2,
    };
  });
}

export type ReadOptions = {
  /** Detect a long page in tiles (the default); off only to measure what tiling buys. */
  tile?: boolean;
};

export async function readPage(
  page: Pixels,
  model: ModelDescriptor,
  decoder: CtcDecoder,
  engine: Engine,
  { tile: tiled = true }: ReadOptions = {},
): Promise<PageResult> {
  const now = () => performance.now();
  const t0 = now();
  let prepMs = 0;
  let detectMs = 0;
  let boxesMs = 0;
  const detector: PageResult["detector"] = [];
  const quads: Quad[] = [];
  const tiles = tiled
    ? pageTiles(page.width, page.height)
    : [{ y0: 0, y1: page.height, keepFrom: -Infinity, keepTo: Infinity }];
  for (const tile of tiles) {
    const ta = now();
    const region =
      tile.y0 === 0 && tile.y1 === page.height
        ? page
        : subImage(page, 0, tile.y0, page.width, tile.y1);
    const size = detectorSize(region.width, region.height, model.det);
    const input = toPlanar(resizeBilinear(region, size.width, size.height), model.input);
    const tb = now();
    const prob = await engine.detect(input, size.width, size.height);
    const tc = now();
    const sx = region.width / size.width;
    const sy = region.height / size.height;
    for (const { quad } of detectBoxes({ data: prob, ...size }, model.det)) {
      const q = quad.map((p) => ({
        x: Math.min(page.width - 1, Math.max(0, p.x * sx)),
        y: Math.min(page.height - 1, Math.max(0, p.y * sy + tile.y0)),
      })) as Quad;
      const w = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
      const h = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y);
      const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
      if (w > 3 && h > 3 && cy >= tile.keepFrom && cy < tile.keepTo) quads.push(q);
    }
    detector.push(size);
    prepMs += tb - ta;
    detectMs += tc - tb;
    boxesMs += now() - tc;
  }
  const t3 = now();
  const crops = quads.map((q) => cropLine(page, q, model.rec.height));
  const t4 = now();
  const lines: OcrLine[] = [];
  let skipped = 0;
  for (let i = 0; i < quads.length; i++) {
    const crop = crops[i];
    if (!crop || crop.width < 2) continue;
    if (crop.width > crop.height * MAX_LINE_ASPECT) {
      skipped++;
      continue;
    }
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
    skipped,
    page: { width: page.width, height: page.height },
    detector,
    timings: {
      prepMs,
      detectMs,
      boxesMs,
      cropMs: t4 - t3,
      recogniseMs: t5 - t4,
      totalMs: t5 - t0,
    },
  };
}
