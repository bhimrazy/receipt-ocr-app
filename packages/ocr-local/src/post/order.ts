import type { Point, Quad } from "@receipt-ocr/vision";

/** Four corners into top-left, top-right, bottom-right, bottom-left (the two left-most are the left side). */
export function orderQuad(points: Point[]): Quad {
  const pts = [...points].sort((a, b) => a.x - b.x);
  const [l0, l1, r0, r1] = pts as [Point, Point, Point, Point];
  const [tl, bl] = l0.y <= l1.y ? [l0, l1] : [l1, l0];
  const [tr, br] = r0.y <= r1.y ? [r0, r1] : [r1, r0];
  return [tl, tr, br, bl];
}

/**
 * Indices in reading order: top to bottom, then left to right within a line. A box joins the
 * current line when its centre is within `yTol` x the line's first box height of that box's centre.
 */
export function readingOrder(quads: Quad[], yTol = 0.5): number[] {
  const cy = quads.map((q) => q.reduce((s, p) => s + p.y, 0) / 4);
  const hh = quads.map((q) => {
    const ys = q.map((p) => p.y);
    return Math.max(1, Math.max(...ys) - Math.min(...ys));
  });
  const cx = quads.map((q) => Math.min(...q.map((p) => p.x)));
  const byTop = quads.map((_, i) => i).sort((a, b) => cy[a]! - cy[b]! || cx[a]! - cx[b]!);
  const lines: number[][] = [];
  let ref = { y: 0, h: 0 };
  for (const i of byTop) {
    if (lines.length && Math.abs(cy[i]! - ref.y) <= yTol * ref.h) lines.at(-1)!.push(i);
    else {
      lines.push([i]);
      ref = { y: cy[i]!, h: hh[i]! };
    }
  }
  return lines.flatMap((line) => line.sort((a, b) => cx[a]! - cx[b]!));
}
