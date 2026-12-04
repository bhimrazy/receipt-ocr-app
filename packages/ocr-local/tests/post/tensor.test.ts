import { describe, expect, it } from "vitest";
import { SUMOOCR_TINY } from "../../src/models";
import { detectorSize, roundHalfEven, toPlanar } from "../../src/post/tensor";

describe("detectorSize", () => {
  it("caps the long side at 1280 and snaps both sides to multiples of 32", () => {
    expect(detectorSize(3024, 4032, SUMOOCR_TINY.det)).toEqual({ width: 960, height: 1280 });
    expect(detectorSize(1000, 3000, SUMOOCR_TINY.det)).toEqual({ width: 416, height: 1280 });
  });

  it("never scales up and never goes below one multiple", () => {
    expect(detectorSize(500, 300, SUMOOCR_TINY.det)).toEqual({ width: 512, height: 288 });
    expect(detectorSize(10, 1280, SUMOOCR_TINY.det)).toEqual({ width: 32, height: 1280 });
  });

  it("caps total pixels", () => {
    const det = { ...SUMOOCR_TINY.det, maxSide: 10_000, maxPixels: 1e6 };
    const { width, height } = detectorSize(4000, 4000, det);
    expect(width).toBe(992);
    expect(height).toBe(992);
  });
});

describe("roundHalfEven", () => {
  it("rounds halves to the even neighbour like Python", () => {
    expect([0.5, 1.5, 2.5, 3.5, 2.4, 2.6].map(roundHalfEven)).toEqual([0, 2, 2, 4, 2, 3]);
  });
});

describe("toPlanar", () => {
  it("writes planes in BGR order scaled to [-1, 1] and pads with zeros", () => {
    // One pixel: R 255, G 0, B 51.
    const src = { data: Uint8ClampedArray.from([255, 0, 51, 255]), width: 1, height: 1 };
    const out = toPlanar(src, SUMOOCR_TINY.input, 2);
    expect(out).toHaveLength(6);
    expect(out[0]).toBeCloseTo((51 * 2) / 255 - 1, 6); // B
    expect(out[2]).toBeCloseTo(-1, 6); // G
    expect(out[4]).toBeCloseTo(1, 6); // R
    expect([out[1], out[3], out[5]]).toEqual([0, 0, 0]);
  });
});
