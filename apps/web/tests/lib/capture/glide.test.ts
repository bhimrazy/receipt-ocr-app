import type { Quad } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { ease, lerpQuad } from "@/lib/capture/glide";

const a: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];
const b: Quad = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
];

describe("glide", () => {
  it("eases from 0 to 1, front-loaded and monotonic", () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeGreaterThan(0.5);
    let last = 0;
    for (let x = 0.05; x <= 1; x += 0.05) {
      expect(ease(x)).toBeGreaterThanOrEqual(last);
      last = ease(x);
    }
  });

  it("moves every corner by the same fraction", () => {
    expect(lerpQuad(a, b, 0)).toEqual(a);
    expect(lerpQuad(a, b, 1)).toEqual(b);
    expect(lerpQuad(a, b, 0.5)[0]).toEqual({ x: 0.1, y: 0.1 });
  });
});
