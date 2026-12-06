import type { Quad } from "@receipt-ocr/vision";

/** How long the crop frame takes to move to a new outline. */
export const GLIDE_MS = 200;

// cubic-bezier(0.2, 0.8, 0.2, 1), the push-in curve: x(t) is inverted by bisection to get y.
const bezier = (t: number, a: number, b: number) =>
  3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;

/** Eased progress for linear progress `x` in 0..1. */
export function ease(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (bezier(mid, 0.2, 0.2) < x) lo = mid;
    else hi = mid;
  }
  return bezier((lo + hi) / 2, 0.8, 1);
}

export function lerpQuad(from: Quad, to: Quad, t: number): Quad {
  return from.map((p, i) => ({
    x: p.x + (to[i]!.x - p.x) * t,
    y: p.y + (to[i]!.y - p.y) * t,
  })) as Quad;
}
