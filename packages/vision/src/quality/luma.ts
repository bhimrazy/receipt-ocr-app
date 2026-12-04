import type { Pixels } from "../geometry";
import { toSmallLuma, type Grey } from "../detect/channels";

export type { Grey };

/** Long edge, in px, of the copy the quality checks read. */
export const QUALITY_EDGE = 1024;

/** Area-averaged Rec.601 luma at a long edge of at most `edge` px. */
export function toLuma(src: Pixels, edge = QUALITY_EDGE): Grey {
  return toSmallLuma(src, edge);
}

/** Area-averaged RGBA at a long edge of at most `edge` px; `src` itself when it already fits. */
export function toRgba(src: Pixels, edge = QUALITY_EDGE): Pixels {
  const scale = Math.min(1, edge / Math.max(src.width, src.height));
  if (scale === 1) return src;
  const width = Math.max(1, Math.round(src.width * scale));
  const height = Math.max(1, Math.round(src.height * scale));
  const sum = new Float64Array(width * height * 3);
  const count = new Uint32Array(width * height);
  const { data } = src;
  for (let y = 0; y < src.height; y++) {
    const ty = Math.min(height - 1, Math.floor(y * scale)) * width;
    for (let x = 0; x < src.width; x++) {
      const i = (y * src.width + x) * 4;
      const t = ty + Math.min(width - 1, Math.floor(x * scale));
      sum[t * 3]! += data[i]!;
      sum[t * 3 + 1]! += data[i + 1]!;
      sum[t * 3 + 2]! += data[i + 2]!;
      count[t]! += 1;
    }
  }
  const out = new Uint8ClampedArray(width * height * 4);
  for (let t = 0; t < width * height; t++) {
    const n = count[t] || 1;
    out[t * 4] = sum[t * 3]! / n;
    out[t * 4 + 1] = sum[t * 3 + 1]! / n;
    out[t * 4 + 2] = sum[t * 3 + 2]! / n;
    out[t * 4 + 3] = 255;
  }
  return { data: out, width, height };
}
