import { describe, expect, it } from "vitest";
import { qualityScene } from "../../bench/quality-scenes";
import type { Pixels } from "../../src/geometry";
import { checkPhoto } from "../../src/quality/check";
import { glare } from "../../src/quality/glare";

function paper(width: number, height: number, rgb: [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...rgb, 255], i * 4);
  return { data, width, height };
}

function paint(px: Pixels, x0: number, y0: number, size: number, rgb: [number, number, number]) {
  for (let y = y0; y < y0 + size; y++)
    for (let x = x0; x < x0 + size; x++) px.data.set([...rgb, 255], (y * px.width + x) * 4);
}

const all = (px: Pixels) => new Uint8Array(px.width * px.height).fill(1);

describe("glare", () => {
  it("finds a white blob on paper", () => {
    const px = paper(100, 100, [200, 198, 192]);
    paint(px, 10, 10, 30, [255, 255, 255]);
    const g = glare(px, all(px));
    expect(g.largest).toBeCloseTo(0.09, 2);
    expect(g.paper).toBeLessThan(205);
  });

  it("is found in a scene with a glare blob", () => {
    const scene = qualityScene({ glare: { sigma: 40, strength: 1 } }, 2);
    expect(checkPhoto(scene.pixels, scene.truth.quad, "apply").issues).toContain("glare");
  });

  it("ignores bright white paper with no blob", () => {
    const scene = qualityScene({ gain: 1.1 }, 2);
    expect(checkPhoto(scene.pixels, scene.truth.quad, "apply").issues).not.toContain("glare");
  });

  it("rejects a tinted highlight by chroma", () => {
    const px = paper(100, 100, [200, 198, 192]);
    paint(px, 10, 10, 30, [255, 255, 200]);
    expect(glare(px, all(px)).largest).toBe(0);
  });

  it("ignores blobs under the minimum size", () => {
    const px = paper(100, 100, [200, 198, 192]);
    paint(px, 10, 10, 4, [255, 255, 255]);
    paint(px, 60, 60, 4, [255, 255, 255]);
    expect(glare(px, all(px)).largest).toBe(0);
  });

  it("does not count paper that is itself white", () => {
    const px = paper(100, 100, [252, 252, 252]);
    expect(glare(px, all(px)).largest).toBe(0);
  });
});
