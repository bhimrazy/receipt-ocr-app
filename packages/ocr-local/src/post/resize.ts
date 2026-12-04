import type { Pixels } from "@receipt-ocr/vision";

/** Bilinear resize of RGBA pixels with OpenCV's `INTER_LINEAR` sampling (no smoothing when shrinking). */
export function resizeBilinear(src: Pixels, width: number, height: number): Pixels {
  const { data, width: sw, height: sh } = src;
  const out = new Uint8ClampedArray(width * height * 4);
  const sx = sw / width;
  const sy = sh / height;
  const x0s = new Int32Array(width);
  const x1s = new Int32Array(width);
  const fxs = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sx - 0.5));
    x0s[x] = Math.floor(fx);
    x1s[x] = Math.min(sw - 1, x0s[x]! + 1);
    fxs[x] = fx - x0s[x]!;
  }
  let o = 0;
  for (let y = 0; y < height; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = fy - y0;
    const r0 = y0 * sw;
    const r1 = y1 * sw;
    for (let x = 0; x < width; x++) {
      const wx = fxs[x]!;
      const a = (r0 + x0s[x]!) * 4;
      const b = (r0 + x1s[x]!) * 4;
      const c = (r1 + x0s[x]!) * 4;
      const d = (r1 + x1s[x]!) * 4;
      for (let k = 0; k < 4; k++) {
        const top = data[a + k]! + (data[b + k]! - data[a + k]!) * wx;
        const bottom = data[c + k]! + (data[d + k]! - data[c + k]!) * wx;
        out[o++] = top + (bottom - top) * wy;
      }
    }
  }
  return { data: out, width, height };
}

/** Weights of each output cell over the source cells it covers, for one axis of an area resize. */
function areaWeights(from: number, to: number) {
  const scale = from / to;
  const spans: { start: number; weights: number[] }[] = [];
  for (let i = 0; i < to; i++) {
    const a = i * scale;
    const b = Math.min(from, (i + 1) * scale);
    const start = Math.floor(a);
    const weights: number[] = [];
    for (let s = start; s < b; s++) weights.push((Math.min(b, s + 1) - Math.max(a, s)) / (b - a));
    spans.push({ start, weights });
  }
  return spans;
}

/** Shrinks RGBA pixels by averaging the source area under each output pixel (OpenCV's `INTER_AREA`). */
export function resizeArea(src: Pixels, width: number, height: number): Pixels {
  const { data, width: sw, height: sh } = src;
  const xs = areaWeights(sw, width);
  const ys = areaWeights(sh, height);
  const rows = new Float32Array(sh * width * 4);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < width; x++) {
      const { start, weights } = xs[x]!;
      const o = (y * width + x) * 4;
      for (let j = 0; j < weights.length; j++) {
        const i = (y * sw + start + j) * 4;
        const w = weights[j]!;
        rows[o] += data[i]! * w;
        rows[o + 1] += data[i + 1]! * w;
        rows[o + 2] += data[i + 2]! * w;
        rows[o + 3] += data[i + 3]! * w;
      }
    }
  }
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const { start, weights } = ys[y]!;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      for (let k = 0; k < 4; k++) {
        let sum = 0;
        for (let j = 0; j < weights.length; j++) {
          sum += rows[((start + j) * width + x) * 4 + k]! * weights[j]!;
        }
        out[o + k] = sum;
      }
    }
  }
  return { data: out, width, height };
}
