import type { Quad } from "@receipt-ocr/vision";
import { describe, expect, it, vi } from "vitest";
import { startingDetection } from "@/lib/capture/edit-state";

const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const live = rect(0.2, 0.1, 0.8, 0.9);
const found = rect(0.25, 0.15, 0.75, 0.85);

describe("startingDetection", () => {
  it("leaves photos that did not come from the camera on the plain detection", () => {
    const detect = vi.fn(() => ({ quad: found, level: "apply" as const }));
    expect(startingDetection(undefined, detect)).toEqual({ quad: found, level: "apply" });
  });

  it("uses the live outline as it is, without detecting again", () => {
    const detect = vi.fn(() => ({ quad: found, level: "apply" as const }));
    expect(startingDetection({ quad: live, sure: true }, detect)).toEqual({
      quad: live,
      level: "apply",
    });
    expect(startingDetection({ quad: live, sure: false }, detect)).toEqual({
      quad: live,
      level: "suggest",
    });
    expect(detect).not.toHaveBeenCalled();
  });

  it("detects on the photo only when the viewfinder showed nothing, and never applies it", () => {
    expect(startingDetection(null, () => ({ quad: found, level: "apply" }))).toEqual({
      quad: found,
      level: "suggest",
    });
    expect(startingDetection(null, () => ({ quad: null, level: "none" }))).toEqual({
      quad: null,
      level: "none",
    });
  });
});
