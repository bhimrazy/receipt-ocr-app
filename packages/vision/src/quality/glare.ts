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

/**
 * Specular highlights: 8-connected blobs of near-white, low-chroma pixels inside `mask`. A
 * blob counts only if it covers at least 0.3% of the mask and is brighter than the paper's
 * median by `margin`, so white paper exposed for its own tone is not glare.
 */
export function glare(rgb: Pixels, mask: Uint8Array, margin = 12): Glare {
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
  const stack = new Int32Array(width * height);
  const minSize = Math.max(1, Math.ceil(MIN_BLOB * area));
  for (let start = 0; start < hot.length; start++) {
    if (hot[start] !== 1) continue;
    let top = 0;
    let size = 0;
    let brightness = 0;
    stack[top++] = start;
    hot[start] = 2;
    while (top > 0) {
      const p = stack[--top]!;
      size++;
      brightness += data[p * 4]! * 0.299 + data[p * 4 + 1]! * 0.587 + data[p * 4 + 2]! * 0.114;
      const x = p % width;
      const y = (p - x) / width;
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
    if (size >= minSize && brightness / size > paper + margin) {
      result.share += size / area;
      result.largest = Math.max(result.largest, size / area);
    }
  }
  return result;
}
