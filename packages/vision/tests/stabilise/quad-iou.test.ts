import { describe, expect, it } from "vitest";
import type { Quad } from "../../src/geometry";
import { quadIoU } from "../../src/stabilise/quad-iou";

const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

describe("quadIoU", () => {
  it("is 1 for the same quad, whatever its winding", () => {
    const q = rect(0.1, 0.1, 0.6, 0.9);
    expect(quadIoU(q, q)).toBeCloseTo(1);
    expect(quadIoU(q, [...q].reverse() as Quad)).toBeCloseTo(1);
  });

  it("is overlap over union for shifted rectangles", () => {
    expect(quadIoU(rect(0, 0, 0.5, 0.5), rect(0.25, 0, 0.75, 0.5))).toBeCloseTo(1 / 3);
  });

  it("is 0 for disjoint and degenerate quads", () => {
    expect(quadIoU(rect(0, 0, 0.2, 0.2), rect(0.5, 0.5, 0.9, 0.9))).toBe(0);
    expect(quadIoU(rect(0, 0, 0, 0), rect(0, 0, 0.5, 0.5))).toBe(0);
  });
});
