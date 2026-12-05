import { describe, expect, it } from "vitest";
import { blur, otsu, toSmall } from "../../src/detect/channels";

/** A 2x1 image of two colours. */
const pair = (a: number[], b: number[]) => ({
  data: new Uint8ClampedArray([...a, 255, ...b, 255]),
  width: 2,
  height: 1,
});

describe("toSmall", () => {
  it("keeps grey paper's luma in the paper channel and drops a saturated table to zero", () => {
    const { luma, paper } = toSmall(pair([235, 233, 228], [230, 165, 95]));
    expect(luma.data[1]).toBeGreaterThan(170);
    expect(paper.data[0]).toBeGreaterThan(210);
    expect(paper.data[1]).toBe(0);
  });

  it("equals luma on a grey image", () => {
    const { luma, paper } = toSmall(pair([90, 90, 90], [200, 200, 200]));
    expect([...paper.data]).toEqual([...luma.data]);
  });

  it("area-averages down to the long edge", () => {
    const data = new Uint8ClampedArray(4 * 4 * 4).fill(255);
    for (let i = 0; i < 8; i++) data.set([0, 0, 0, 255], i * 4);
    const { luma } = toSmall({ data, width: 4, height: 4 }, 2);
    expect(luma.width).toBe(2);
    expect([...luma.data]).toEqual([0, 0, 255, 255]);
  });
});

describe("blur", () => {
  it("averages each 3x3 neighbourhood, clamping at the edges", () => {
    const data = new Uint8Array(9);
    data[4] = 90;
    const out = blur({ data, width: 3, height: 3 });
    expect([...out.data]).toEqual([10, 10, 10, 10, 10, 10, 10, 10, 10]);
  });
});

describe("otsu above a floor", () => {
  it("splits the upper class again: paper from a lighter table under it", () => {
    const data = new Uint8Array(300).map((_, i) => (i < 150 ? 40 : i < 250 ? 180 : 235));
    const low = otsu(data);
    expect(low).toBeLessThan(180);
    const high = otsu(data, low);
    expect(high).toBeGreaterThanOrEqual(180);
    expect(high).toBeLessThan(235);
  });
});
