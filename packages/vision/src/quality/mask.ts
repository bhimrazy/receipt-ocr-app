import { isConvex, type Quad } from "../geometry";

/**
 * 1 inside `quad` (corners normalised to 0..1) shrunk toward its centroid so that each side
 * moves in by about `inset` of the receipt's size, else 0. The paper's edge and the table behind
 * it distort every quality measure, so they are kept out. A quad that is not convex gives an
 * empty mask.
 */
export function quadMask(quad: Quad, width: number, height: number, inset = 0.04): Uint8Array {
  const mask = new Uint8Array(width * height);
  if (!isConvex(quad)) return mask;
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  const k = 1 - 2 * inset;
  const pts = quad.map((p) => ({
    x: (cx + (p.x - cx) * k) * width,
    y: (cy + (p.y - cy) * k) * height,
  }));
  const top = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.y))));
  const bottom = Math.min(height - 1, Math.ceil(Math.max(...pts.map((p) => p.y))));
  for (let y = top; y <= bottom; y++) {
    const yc = y + 0.5;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 4; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % 4]!;
      if ((a.y <= yc && b.y > yc) || (b.y <= yc && a.y > yc)) {
        const x = a.x + ((yc - a.y) / (b.y - a.y)) * (b.x - a.x);
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
    }
    if (lo > hi) continue;
    const from = Math.max(0, Math.ceil(lo - 0.5));
    const to = Math.min(width - 1, Math.floor(hi - 0.5));
    if (to >= from) mask.fill(1, y * width + from, y * width + to + 1);
  }
  return mask;
}
