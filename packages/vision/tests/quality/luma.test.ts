import { describe, expect, it } from "vitest";
import type { Pixels } from "../../src/geometry";
import { toLuma, toRgba } from "../../src/quality/luma";

function solid(width: number, height: number, v: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) data.fill(v, i * 4, i * 4 + 3);
  return { data, width, height };
}

describe("toLuma", () => {
  it("keeps a flat image's value", () => {
    const g = toLuma(solid(40, 30, 123));
    expect(g.width).toBe(40);
    expect(new Set(g.data)).toEqual(new Set([123]));
  });

  it("caps the long edge", () => {
    const g = toLuma(solid(400, 100, 50), 100);
    expect(g.width).toBe(100);
    expect(g.height).toBe(25);
  });

  it("averages a 2x2 checkerboard to its mean", () => {
    const px = solid(2, 2, 0);
    px.data.fill(255, 0, 3);
    px.data.fill(255, 12, 15);
    expect(toLuma(px, 1).data[0]).toBe(127);
  });
});

describe("toRgba", () => {
  it("returns the input when it already fits", () => {
    const px = solid(10, 10, 9);
    expect(toRgba(px, 10)).toBe(px);
  });

  it("averages each channel when shrinking", () => {
    const px = solid(2, 2, 0);
    px.data.fill(200, 0, 3);
    px.data.fill(100, 12, 15);
    const out = toRgba(px, 1);
    expect([out.width, out.height]).toEqual([1, 1]);
    expect(out.data[0]).toBe(75);
    expect(out.data[3]).toBe(255);
  });
});
