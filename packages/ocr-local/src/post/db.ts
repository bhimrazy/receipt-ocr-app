import {
  convexHull,
  minAreaRect,
  rectCorners,
  type Point,
  type Quad,
  type RotatedRect,
} from "@receipt-ocr/vision";
import type { ModelDescriptor } from "../models";
import { orderQuad } from "./order";

export type ProbMap = { data: Float32Array; width: number; height: number };

/** Text pixels: `prob > thresh`, then a 2 x 2 dilation that grows right and down (OpenCV's anchor). */
export function binarise({ data, width, height }: ProbMap, thresh: number): Uint8Array {
  const raw = new Uint8Array(width * height);
  // Compared at float32, as NumPy does: a float32 0.3 is above the float64 0.3.
  const t = Math.fround(thresh);
  for (let i = 0; i < raw.length; i++) raw[i] = data[i]! > t ? 1 : 0;
  const out = new Uint8Array(raw.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      out[i] =
        raw[i]! |
        (x > 0 ? raw[i - 1]! : 0) |
        (y > 0 ? raw[i - width]! : 0) |
        (x > 0 && y > 0 ? raw[i - width - 1]! : 0);
    }
  }
  return out;
}

/**
 * The 8-connected components of `mask`, each as the ends of its horizontal runs: enough points
 * for the component's convex hull, which is all `minAreaRect` needs.
 */
export function componentOutlines(mask: Uint8Array, width: number, height: number): Point[][] {
  const labels = new Int32Array(mask.length);
  let count = 0;
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    labels[start] = ++count;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const j = ny * width + nx;
          if (mask[j] && !labels[j]) {
            labels[j] = count;
            stack.push(j);
          }
        }
      }
    }
  }
  const outlines: Point[][] = Array.from({ length: count }, () => []);
  for (let y = 0; y < height; y++) {
    let prev = 0;
    for (let x = 0; x <= width; x++) {
      const l = x < width ? labels[y * width + x]! : 0;
      if (l === prev) continue;
      if (prev) outlines[prev - 1]!.push({ x: x - 1, y });
      if (l) outlines[l - 1]!.push({ x, y });
      prev = l;
    }
  }
  return outlines;
}

/** Inclusive point-in-convex-polygon test, for the box-score mask. */
function inside(poly: Point[], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (c === 0) continue;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Mean probability over the map pixels inside `corners` (truncated to integers, like `fillPoly`). */
export function boxScore({ data, width, height }: ProbMap, corners: Point[]): number {
  const clamp = (v: number, hi: number) => Math.min(hi, Math.max(0, v));
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const xmin = clamp(Math.floor(Math.min(...xs)), width - 1);
  const xmax = clamp(Math.ceil(Math.max(...xs)), width - 1);
  const ymin = clamp(Math.floor(Math.min(...ys)), height - 1);
  const ymax = clamp(Math.ceil(Math.max(...ys)), height - 1);
  const poly = corners.map((p) => ({ x: Math.trunc(p.x - xmin), y: Math.trunc(p.y - ymin) }));
  let sum = 0;
  let n = 0;
  for (let y = ymin; y <= ymax; y++) {
    for (let x = xmin; x <= xmax; x++) {
      if (!inside(poly, x - xmin, y - ymin)) continue;
      sum += data[y * width + x]!;
      n++;
    }
  }
  return n ? sum / n : 0;
}

/**
 * Grows `rect` by `d = area * ratio / perimeter` on every side. For a rectangle this is the same
 * offset PP-OCR computes with a polygon clipper, so no clipper is needed.
 */
export function unclip(rect: RotatedRect, ratio: number): RotatedRect {
  const d = (rect.width * rect.height * ratio) / (2 * (rect.width + rect.height));
  return { ...rect, width: rect.width + 2 * d, height: rect.height + 2 * d };
}

export type DetectedBox = { quad: Quad; score: number };

/** DB post-processing: text boxes (in probability-map pixels) and their mean probability. */
export function detectBoxes(prob: ProbMap, det: ModelDescriptor["det"]): DetectedBox[] {
  const mask = binarise(prob, det.thresh);
  const boxes: DetectedBox[] = [];
  for (const outline of componentOutlines(mask, prob.width, prob.height).slice(0, 5000)) {
    const rect = minAreaRect(convexHull(outline));
    if (!rect || Math.min(rect.width, rect.height) < det.minSize) continue;
    const score = boxScore(prob, rectCorners(rect));
    if (score < det.boxThresh) continue;
    const grown = unclip(rect, det.unclipRatio);
    if (Math.min(grown.width, grown.height) < det.minSize + 2) continue;
    boxes.push({ quad: orderQuad(rectCorners(grown)), score });
  }
  return boxes;
}
