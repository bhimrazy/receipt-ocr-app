import { quadArea, type Point, type Quad } from "../geometry";

const signedArea = (poly: Point[]) => {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
};

/** Sutherland-Hodgman: `subject` clipped to the convex, counter-clockwise `clip`. */
function clipTo(subject: Point[], clip: Point[]): Point[] {
  let out = subject;
  for (let i = 0; i < clip.length && out.length > 0; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const side = (p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j]!;
      const q = input[(j + 1) % input.length]!;
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
  }
  return out;
}

/** Overlap over union of two convex quads, 0..1; 0 when either is degenerate. */
export function quadIoU(a: Quad, b: Quad): number {
  const areaA = quadArea(a);
  const areaB = quadArea(b);
  if (areaA <= 0 || areaB <= 0) return 0;
  const ccw = (q: Quad): Point[] => (signedArea(q) < 0 ? [...q].reverse() : [...q]);
  const overlap = Math.abs(signedArea(clipTo(ccw(a), ccw(b))));
  return overlap / (areaA + areaB - overlap);
}
