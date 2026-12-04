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

  it("warns when clipped paper has lost its print", () => {
    expect(run({ gain: 1.3, ink: 0.1 })).toContain("overexposed");
  });
});
