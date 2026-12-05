import type { Point } from "../geometry";
import { amountsIn, toMilli } from "./amount";

/** An OCR line: its text and its corner points, top-left first. Structurally an `OcrLine`. */
export type LayoutLine = { text: string; box: readonly Point[] };

/** A line's box in the levelled frame. */
export type LineRect = { left: number; right: number; top: number; bottom: number; cy: number };

/** A printed amount in thousandths, so sums of prices stay exact. */
export type Price = { milli: number; raw: string };

export type Row = {
  /** Line indices: the other lines left to right, then the price line. */
  lines: number[];
  /** The line in the price column on this row, or null. */
  priceLine: number | null;
  price: Price | null;
  /** Every line's text, in the order of `lines`. */
  text: string;
  left: number;
  cy: number;
};

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 0;
};

/** The median angle of the top edges of wide lines (at least three times as wide as tall). */
export function pageAngle(lines: readonly LayoutLine[]): number {
  const angles = lines.flatMap(({ box }) => {
    if (box.length < 4) return [];
    const [a, b, , d] = box as readonly [Point, Point, Point, Point];
    const width = Math.hypot(b.x - a.x, b.y - a.y);
    const height = Math.hypot(d.x - a.x, d.y - a.y);
    return width >= 3 * height ? [Math.atan2(b.y - a.y, b.x - a.x)] : [];
  });
  return median(angles);
}

/** Each line's bounding box after turning the page back by `angle`. */
export function levelledRects(lines: readonly LayoutLine[], angle: number): LineRect[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return lines.map(({ box }) => {
    const xs = box.map((p) => p.x * cos + p.y * sin);
    const ys = box.map((p) => -p.x * sin + p.y * cos);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    return { left: Math.min(...xs), right: Math.max(...xs), top, bottom, cy: (top + bottom) / 2 };
  });
}

/** Tax-class letters after a price (`1,99C`) and currency words don't stop a number being an amount. */
const withoutMarks = (text: string) =>
  text.replace(/(\d)[A-Z](?=\s|$)/g, "$1").replace(/\b(?:PLN|KD|EUR|USD)\b/g, " ");

/** Seven or more bare digits are an id (a PAN, a card or transaction number), not a price. */
const ID = /^\d{7,}$/;

/** The last amount a line prints, or null. */
export function lineAmount(text: string, threeDecimal: boolean): Price | null {
  const last = amountsIn(withoutMarks(text), threeDecimal)
    .filter((t) => t.value !== null)
    .at(-1);
  if (!last || ID.test(last.raw)) return null;
  const milli = toMilli(last.value!);
  return { milli: last.negative ? -milli : milli, raw: last.raw };
}

type Candidate = { index: number; x: number; y: number; price: Price };

/**
 * The lines in the price column, with their amounts. The column is the right edges of lines that
 * end in an amount, fitted against y by least squares (a photo's keystone makes it lean) and
 * refitted on the lines within 1.5 line heights of the fit. It is seeded from the right-most cluster
 * of right edges holding at least 40% as many lines as the biggest, so a quantity or unit-price
 * column left of the line totals does not win.
 */
export function priceColumn(
  lines: readonly LayoutLine[],
  rects: readonly LineRect[],
  lineHeight: number,
  threeDecimal: boolean,
): Map<number, Price> {
  const candidates: Candidate[] = rects.flatMap((r, index) => {
    const price = lineAmount(lines[index]!.text, threeDecimal);
    return price ? [{ index, x: r.right, y: r.cy, price }] : [];
  });
  const tolerance = 1.5 * lineHeight;
  const byX = [...candidates].sort((a, b) => a.x - b.x);
  const clusters: Candidate[][] = [];
  for (const c of byX) {
    const last = clusters.at(-1);
    if (last && c.x - last.at(-1)!.x <= tolerance) last.push(c);
    else clusters.push([c]);
  }
  const biggest = Math.max(0, ...clusters.map((c) => c.length));
  const seed = clusters.filter((c) => c.length >= Math.max(2, 0.4 * biggest)).at(-1) ?? byX;

  let fit = { a: median(seed.map((c) => c.x)), b: 0 };
  const near = (c: Candidate) => Math.abs(c.x - (fit.a + fit.b * c.y)) <= tolerance;
  for (let round = 0; round < 3; round++) {
    const inliers = (round === 0 ? seed : candidates).filter(near);
    if (inliers.length < 3) break;
    const my = inliers.reduce((s, c) => s + c.y, 0) / inliers.length;
    const mx = inliers.reduce((s, c) => s + c.x, 0) / inliers.length;
    const sxy = inliers.reduce((s, c) => s + (c.y - my) * (c.x - mx), 0);
    const syy = inliers.reduce((s, c) => s + (c.y - my) ** 2, 0);
    const b = syy ? sxy / syy : 0;
    fit = { a: mx - b * my, b };
  }
  return new Map(candidates.filter(near).map((c) => [c.index, c.price]));
}

/**
 * Lines grouped into rows, top to bottom. The lines outside the price column are clustered by
 * centre within 0.4 of the row pitch (OCR boxes are padded, so their height overstates the pitch);
 * then each price goes to the nearest row without one, within 0.6 of the pitch, or starts its own.
 */
export function groupRows(
  lines: readonly LayoutLine[],
  rects: readonly LineRect[],
  prices: ReadonlyMap<number, Price>,
  lineHeight: number,
): Row[] {
  const others = rects
    .map((r, index) => ({ r, index }))
    .filter(({ index }) => !prices.has(index))
    .sort((a, b) => a.r.cy - b.r.cy);
  const gaps = others
    .slice(1)
    .map(({ r }, k) => r.cy - others[k]!.r.cy)
    .filter((gap) => gap > 0.3 * lineHeight);
  const pitch = Math.min(lineHeight, median(gaps) || lineHeight);

  const groups: number[][] = [];
  const centre = (group: readonly number[]) => median(group.map((i) => rects[i]!.cy));
  for (const { r, index } of others) {
    const open = groups.at(-1);
    if (open && Math.abs(r.cy - centre(open)) <= 0.4 * pitch) open.push(index);
    else groups.push([index]);
  }

  const priced = new Set<number[]>();
  for (const index of [...prices.keys()].sort((a, b) => rects[a]!.cy - rects[b]!.cy)) {
    let best: number[] | null = null;
    let distance = Infinity;
    for (const group of groups) {
      const d = Math.abs(centre(group) - rects[index]!.cy);
      if (!priced.has(group) && d < distance) [best, distance] = [group, d];
    }
    const row = best && distance <= 0.6 * pitch ? best : [];
    if (row !== best) groups.push(row);
    row.push(index);
    priced.add(row);
  }

  return groups
    .map((group) => ({ group, cy: centre(group) }))
    .sort((a, b) => a.cy - b.cy)
    .map(({ group, cy }) => {
      const priceLine = group.find((i) => prices.has(i)) ?? null;
      const ordered = group
        .filter((i) => i !== priceLine)
        .sort((a, b) => rects[a]!.left - rects[b]!.left);
      if (priceLine !== null) ordered.push(priceLine);
      return {
        lines: ordered,
        priceLine,
        price: priceLine === null ? null : prices.get(priceLine)!,
        text: ordered.map((i) => lines[i]!.text).join(" "),
        left: Math.min(...group.map((i) => rects[i]!.left)),
        cy,
      };
    });
}

/** The median line height: the unit every distance in the segmenter is measured in. */
export const lineHeightOf = (rects: readonly LineRect[]) =>
  median(rects.map((r) => r.bottom - r.top)) || 1;
