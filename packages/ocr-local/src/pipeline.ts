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

/**
 * Pixels a page is reduced to before reading; callers downscale to this. A pixel budget rather
 * than a side limit, so a long receipt keeps its width and is tiled at full resolution.
 */
export const MAX_INPUT_PIXELS = 2560 * 2560;
/** Longest side a canvas is drawn at: browsers refuse canvases much longer than this. */
const MAX_CANVAS_SIDE = 16_384;

/** The size to draw a `width x height` image at so it fits `MAX_INPUT_PIXELS` and the canvas limit. */
export function inputSize(width: number, height: number) {
  const scale = Math.min(
    1,
    Math.sqrt(MAX_INPUT_PIXELS / (width * height)),
    MAX_CANVAS_SIDE / Math.max(width, height),
  );
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Recogniser inputs are padded to a multiple of this many columns, as the reference does. */
const REC_PAD = 8;
/**
 * Width / height above which a box is not read: it is a rule, a barcode or merged rows, and would
 * make a recogniser input thousands of columns wide. Such boxes are counted in `skipped`.
 */
export const MAX_LINE_ASPECT = 50;

/**
 * Pages longer than this many times their short side are detected in overlapping tiles: one pass
 * would shrink a long receipt's text below what the detector can see (1080 x 6000 would become
 * 224 x 1280). Either way round, so a long receipt shot sideways is tiled too.
 */
export const TILE_ASPECT = 2.5;

export type Tile = { x0: number; y0: number; x1: number; y1: number };

/** Starts of tiles `size` long spread evenly over `length`, each overlapping the next by `overlap` or more. */
function spans(length: number, size: number, overlap: number): number[] {
  const n = Math.ceil((length - overlap) / (size - overlap));
  return Array.from({ length: n }, (_, i) => Math.round((i * (length - size)) / (n - 1)));
}

/**
 * Tiles twice the short side long, overlapping by at least a quarter of it, along the long side.
 * A line no longer than the overlap across the cut is whole in at least one tile. A page whose
 * long side fits the detector's `maxSide` is read whole: one pass loses nothing.
 *
 * Tiling along the width assumes the text runs across the short side (a receipt shot sideways).
 * A wide page of lines running along it is read in pieces, one per tile.
 */
export function pageTiles(width: number, height: number, maxSide: number): Tile[] {
  if (Math.max(width, height) <= maxSide) return [{ x0: 0, y0: 0, x1: width, y1: height }];
  if (height > width * TILE_ASPECT) {
    const size = Math.round(width * 2);
    return spans(height, size, Math.round(width / 4)).map((y0) => ({
      x0: 0,
      y0,
      x1: width,
      y1: y0 + size,
    }));
  }
  if (width > height * TILE_ASPECT) {
    const size = Math.round(height * 2);
    return spans(width, size, Math.round(height / 4)).map((x0) => ({
      x0,
      y0: 0,
      x1: x0 + size,
      y1: height,
    }));
  }
  return [{ x0: 0, y0: 0, x1: width, y1: height }];
}

type Bounds = { x0: number; y0: number; x1: number; y1: number };
const bounds = (q: Quad): Bounds => ({
  x0: Math.min(q[0].x, q[1].x, q[2].x, q[3].x),
  y0: Math.min(q[0].y, q[1].y, q[2].y, q[3].y),
  x1: Math.max(q[0].x, q[1].x, q[2].x, q[3].x),
  y1: Math.max(q[0].y, q[1].y, q[2].y, q[3].y),
});

/** Intersection over the smaller box: near 1 when one box is the other, or a piece of it. */
function overlapOfSmaller(a: Bounds, b: Bounds): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return 0;
  const area = (r: Bounds) => Math.max(1e-6, (r.x1 - r.x0) * (r.y1 - r.y0));
  return (w * h) / Math.min(area(a), area(b));
}

/** Overlap of the smaller box above which boxes from two tiles are the same line. */
const SAME_LINE = 0.5;

type Found = { quad: Quad; box: Bounds; tile: number; cut: boolean };

/**
 * One box per line from all tiles' boxes. A box cut by a tile edge loses to a whole one, and a box
 * mostly covered by one from another tile is the same line. Each tile is resized on its own, so
 * the copies' positions differ slightly: matching is by overlap, not by where a centre falls.
 */
function mergeTiles(found: Found[]): Quad[] {
  const kept = new Set<Found>();
  const order = [...found].sort((a, b) => Number(a.cut) - Number(b.cut) || a.tile - b.tile);
  for (const f of order) {
    const same = [...kept].some(
      (k) => k.tile !== f.tile && overlapOfSmaller(k.box, f.box) >= SAME_LINE,
    );
    if (!same) kept.add(f);
  }
  return found.filter((f) => kept.has(f)).map((f) => f.quad);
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
  const found: Found[] = [];
  const tiles = tiled
    ? pageTiles(page.width, page.height, model.det.maxSide)
    : [{ x0: 0, y0: 0, x1: page.width, y1: page.height }];
  for (const [index, tile] of tiles.entries()) {
    const ta = now();
    const region = tiles.length === 1 ? page : subImage(page, tile.x0, tile.y0, tile.x1, tile.y1);
    const size = detectorSize(region.width, region.height, model.det);
    const input = toPlanar(resizeBilinear(region, size.width, size.height), model.input);
    const tb = now();
    const prob = await engine.detect(input, size.width, size.height);
    const tc = now();
    const sx = region.width / size.width;
    const sy = region.height / size.height;
    // A box within two detector pixels of an edge shared with another tile was cut by it.
    const near = { x: 2 * sx, y: 2 * sy };
    for (const { quad } of detectBoxes({ data: prob, ...size }, model.det)) {
      const q = quad.map((p) => ({
        x: Math.min(page.width - 1, Math.max(0, p.x * sx + tile.x0)),
        y: Math.min(page.height - 1, Math.max(0, p.y * sy + tile.y0)),
      })) as Quad;
      const w = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
      const h = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y);
      if (w <= 3 || h <= 3) continue;
      const box = bounds(q);
      const cut =
        (tile.x0 > 0 && box.x0 <= tile.x0 + near.x) ||
        (tile.x1 < page.width && box.x1 >= tile.x1 - near.x) ||
        (tile.y0 > 0 && box.y0 <= tile.y0 + near.y) ||
        (tile.y1 < page.height && box.y1 >= tile.y1 - near.y);
      found.push({ quad: q, box, tile: index, cut });
    }
    detector.push(size);
    prepMs += tb - ta;
    detectMs += tc - tb;
    boxesMs += now() - tc;
  }
  const quads = mergeTiles(found);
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
