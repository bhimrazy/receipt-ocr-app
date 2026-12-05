import type { Quad } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { reconcileDetection } from "@/lib/capture/edit-state";

const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const live = rect(0.2, 0.1, 0.8, 0.9);
const near = rect(0.21, 0.11, 0.79, 0.9);
const far = rect(0.05, 0.05, 0.5, 0.5);
const W = 1000;
const H = 1000;

describe("reconcileDetection", () => {
  it("leaves photos that did not come from the camera alone", () => {
    const refined = { quad: near, level: "apply" as const };
    expect(reconcileDetection(refined, undefined, W, H)).toBe(refined);
  });

  it("caps a photo taken with no outline showing at suggest", () => {
    expect(reconcileDetection({ quad: near, level: "apply" }, null, W, H)).toEqual({
      quad: near,
      level: "suggest",
    });
    expect(reconcileDetection({ quad: null, level: "none" }, null, W, H)).toEqual({
      quad: null,
      level: "none",
    });
  });

  it("refines a sure outline when the photo agrees with it", () => {
    expect(
      reconcileDetection({ quad: near, level: "suggest" }, { quad: live, sure: true }, W, H),
    ).toEqual({ quad: near, level: "apply" });
  });

  it("keeps a sure live outline when the photo finds nothing, but only suggests it if it disagrees", () => {
    const sure = { quad: live, sure: true };
    expect(reconcileDetection({ quad: null, level: "none" }, sure, W, H)).toEqual({
      quad: live,
      level: "apply",
    });
    expect(reconcileDetection({ quad: far, level: "apply" }, sure, W, H)).toEqual({
      quad: live,
      level: "suggest",
    });
  });

  it("never starts a crop applied from an outline that was not sure", () => {
    const unsure = { quad: live, sure: false };
    expect(reconcileDetection({ quad: near, level: "apply" }, unsure, W, H)).toEqual({
      quad: near,
      level: "suggest",
    });
    expect(reconcileDetection({ quad: far, level: "apply" }, unsure, W, H)).toEqual({
      quad: live,
      level: "suggest",
    });
  });
});
