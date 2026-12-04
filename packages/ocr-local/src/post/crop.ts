import { isConvex, warpQuad, type Pixels, type Quad } from "@receipt-ocr/vision";
import { resizeArea, resizeBilinear } from "./resize";
import { roundHalfEven } from "./tensor";

export function subImage(src: Pixels, x0: number, y0: number, x1: number, y1: number): Pixels {
  const width = x1 - x0;
  const height = y1 - y0;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y0 + y) * src.width + x0) * 4;
    data.set(src.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { data, width, height };
}

/** A quarter turn counter-clockwise (numpy's `rot90`). */
export function rotateCcw(src: Pixels): Pixels {
  const { data, width, height } = src;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < height; x++) {
      const from = (x * width + (width - 1 - y)) * 4;
      out.set(data.subarray(from, from + 4), (y * height + x) * 4);
    }
  }
  return { data: out, width: height, height: width };
}

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

/**
 * The line under `quad` (page pixels, top-left first), straightened to `height` px with its aspect
 * ratio kept. A big shrink averages the region first so thin strokes survive; tall crops
 * (height / width of 1.5 or more) turn a quarter counter-clockwise. Null for a degenerate quad.
 */
export function cropLine(page: Pixels, quad: Quad, height: number): Pixels | null {
  const wq = Math.max(dist(quad[0], quad[1]), dist(quad[2], quad[3]));
  const hq = Math.max(dist(quad[0], quad[3]), dist(quad[1], quad[2]));
  if (wq < 2 || hq < 2 || !isConvex(quad)) return null;
  const vertical = hq / wq >= 1.5;
  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 1);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 1);
  const x1 = Math.min(page.width, Math.ceil(Math.max(...xs)) + 2);
  const y1 = Math.min(page.height, Math.ceil(Math.max(...ys)) + 2);
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  let region = subImage(page, x0, y0, x1, y1);
  let local = quad.map((p) => ({ x: p.x - x0, y: p.y - y0 })) as Quad;
  const f = height / (vertical ? wq : hq);
  const outW = Math.max(1, roundHalfEven(wq * f));
  const outH = Math.max(1, roundHalfEven(hq * f));
  if (f < 0.75) {
    const rw = Math.max(1, roundHalfEven(region.width * f));
    const rh = Math.max(1, roundHalfEven(region.height * f));
    const sx = rw / region.width;
    const sy = rh / region.height;
    region = resizeArea(region, rw, rh);
    local = local.map((p) => ({ x: p.x * sx, y: p.y * sy })) as Quad;
  }
  let crop: Pixels;
  try {
    crop = warpQuad(region, local, outW, outH);
  } catch {
    return null;
  }
  if (vertical) crop = rotateCcw(crop);
  if (crop.height !== height) {
    crop = resizeBilinear(
      crop,
      Math.max(1, roundHalfEven((crop.width * height) / crop.height)),
      height,
    );
  }
  return crop;
}
