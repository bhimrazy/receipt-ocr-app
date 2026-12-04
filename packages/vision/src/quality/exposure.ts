import type { Grey } from "./luma";

export type Exposure = {
  /** Luma mean and percentiles, 0..255, inside the mask. */
  mean: number;
  p5: number;
  p50: number;
  p95: number;
  /** Share of masked pixels with luma >= 250. */
  clipped: number;
  /** Share of masked pixels with luma <= 16. */
  crushed: number;
  /** Share of masked pixels with luma <= 128: print, when the paper is white. */
  inked: number;
};

/** The luma at fraction `q` (0..1) of the histogram's mass. */
function percentile(hist: Uint32Array, n: number, q: number): number {
  const target = q * n;
  let seen = 0;
  for (let v = 0; v < 256; v++) {
    seen += hist[v]!;
    if (seen >= target && seen > 0) return v;
  }
  return 255;
}

export function exposure(grey: Grey, mask: Uint8Array): Exposure {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < grey.data.length; i++) {
    if (!mask[i]) continue;
    hist[grey.data[i]!]! += 1;
    n++;
  }
  if (n === 0) return { mean: 0, p5: 0, p50: 0, p95: 0, clipped: 0, crushed: 0, inked: 0 };
  let sum = 0;
  let clipped = 0;
  let crushed = 0;
  let inked = 0;
  for (let v = 0; v < 256; v++) {
    sum += v * hist[v]!;
    if (v >= 250) clipped += hist[v]!;
    if (v <= 16) crushed += hist[v]!;
    if (v <= 128) inked += hist[v]!;
  }
  return {
    mean: sum / n,
    p5: percentile(hist, n, 0.05),
    p50: percentile(hist, n, 0.5),
    p95: percentile(hist, n, 0.95),
    clipped: clipped / n,
    crushed: crushed / n,
    inked: inked / n,
  };
}
