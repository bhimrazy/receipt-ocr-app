import type { Pixels } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { resizeArea, resizeBilinear } from "../../src/post/resize";

/** Grey pixels from row-major values. */
const grey = (width: number, values: number[]): Pixels => ({
  data: Uint8ClampedArray.from(values.flatMap((v) => [v, v, v, 255])),
  width,
  height: values.length / width,
});
const values = (p: Pixels) => Array.from({ length: p.width * p.height }, (_, i) => p.data[i * 4]!);

describe("resizeBilinear", () => {
  it("keeps the image at the same size", () => {
    const src = grey(3, [0, 100, 200, 50, 150, 250]);
    expect(values(resizeBilinear(src, 3, 2))).toEqual(values(src));
  });

  it("samples pixel centres like OpenCV when halving (no averaging over the whole cell)", () => {
    // Output centre 0 maps to source x = 0.5: the mean of the first two.
    const src = grey(4, [0, 100, 200, 40]);
    expect(values(resizeBilinear(src, 2, 1))).toEqual([50, 120]);
  });
});

describe("resizeArea", () => {
  it("averages whole cells", () => {
    const src = grey(4, [0, 100, 200, 40, 0, 100, 200, 40]);
    expect(values(resizeArea(src, 2, 1))).toEqual([50, 120]);
  });

  it("weights partly covered cells", () => {
    // 3 -> 2: output 0 covers source 0 and half of 1.
    const src = grey(3, [0, 90, 180]);
    expect(values(resizeArea(src, 2, 1))).toEqual([30, 150]);
  });
});
