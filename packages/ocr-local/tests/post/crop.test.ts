import type { Pixels, Quad } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { cropLine, rotateCcw } from "../../src/post/crop";

/** Red grows with x and green with y, so every pixel says where it came from. */
function gradient(width: number, height: number, xStep: number, yStep: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([x * xStep, y * yStep, 0, 255], (y * width + x) * 4);
  }
  return { data, width, height };
}

const rect = (x: number, y: number, w: number, h: number): Quad => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

const at = (p: Pixels, x: number, y: number) => {
  const i = (y * p.width + x) * 4;
  return { r: p.data[i]!, g: p.data[i + 1]! };
};

describe("cropLine", () => {
  it("scales a line up to 40 px high, the right way round", () => {
    const page = gradient(200, 100, 1, 2);
    const crop = cropLine(page, rect(10, 10, 100, 20), 40)!;
    expect([crop.width, crop.height]).toEqual([200, 40]);
    // Left edge near x = 10, right edge near x = 110; top near y = 10, bottom near y = 30.
    expect(at(crop, 1, 20).r).toBeCloseTo(10, -1);
    expect(at(crop, 198, 20).r).toBeCloseTo(110, -1);
    expect(at(crop, 100, 1).g).toBeCloseTo(20, -1);
    expect(at(crop, 100, 38).g).toBeCloseTo(60, -1);
  });

  it("shrinks a tall line with area averaging, keeping orientation", () => {
    const page = gradient(1200, 200, 0.2, 1);
    const crop = cropLine(page, rect(0, 0, 1000, 160), 40)!;
    expect([crop.width, crop.height]).toEqual([250, 40]);
    expect(at(crop, 5, 20).r).toBeLessThan(at(crop, 245, 20).r);
    expect(at(crop, 125, 2).g).toBeLessThan(20);
    expect(at(crop, 125, 37).g).toBeGreaterThan(140);
  });

  it("turns a tall crop a quarter counter-clockwise: the top of the box ends up on the left", () => {
    const page = gradient(100, 300, 4, 0.8);
    const crop = cropLine(page, rect(10, 10, 20, 200), 40)!;
    expect([crop.width, crop.height]).toEqual([400, 40]);
    // Left of the crop is the box's top (low green), right its bottom (high green).
    expect(at(crop, 5, 20).g).toBeLessThan(at(crop, 395, 20).g - 100);
    // Top of the crop is the box's right side (high red), bottom its left side (low red).
    expect(at(crop, 200, 2).r).toBeGreaterThan(at(crop, 200, 37).r + 50);
  });

  it("returns null for a box under 2 px on a side", () => {
    expect(cropLine(gradient(50, 50, 1, 1), rect(5, 5, 30, 1), 40)).toBeNull();
  });
});

describe("rotateCcw", () => {
  it("moves the top-right pixel to the top-left", () => {
    const src: Pixels = {
      data: Uint8ClampedArray.from([
        1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6,
      ]),
      width: 3,
      height: 2,
    };
    const out = rotateCcw(src);
    expect([out.width, out.height]).toEqual([2, 3]);
    expect(Array.from({ length: 6 }, (_, i) => out.data[i * 4])).toEqual([3, 6, 2, 5, 1, 4]);
  });
});
