import { describe, expect, it } from "vitest";
import { qualityScene } from "../../bench/quality-scenes";
import { mulberry32 } from "../../bench/rng";
import { toLuma } from "../../src/quality/luma";
import { quadMask } from "../../src/quality/mask";
import { sharpness } from "../../src/quality/sharpness";

function score(damage: Parameters<typeof qualityScene>[0], seed = 3) {
  const scene = qualityScene(damage, seed);
  const grey = toLuma(scene.pixels);
  return sharpness(grey, quadMask(scene.truth.quad, grey.width, grey.height));
}

describe("sharpness", () => {
  it("falls steadily with defocus", () => {
    const scores = [0, 1, 2, 4].map((defocus) => score({ defocus }).score);
    for (let i = 1; i < scores.length; i++) expect(scores[i]!).toBeLessThan(scores[i - 1]!);
    expect(scores[0]! / scores[3]!).toBeGreaterThan(10);
  });

  it("falls with motion blur", () => {
    expect(score({ motion: 6 }).score).toBeLessThan(score({}).score / 5);
  });

  it("finds no text on blank paper with noise", () => {
    const width = 256;
    const height = 256;
    const rand = mulberry32(5);
    const data = new Uint8Array(width * height).map(() => 230 + Math.floor(rand() * 3));
    const mask = new Uint8Array(width * height).fill(1);
    const s = sharpness({ data, width, height }, mask);
    expect(s.tiles).toBeGreaterThan(0);
    expect(s.textTiles).toBe(0);
  });

  it("does not read the paper's edge or the table behind it", () => {
    const dark = score({ table: [30, 25, 20] }).score;
    const light = score({ table: [200, 195, 185] }).score;
    expect(Math.abs(dark - light) / dark).toBeLessThan(0.1);
  });

  it("skips tiles that are mostly outside the mask", () => {
    const width = 64;
    const height = 64;
    const data = new Uint8Array(width * height).map((_, i) => (i % 2 ? 0 : 255));
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) mask.fill(1, y * width, y * width + 8);
    expect(sharpness({ data, width, height }, mask).tiles).toBe(0);
  });
});
