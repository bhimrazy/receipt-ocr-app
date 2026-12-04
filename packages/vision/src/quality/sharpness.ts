import type { Grey } from "./luma";

export type Sharpness = {
  /** p80 of the tiles' Laplacian variance. */
  score: number;
  /** Tiles measured, and those with more variance than noise alone makes. */
  tiles: number;
  textTiles: number;
};

/** Tile variance below this is sensor or JPEG noise on blank paper (a few grey levels), not print. */
const TEXT_FLOOR = 30;
const MIN_COVER = 0.75;

/**
 * Variance of the 3x3 Laplacian per `tile` px tile inside `mask`; `score` is the p80 tile
 * variance. Most of a receipt is blank paper, so a high percentile of tiles reads the print
 * and a short receipt scores like a dense one. The kernel is applied only where all nine
 * pixels are inside the mask, and tiles under 75% covered are skipped.
 */
export function sharpness(grey: Grey, mask: Uint8Array, tile = 32): Sharpness {
  const { data, width, height } = grey;
  const variances: number[] = [];
  for (let ty = 0; ty < height; ty += tile) {
    const y1 = Math.min(height, ty + tile);
    for (let tx = 0; tx < width; tx += tile) {
      const x1 = Math.min(width, tx + tile);
      let covered = 0;
      let n = 0;
      let sum = 0;
      let sumSq = 0;
      for (let y = ty; y < y1; y++) {
        const row = y * width;
        for (let x = tx; x < x1; x++) {
          const i = row + x;
          if (!mask[i]) continue;
          covered++;
          if (y === 0 || x === 0 || y === height - 1 || x === width - 1) continue;
          if (
            !mask[i - 1] ||
            !mask[i + 1] ||
            !mask[i - width] ||
            !mask[i + width] ||
            !mask[i - width - 1] ||
            !mask[i - width + 1] ||
            !mask[i + width - 1] ||
            !mask[i + width + 1]
          )
            continue;
          const l =
            data[i - 1]! + data[i + 1]! + data[i - width]! + data[i + width]! - 4 * data[i]!;
          sum += l;
          sumSq += l * l;
          n++;
        }
      }
      if (covered < MIN_COVER * (x1 - tx) * (y1 - ty) || n === 0) continue;
      variances.push(sumSq / n - (sum / n) ** 2);
    }
  }
  if (variances.length === 0) return { score: 0, tiles: 0, textTiles: 0 };
  variances.sort((a, b) => a - b);
  const score = variances[Math.min(variances.length - 1, Math.floor(variances.length * 0.8))]!;
  return {
    score,
    tiles: variances.length,
    textTiles: variances.filter((v) => v > TEXT_FLOOR).length,
  };
}
