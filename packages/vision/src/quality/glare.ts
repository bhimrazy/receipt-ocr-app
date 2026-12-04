import type { Pixels } from "../geometry";

export type Glare = {
  /** Fractions of the mask's area: all counted highlight blobs, and the largest one. */
  share: number;
  largest: number;
  /** Median luma inside the mask. */
  paper: number;
};

const MIN_BLOB = 0.003;
const MIN_CHANNEL = 245;
const MAX_CHROMA = 20;
/** A blob that has lost its print is flat: under this share of the receipt's own print variance. */
const FLAT_SHARE = 0.25;
/** The flatness bar when the receipt has no print of its own to compare with. */
const FLAT_FLOOR = 25;

/**
 * Specular highlights: 8-connected blobs of near-white, low-chroma pixels inside `mask`. A
 * blob counts only if it covers at least 0.3% of the mask, is brighter than the paper's median
 * by `margin`, and has lost its print: the Laplacian variance of its bounding box's central half is under a
 * quarter of `printScore` (the receipt's own, from `sharpness`). Bright, unevenly lit paper
 * whose text still reads is therefore not glare.
 */
export function glare(rgb: Pixels, mask: Uint8Array, printScore = 0, margin = 12): Glare {
  const { data, width, height } = rgb;
  const hist = new Uint32Array(256);
  const hot = new Uint8Array(width * height);
  let area = 0;
  for (let i = 0; i < width * height; i++) {
    if (!mask[i]) continue;
    area++;
    const r = data[i * 4]!;
    const g = data[i * 4 + 1]!;
    const b = data[i * 4 + 2]!;
    hist[Math.round(0.299 * r + 0.587 * g + 0.114 * b)]! += 1;
    const lo = Math.min(r, g, b);
    if (lo >= MIN_CHANNEL && Math.max(r, g, b) - lo <= MAX_CHROMA) hot[i] = 1;
  }
  if (area === 0) return { share: 0, largest: 0, paper: 0 };
  let seen = 0;
  let paper = 255;
  for (let v = 0; v < 256; v++) {
    seen += hist[v]!;
    if (seen >= area / 2) {
      paper = v;
      break;
    }
  }
  const result = { share: 0, largest: 0, paper };
  const flat = printScore > 0 ? printScore * FLAT_SHARE : FLAT_FLOOR;
  const luma = (i: number) =>
    data[i * 4]! * 0.299 + data[i * 4 + 1]! * 0.587 + data[i * 4 + 2]! * 0.114;
  const boxVariance = (bx0: number, by0: number, bx1: number, by1: number) => {
    let n = 0;
    let sum = 0;
    let sumSq = 0;
    for (let y = Math.max(1, Math.ceil(by0)); y <= Math.min(height - 2, Math.floor(by1)); y++) {
      for (let x = Math.max(1, Math.ceil(bx0)); x <= Math.min(width - 2, Math.floor(bx1)); x++) {
        const i = y * width + x;
        const l = luma(i - 1) + luma(i + 1) + luma(i - width) + luma(i + width) - 4 * luma(i);
        sum += l;
        sumSq += l * l;
        n++;
      }
    }
    return n === 0 ? 0 : sumSq / n - (sum / n) ** 2;
  };

  const stack = new Int32Array(width * height);
  const minSize = Math.max(1, Math.ceil(MIN_BLOB * area));
  for (let start = 0; start < hot.length; start++) {
    if (hot[start] !== 1) continue;
    let top = 0;
    let size = 0;
    let brightness = 0;
    let x0 = width;
    let x1 = 0;
    let y0 = height;
    let y1 = 0;
    stack[top++] = start;
    hot[start] = 2;
    while (top > 0) {
      const p = stack[--top]!;
      size++;
      brightness += luma(p);
      const x = p % width;
      const y = (p - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const q = yy * width + xx;
          if (hot[q] === 1) {
            hot[q] = 2;
            stack[top++] = q;
          }
        }
      }
    }
    if (size < minSize || brightness / size <= paper + margin) continue;
    // The central half of the blob's box: its edge against the paper is a step, not print.
    const w = x1 - x0;
    const h = y1 - y0;
    if (boxVariance(x0 + w / 4, y0 + h / 4, x1 - w / 4, y1 - h / 4) >= flat) continue;
    result.share += size / area;
    result.largest = Math.max(result.largest, size / area);
  }
  return result;
}
