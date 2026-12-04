import type { Pixels, Quad } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { cropLine, rotateCcw } from "../../src/post/crop";

/** White page with a black band at x in [x0, x1). */
function page(width: number, height: number, x0: number, x1: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = x0; x < x1; x++) data.set([0, 0, 0, 255], (y * width + x) * 4);
  }
  return { data, width, height };
}

const rect = (x: number, y: number, w: number, h: number): Quad => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

describe("cropLine", () => {
  it("scales a line up to 40 px high, keeping its aspect ratio", () => {
    const crop = cropLine(page(200, 100, 0, 0), rect(10, 10, 100, 20), 40)!;
    expect(crop.height).toBe(40);
    expect(crop.width).toBe(200);
  });

  it("shrinks a tall line with area averaging and keeps the content where it was", () => {
    // Left half black: the crop's left quarter stays dark and its right quarter light.
    const crop = cropLine(page(1200, 200, 0, 500), rect(0, 0, 1000, 160), 40)!;
    expect(crop.height).toBe(40);
    expect(crop.width).toBe(250);
    const px = (x: number) => crop.data[(20 * crop.width + x) * 4]!;
    expect(px(30)).toBeLessThan(30);
    expect(px(220)).toBeGreaterThan(225);
  });

  it("turns tall crops a quarter counter-clockwise", () => {
    const crop = cropLine(page(100, 300, 0, 0), rect(10, 10, 20, 200), 40)!;
    expect(crop.height).toBe(40);
    expect(crop.width).toBe(400);
  });

  it("returns null for a box under 2 px on a side", () => {
    expect(cropLine(page(50, 50, 0, 0), rect(5, 5, 30, 1), 40)).toBeNull();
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
