import { describe, expect, it } from "vitest";
import { qualityScene } from "../../bench/quality-scenes";
import { mulberry32 } from "../../bench/rng";
import type { Pixels } from "../../src/geometry";
import {
  checkPhoto,
  PHOTO_CHECK_VERSION,
  PHOTO_ISSUES,
  PHOTO_THRESHOLDS,
} from "../../src/quality/check";

const run = (damage: Parameters<typeof qualityScene>[0], level: "apply" | "none" = "apply") => {
  const scene = qualityScene(damage, 6);
  return checkPhoto(scene.pixels, scene.truth.quad, level, { expectOutline: true });
};

describe("checkPhoto", () => {
  it("finds nothing wrong with a sharp, lit receipt, faded or not", () => {
    expect(run({}).issues).toEqual([]);
    expect(run({ ink: 0.4 }).issues).toEqual([]);
    expect(run({ table: [210, 205, 195] }).issues).toEqual([]);
  });

  it("reports blur", () => {
    expect(run({ defocus: 2 }).issues).toEqual(["blurry"]);
    expect(run({ motion: 6 }).issues).toContain("blurry");
  });

  it("reports issues worst first", () => {
    const issues = run({ defocus: 3, gain: 0.3, glare: { sigma: 40, strength: 1 } }).issues;
    expect(issues).toEqual(PHOTO_ISSUES.filter((i) => issues.includes(i)));
    expect(issues[0]).toBe("blurry");
  });

  it("asks for an outline only when told to", () => {
    const scene = qualityScene({}, 6);
    expect(checkPhoto(scene.pixels, null, "none").issues).toEqual([]);
    expect(checkPhoto(scene.pixels, null, "none", { expectOutline: true }).issues).toEqual([
      "no_outline",
    ]);
    expect(
      checkPhoto(scene.pixels, scene.truth.quad, "apply", { expectOutline: true }).issues,
    ).toEqual([]);
  });

  it("takes input larger than the quality edge", () => {
    const width = 2048;
    const height = 1536;
    const data = new Uint8ClampedArray(width * height * 4).fill(235);
    const big: Pixels = { data, width, height };
    expect(checkPhoto(big, null, "none").exposure.p95).toBeGreaterThanOrEqual(234);
  });

  it("pins its version and thresholds so a change shows in review", () => {
    expect(PHOTO_CHECK_VERSION).toBe("q1");
    expect(PHOTO_THRESHOLDS).toEqual({
      minSharpness: 0.08,
      maxDarkP95: 90,
      maxClipped: 0.5,
      minContrast: 50,
      maxGlareShare: 0.05,
    });
  });

  it("stays well inside its time budget on a 1024 px photo", () => {
    const width = 1024;
    const height = 768;
    const rand = mulberry32(9);
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const v = 200 + Math.floor(rand() * 30);
      data.set([v, v, v, 255], i * 4);
    }
    const photo: Pixels = { data, width, height };
    checkPhoto(photo, null, "none");
    const times: number[] = [];
    for (let i = 0; i < 7; i++) {
      const t = performance.now();
      checkPhoto(photo, null, "none");
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    // The budget is 40 ms on a phone; this only catches an algorithmic regression on a CI runner.
    expect(times[3]!).toBeLessThan(150);
  });
});
