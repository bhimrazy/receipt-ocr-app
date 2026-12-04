import { describe, expect, it } from "vitest";
import { qualityScene } from "../../bench/quality-scenes";
import { checkPhoto } from "../../src/quality/check";
import { exposure } from "../../src/quality/exposure";

describe("exposure", () => {
  it("reads percentiles and shares of a ramp", () => {
    const data = Uint8Array.from({ length: 256 }, (_, i) => i);
    const e = exposure({ data, width: 256, height: 1 }, new Uint8Array(256).fill(1));
    expect(e.p5).toBeGreaterThanOrEqual(12);
    expect(e.p5).toBeLessThanOrEqual(13);
    expect(e.p50).toBe(127);
    expect(e.p95).toBeGreaterThanOrEqual(243);
    expect(e.clipped).toBeCloseTo(6 / 256, 5);
    expect(e.crushed).toBeCloseTo(17 / 256, 5);
  });

  it("ignores pixels outside the mask", () => {
    const data = new Uint8Array([0, 0, 200, 200]);
    const e = exposure({ data, width: 4, height: 1 }, new Uint8Array([0, 0, 1, 1]));
    expect(e.mean).toBe(200);
  });
});

describe("dark and overexposed photos", () => {
  const run = (damage: Parameters<typeof qualityScene>[0]) => {
    const scene = qualityScene(damage, 4);
    return checkPhoto(scene.pixels, scene.truth.quad, "apply").issues;
  };

  it("marks a dim photo dark and a normal one not", () => {
    expect(run({ gain: 0.3 })).toContain("dark");
    expect(run({ gain: 1 })).not.toContain("dark");
  });

  it("does not warn about white paper with dark print", () => {
    expect(run({ gain: 1.2 })).not.toContain("overexposed");
  });

  /**
   * White paper (or a white screen) with a few lines of black print: mostly clipped, low contrast
   * at p5..p95, few text tiles, and still perfectly legible. Stroke rows alternate ink and paper.
   */
  function sparse(lines: number, table: number | null, span = 250) {
    const width = 600;
    const height = 800;
    const data = new Uint8ClampedArray(width * height * 4);
    const paper =
      table === null
        ? { x0: 0, x1: width, y0: 0, y1: height }
        : { x0: 100, x1: 500, y0: 50, y1: 750 };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const onPaper = x >= paper.x0 && x < paper.x1 && y >= paper.y0 && y < paper.y1;
        const line = Math.floor((y - paper.y0 - 40) / 40);
        const inLine = line >= 0 && line < lines && (y - paper.y0 - 40) % 40 < 14;
        const glyph = x >= paper.x0 + 30 && x < paper.x0 + 30 + span && x % 9 < 3;
        const v = !onPaper ? (table ?? 255) : inLine && glyph ? 20 : 255;
        data.set([v, v, v, 255], (y * width + x) * 4);
      }
    }
    const quad =
      table === null
        ? null
        : ([
            { x: paper.x0 / width, y: paper.y0 / height },
            { x: paper.x1 / width, y: paper.y0 / height },
            { x: paper.x1 / width, y: paper.y1 / height },
            { x: paper.x0 / width, y: paper.y1 / height },
          ] as const);
    return checkPhoto({ data, width, height }, quad as never, "apply").issues;
  }

  it("does not warn about a short receipt with two lines of black print", () => {
    expect(sparse(2, 138)).not.toContain("overexposed");
  });

  it("does not warn about two short words in small print (about 0.1% of the paper inked)", () => {
    expect(sparse(1, 138, 60)).not.toContain("overexposed");
  });

  it("does not warn about a clean screenshot of an e-receipt", () => {
    expect(sparse(6, null)).not.toContain("overexposed");
  });

  it("warns when clipped paper has lost its print", () => {
    expect(run({ gain: 1.3, ink: 0.1 })).toContain("overexposed");
  });
});
