/**
 * Scoring for the corner-model eval (`corners.ts`): overlap with a hand-drawn truth quad, and the
 * per-set summary of the classical detector, the model and the agreement gate. Pure, so it is
 * tested without images or ONNX Runtime.
 */
import {
  convexHull,
  growQuad,
  quadArea,
  quadIoU,
  type Detection,
  type Point,
  type Quad,
} from "@receipt-ocr/vision";

/** Same grid as the earlier crop evals, so numbers line up with them. */
const GRID = 300;

function inside(poly: readonly Point[], x: number, y: number) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/**
 * IoU and containment (share of the truth inside the outline) on a 300 x 300 grid of normalised
 * coordinates, even-odd fill. No outline scores 0.
 */
export function overlap(truth: readonly Point[], found: readonly Point[] | null) {
  if (!found) return { iou: 0, contain: 0 };
  let both = 0;
  let either = 0;
  let inTruth = 0;
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const x = (gx + 0.5) / GRID;
      const y = (gy + 0.5) / GRID;
      const a = inside(truth, x, y);
      const b = inside(found, x, y);
      if (a) inTruth++;
      if (a && b) both++;
      if (a || b) either++;
    }
  }
  return { iou: either ? both / either : 0, contain: inTruth ? both / inTruth : 0 };
}

/**
 * A polygon label as the smallest quad around it, near enough: its convex hull, then the hull
 * side whose removal (extending its two neighbours to meet) adds the least area is dropped, until
 * four corners remain. How the Roboflow truth quads were made for the earlier evals.
 */
export function polygonToQuad(poly: readonly Point[]): Point[] | null {
  let hull = convexHull([...poly]);
  if (hull.length < 4) return null;
  const area = (pts: Point[]) => {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      s += a.x * b.y - b.x * a.y;
    }
    return Math.abs(s) / 2;
  };
  const meet = (a: Point, b: Point, c: Point, d: Point): Point | null => {
    const r = { x: b.x - a.x, y: b.y - a.y };
    const s = { x: d.x - c.x, y: d.y - c.y };
    const den = r.x * s.y - r.y * s.x;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
    // Only where the two neighbours converge beyond the side.
    return t > 1 ? { x: a.x + t * r.x, y: a.y + t * r.y } : null;
  };
  while (hull.length > 4) {
    const n = hull.length;
    let best = -1;
    let bestAdd = Infinity;
    let bestPoint: Point | null = null;
    for (let i = 0; i < n; i++) {
      const p0 = hull[(i - 1 + n) % n]!;
      const p1 = hull[i]!;
      const p2 = hull[(i + 1) % n]!;
      const p3 = hull[(i + 2) % n]!;
      const x = meet(p0, p1, p3, p2);
      if (!x) continue;
      const add = area([p1, x, p2]);
      if (add < bestAdd) {
        bestAdd = add;
        best = i;
        bestPoint = x;
      }
    }
    if (!bestPoint) {
      // No side can go: drop the corner that loses the least area.
      let drop = 0;
      let least = Infinity;
      for (let i = 0; i < n; i++) {
        const a = area([hull[(i - 1 + n) % n]!, hull[i]!, hull[(i + 1) % n]!]);
        if (a < least) {
          least = a;
          drop = i;
        }
      }
      hull = hull.filter((_, i) => i !== drop);
    } else {
      const next: Point[] = [];
      for (let k = 0; k < n; k++) {
        if (k === best) next.push(bestPoint);
        else if (k !== (best + 1) % n) next.push(hull[k]!);
      }
      hull = next;
    }
  }
  return hull;
}

/** Share of the paper left out of `crop`, and share of `crop` that is not paper. Exact, no grid. */
export function cropFit(paper: Quad, crop: Quad) {
  const iou = quadIoU(paper, crop);
  const both = (iou * (quadArea(paper) + quadArea(crop))) / (1 + iou);
  return { lost: 1 - both / quadArea(paper), background: 1 - both / quadArea(crop) };
}

