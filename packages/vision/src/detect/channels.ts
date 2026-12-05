import type { Pixels } from "../geometry";

/** Long edge, in pixels, of the image the detector works on. */
export const DETECT_EDGE = 256;

/**
 * Weight of chroma in the paper channel. 3 fits wood tables better, but loses on the glossy
 * light-blue table of the SmartDoc frames; 2 holds on both.
 */
const PAPER_CHROMA = 2;

export type Grey = { data: Uint8Array; width: number; height: number };

/**
 * Area-averaged luma, and a "paper" channel, at a long edge of at most `edge` px. The paper
 * channel is luma minus `PAPER_CHROMA` times chroma (max minus min of R, G, B): receipts are
 * light and nearly grey, while wood, skin and most tables that match them in luma are coloured.
 */
export function toSmall(src: Pixels, edge = DETECT_EDGE, withPaper = true) {
  const scale = Math.min(1, edge / Math.max(src.width, src.height));
  const width = Math.max(1, Math.round(src.width * scale));
  const height = Math.max(1, Math.round(src.height * scale));
  const n = width * height;
  const sum = new Uint32Array(n * 3);
  const count = new Uint32Array(n);
  const { data } = src;
  const column = new Int32Array(src.width);
  for (let x = 0; x < src.width; x++) column[x] = Math.min(width - 1, Math.floor(x * scale));
  for (let y = 0; y < src.height; y++) {
    const ty = Math.min(height - 1, Math.floor(y * scale)) * width;
    for (let x = 0; x < src.width; x++) {
      const i = (y * src.width + x) * 4;
      const t = ty + column[x]!;
      sum[t * 3]! += data[i]!;
      sum[t * 3 + 1]! += data[i + 1]!;
      sum[t * 3 + 2]! += data[i + 2]!;
      count[t]! += 1;
    }
  }
  const luma = new Uint8Array(n);
  const paper = new Uint8Array(withPaper ? n : 0);
  for (let i = 0; i < n; i++) {
    const c = count[i] || 1;
    const r = sum[i * 3]! / c;
    const g = sum[i * 3 + 1]! / c;
    const b = sum[i * 3 + 2]! / c;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = l;
    if (withPaper)
      paper[i] = Math.max(0, l - PAPER_CHROMA * (Math.max(r, g, b) - Math.min(r, g, b)));
  }
  return { luma: { data: luma, width, height }, paper: { data: paper, width, height } };
}

/** Area-averaged luma at a long edge of at most `edge` px. */
export function toSmallLuma(src: Pixels, edge = DETECT_EDGE): Grey {
  return toSmall(src, edge, false).luma;
}

/** 3x3 box blur, edges clamped; separable, so a row sum then a column sum. */
export function blur({ data, width, height }: Grey): Grey {
  const rows = new Uint16Array(data.length);
  for (let y = 0; y < height; y++) {
    const r = y * width;
    for (let x = 0; x < width; x++) {
      rows[r + x] =
        data[r + Math.max(0, x - 1)]! + data[r + x]! + data[r + Math.min(width - 1, x + 1)]!;
    }
  }
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) {
    const up = Math.max(0, y - 1) * width;
    const r = y * width;
    const down = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++)
      out[r + x] = (rows[up + x]! + rows[r + x]! + rows[down + x]!) / 9;
  }
  return { data: out, width, height };
}

/** The threshold that best splits the histogram (of values above `above`) into two classes. */
export function otsu(data: Uint8Array, above = -1): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < data.length; i++) if (data[i]! > above) hist[data[i]!]! += 1;
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist[i]!;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i]!;
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]!;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t]!;
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}
