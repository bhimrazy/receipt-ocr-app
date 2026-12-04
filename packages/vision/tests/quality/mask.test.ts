import { describe, expect, it } from "vitest";
import type { Quad } from "../../src/geometry";
import { quadMask } from "../../src/quality/mask";

const FULL: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];
const sum = (m: Uint8Array) => m.reduce((s, v) => s + v, 0);

describe("quadMask", () => {
  it("covers every pixel for the full frame with no inset", () => {
    expect(sum(quadMask(FULL, 40, 30, 0))).toBe(1200);
  });

  it("shrinks by the inset on each side", () => {
    const m = quadMask(FULL, 100, 100, 0.1);
    expect(sum(m)).toBeCloseTo(80 * 80, -2);
    expect(m[0]).toBe(0);
    expect(m[50 * 100 + 50]).toBe(1);
  });

  it("matches a half-plane test on a turned quad", () => {
    const quad: Quad = [
      { x: 0.5, y: 0.05 },
      { x: 0.95, y: 0.5 },
      { x: 0.5, y: 0.95 },
      { x: 0.05, y: 0.5 },
    ];
    const size = 200;
    const m = quadMask(quad, size, size, 0);
    let wrong = 0;
    for (let i = 0; i < 2000; i++) {
      const x = Math.floor(((i * 7919) % 1000) / 5);
      const y = Math.floor(((i * 104729) % 1000) / 5);
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const inside = Math.abs(nx - 0.5) + Math.abs(ny - 0.5) <= 0.45;
      if ((m[y * size + x] === 1) !== inside) wrong++;
    }
    expect(wrong).toBeLessThan(10);
  });

  it("gives an empty mask for a quad that is not convex", () => {
    const bowtie: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ];
    expect(sum(quadMask(bowtie, 20, 20))).toBe(0);
  });
});