export type Scored = {
  id: string;
  tags: string[];
  /** The hand-drawn paper, normalised. */
  truth: Quad;
  classical: { detection: Detection; iou: number; contain: number; ms: number };
  model: { quad: Quad; score: number; iou: number; contain: number; ms: number };
  gate: { quad: Point[] | null; level: Detection["level"]; iou: number; contain: number };
  /** IoU between the model's quad and the classical one; 0 when the classical found none. */
  agreement: number;
};

export const agreementOf = (model: Quad, detection: Detection) =>
  detection.quad ? quadIoU(model, detection.quad) : 0;

const PRECISE = 0.9;
const HARMFUL = 0.7;

export type Summary = {
  n: number;
  meanIou: { classical: number; model: number };
  precise: { classical: number; model: number };
  harmful: { classical: number; model: number };
  /** Photos the classical detector applies today, and how many of those are precise / harmful. */
  classicalApply: { n: number; precise: number; harmful: number };
  /** Photos the gate applies, how many are precise / harmful, and how many keep under 97% of the paper. */
  gateApply: { n: number; precise: number; harmful: number; lowContain: number; lowestIou: number };
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function summarise(rows: readonly Scored[]): Summary {
  const count = (pred: (r: Scored) => boolean) => rows.filter(pred).length;
  const applied = rows.filter((r) => r.gate.level === "apply");
  const classicalApplied = rows.filter((r) => r.classical.detection.level === "apply");
  return {
    n: rows.length,
    meanIou: {
      classical: mean(rows.map((r) => r.classical.iou)),
      model: mean(rows.map((r) => r.model.iou)),
    },
    precise: {
      classical: count((r) => r.classical.iou >= PRECISE),
      model: count((r) => r.model.iou >= PRECISE),
    },
    harmful: {
      classical: count((r) => r.classical.iou < HARMFUL),
      model: count((r) => r.model.iou < HARMFUL),
    },
    classicalApply: {
      n: classicalApplied.length,
      precise: classicalApplied.filter((r) => r.classical.iou >= PRECISE).length,
      harmful: classicalApplied.filter((r) => r.classical.iou < HARMFUL).length,
    },
    gateApply: {
      n: applied.length,
      precise: applied.filter((r) => r.gate.iou >= PRECISE).length,
      harmful: applied.filter((r) => r.gate.iou < HARMFUL).length,
      lowContain: applied.filter((r) => r.gate.contain < 0.97).length,
      lowestIou: applied.length ? Math.min(...applied.map((r) => r.gate.iou)) : Number.NaN,
    },
  };
}

/**
 * What a margin around one detector's outline saves and adds, over the photos whose outline is
 * usable (IoU 0.7 or more): no margin rescues a wrong one.
 */
export function marginSweep(
  rows: readonly Scored[],
  margins: readonly number[],
  by: "model" | "classical" = "model",
) {
  const usable = rows.flatMap((r) => {
    const quad = by === "model" ? r.model.quad : r.classical.detection.quad;
    const used = by === "classical" || r.gate.level !== "none";
    return quad && used && r[by].iou >= HARMFUL ? [{ truth: r.truth, quad }] : [];
  });
  return margins.map((margin) => {
    const fits = usable.map((r) => cropFit(r.truth, growQuad(r.quad, margin)));
    return {
      margin,
      n: usable.length,
      /** Over 0.1%: less is finer than the hand-drawn corners. */
      losesAny: fits.filter((f) => f.lost > 0.001).length,
      loses1: fits.filter((f) => f.lost > 0.01).length,
      loses3: fits.filter((f) => f.lost > 0.03).length,
      background: mean(fits.map((f) => f.background)),
    };
  });
}

/** Passing, precise and harmful counts if the gate's threshold were `t` instead. */
export function sweep(rows: readonly Scored[], thresholds: readonly number[]) {
  return thresholds.map((t) => {
    const pass = rows.filter((r) => r.agreement >= t);
    return {
      t,
      pass: pass.length,
      precise: pass.filter((r) => r.model.iou >= PRECISE).length,
      harmful: pass.filter((r) => r.model.iou < HARMFUL).length,
    };
  });
}
