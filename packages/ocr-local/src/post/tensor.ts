import type { Pixels } from "@receipt-ocr/vision";
import type { ModelDescriptor } from "../models";

/**
 * Detector input size for a `width` x `height` page: the long side scaled down (never up) to
 * `maxSide`, total pixels capped, each side rounded to a multiple (at least one multiple).
 */
export function detectorSize(width: number, height: number, det: ModelDescriptor["det"]) {
  let scale = Math.min(1, det.maxSide / Math.max(width, height));
  if (det.maxPixels && width * height * scale * scale > det.maxPixels) {
    scale = Math.sqrt(det.maxPixels / (width * height));
  }
  const snap = (side: number) =>
    Math.max(det.multiple, roundHalfEven((side * scale) / det.multiple) * det.multiple);
  return { width: snap(width), height: snap(height) };
}

/** Python's `round()`, so sizes match the reference pipeline on exact halves. */
export function roundHalfEven(v: number): number {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/**
 * RGBA pixels into a planar `3 x height x padWidth` float tensor in the model's channel order and
 * value range. Columns past the image (padding to `padWidth`) are 0, mid-grey after normalising.
 */
export function toPlanar(
  src: Pixels,
  input: ModelDescriptor["input"],
  padWidth = src.width,
): Float32Array {
  const { data, width, height } = src;
  const plane = height * padWidth;
  const out = new Float32Array(3 * plane);
  const order = input.order === "bgr" ? [2, 1, 0] : [0, 1, 2];
  for (let c = 0; c < 3; c++) {
    const from = order[c]!;
    const base = c * plane;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        out[base + y * padWidth + x] =
          data[(y * width + x) * 4 + from]! * input.scale + input.offset;
      }
    }
  }
  return out;
}
