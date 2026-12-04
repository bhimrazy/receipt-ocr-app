import { describe, expect, it } from "vitest";
import { SUMOOCR_TINY } from "../../src/models";
import {
  binarise,
  boxScore,
  componentOutlines,
  detectBoxes,
  unclip,
  type ProbMap,
} from "../../src/post/db";

const DET = SUMOOCR_TINY.det;

/** A `width x height` map, `p` inside the rotated rectangle and 0 outside. */
function mapWithRect(
  width: number,
  height: number,
  rect: { cx: number; cy: number; w: number; h: number; deg: number },
  p = 0.9,
): ProbMap {
  const data = new Float32Array(width * height);
  const t = (rect.deg * Math.PI) / 180;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - rect.cx;
      const dy = y - rect.cy;
      const u = dx * Math.cos(t) + dy * Math.sin(t);
      const v = -dx * Math.sin(t) + dy * Math.cos(t);
      if (Math.abs(u) <= rect.w / 2 && Math.abs(v) <= rect.h / 2) data[y * width + x] = p;
    }
  }
  return { data, width, height };
}

const side = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

describe("binarise", () => {
  it("thresholds strictly and dilates right and down by one pixel", () => {
    const data = new Float32Array(16);
    data[1 * 4 + 1] = 0.31;
    data[3 * 4 + 3] = 0.3;
    const mask = binarise({ data, width: 4, height: 4 }, 0.3);
    const on = [...mask.keys()].filter((i) => mask[i]);
    expect(on).toEqual([5, 6, 9, 10]);
  });
});

describe("componentOutlines", () => {
  it("joins diagonal neighbours (8-connected) and separates gaps", () => {
    // Two pixels touching at a corner, and one apart.
    const mask = Uint8Array.from([1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0]);
    const outlines = componentOutlines(mask, 4, 3);
    expect(outlines).toHaveLength(2);
    expect(outlines[0]).toContainEqual({ x: 0, y: 0 });
    expect(outlines[0]).toContainEqual({ x: 1, y: 1 });
  });

  it("returns the ends of each run, enough for the hull", () => {
    const mask = new Uint8Array(5 * 2).fill(1);
    const [outline] = componentOutlines(mask, 5, 2);
    expect(outline).toEqual([
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 0, y: 1 },
      { x: 4, y: 1 },
    ]);
  });
});

describe("boxScore", () => {
  it("averages the probability inside the box only", () => {
    const map = mapWithRect(20, 20, { cx: 10, cy: 10, w: 10, h: 4, deg: 0 }, 0.8);
    const inside = [
      { x: 6, y: 9 },
      { x: 14, y: 9 },
      { x: 14, y: 11 },
      { x: 6, y: 11 },
    ];
    expect(boxScore(map, inside)).toBeCloseTo(0.8, 6);
    const half = [
      { x: 6, y: 9 },
      { x: 14, y: 9 },
      { x: 14, y: 16 },
      { x: 6, y: 16 },
    ];
    expect(boxScore(map, half)).toBeLessThan(0.8);
    expect(boxScore(map, half)).toBeGreaterThan(0.2);
  });
});

describe("unclip", () => {
  it("grows each side by area x ratio / perimeter", () => {
    const grown = unclip(
      { center: { x: 0, y: 0 }, width: 30, height: 10, axis: { x: 1, y: 0 } },
      1.6,
    );
    const d = (30 * 10 * 1.6) / (2 * 40);
    expect(grown.width).toBeCloseTo(30 + 2 * d, 9);
    expect(grown.height).toBeCloseTo(10 + 2 * d, 9);
    expect(grown.center).toEqual({ x: 0, y: 0 });
  });
});

describe("detectBoxes", () => {
  it("finds a tilted text line and returns its unclipped box, top-left first", () => {
    const map = mapWithRect(160, 80, { cx: 80, cy: 40, w: 100, h: 12, deg: 10 });
    const boxes = detectBoxes(map, DET);
    expect(boxes).toHaveLength(1);
    const [tl, tr, , bl] = boxes[0]!.quad;
    expect(tl.x).toBeLessThan(tr.x);
    expect(tl.y).toBeLessThan(bl.y);
    // Pixel centres span about w + 1 by h + 1 after the 1 px dilation; unclip adds 2d to both.
    const w = side(tl, tr);
    const h = side(tl, bl);
    const d = (101 * 13 * DET.unclipRatio) / (2 * (101 + 13));
    expect(w).toBeGreaterThan(101 + 2 * d - 3);
    expect(w).toBeLessThan(101 + 2 * d + 3);
    expect(h).toBeGreaterThan(13 + 2 * d - 3);
    expect(h).toBeLessThan(13 + 2 * d + 3);
    expect(Math.atan2(tr.y - tl.y, tr.x - tl.x) * (180 / Math.PI)).toBeCloseTo(10, 0);
    expect(boxes[0]!.score).toBeGreaterThan(0.7);
  });

  it("drops faint boxes, thin specks, and keeps separate lines apart", () => {
    const faint = mapWithRect(100, 40, { cx: 50, cy: 20, w: 60, h: 10, deg: 0 }, 0.35);
    expect(detectBoxes(faint, DET)).toHaveLength(0);

    const speck = mapWithRect(100, 40, { cx: 50, cy: 20, w: 40, h: 1, deg: 0 });
    expect(detectBoxes(speck, DET)).toHaveLength(0);

    const a = mapWithRect(120, 60, { cx: 60, cy: 15, w: 80, h: 8, deg: 0 });
    const b = mapWithRect(120, 60, { cx: 60, cy: 45, w: 80, h: 8, deg: 0 });
    const both = { ...a, data: a.data.map((v, i) => Math.max(v, b.data[i]!)) };
    expect(detectBoxes(both, DET)).toHaveLength(2);
  });
});
