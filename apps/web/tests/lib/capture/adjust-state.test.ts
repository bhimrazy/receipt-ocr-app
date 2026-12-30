import type { Quad } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import {
  adjustState,
  adjustTools,
  foundAnnouncement,
  isUncropped,
  isUnsureCrop,
} from "@/lib/capture/adjust-state";
import {
  editFromDetection,
  fullImage,
  moveCorner,
  resetToDetected,
  rotateClockwise,
} from "@/lib/capture/edit-state";

const quad: Quad = [
  { x: 0.1, y: 0.1 },
  { x: 0.9, y: 0.1 },
  { x: 0.9, y: 0.9 },
  { x: 0.1, y: 0.9 },
];
const onOutline = editFromDetection({ quad, level: "apply", detector: "model" }, null);
const unsure = editFromDetection({ quad, level: "suggest", detector: "classical" }, null, {
  shown: true,
});
const nothing = editFromDetection({ quad: null, level: "none" }, null);

describe("isUncropped", () => {
  it("is true for a photo that starts whole, whether its edges were unsure or not found", () => {
    expect(isUncropped(unsure, false)).toBe(true);
    expect(isUncropped(nothing, false)).toBe(true);
  });

  it("is false once the user has settled the crop, or it is no longer the whole photo", () => {
    expect(isUncropped(unsure, true)).toBe(false);
    expect(isUncropped(resetToDetected(unsure), false)).toBe(false);
    expect(isUncropped(moveCorner(nothing, 0, { x: 0.2, y: 0.2 }), false)).toBe(false);
  });

  it("is false for a cropped photo, and for one the user made whole", () => {
    expect(isUncropped(onOutline, false)).toBe(false);
    expect(isUncropped(fullImage(onOutline), false)).toBe(false);
  });
});

describe("isUnsureCrop", () => {
  const suggested = editFromDetection({ quad, level: "suggest", detector: "model" }, null, {
    shown: true,
  });

  it("is true for a crop on an outline detection only suggested, turned or not", () => {
    expect(isUnsureCrop(suggested, false)).toBe(true);
    expect(isUnsureCrop(rotateClockwise(suggested), false)).toBe(true);
  });

  it("is false for a sure crop, and for a photo that starts whole", () => {
    expect(isUnsureCrop(onOutline, false)).toBe(false);
    expect(isUnsureCrop(unsure, false)).toBe(false);
  });

  it("is false once the user has settled or moved the crop", () => {
    expect(isUnsureCrop(suggested, true)).toBe(false);
    expect(isUnsureCrop(moveCorner(suggested, 0, { x: 0.2, y: 0.2 }), false)).toBe(false);
  });
});

describe("adjustState and adjustTools", () => {
  it("finding: nothing acts", () => {
    expect(adjustState(null)).toBe("finding");
    expect(adjustTools(null)).toEqual({ rotate: false, autoCrop: false, fullImage: false });
  });

  it("on the outline: Full image acts, Auto crop does not", () => {
    expect(adjustState(onOutline)).toBe("on-outline");
    expect(adjustTools(onOutline)).toEqual({ rotate: true, autoCrop: false, fullImage: true });
  });

  it("unsure and full: Auto crop acts, Full image does not", () => {
    expect(adjustState(unsure)).toBe("unsure-full");
    expect(adjustTools(unsure)).toEqual({ rotate: true, autoCrop: true, fullImage: false });
  });

  it("after Full image the hint changes from unsure to the user's own choice", () => {
    expect(adjustState(fullImage(onOutline), true)).toBe("full-kept");
    expect(adjustState(unsure, true)).toBe("full-kept");
  });

  it("a hand-moved crop offers both Auto crop and Full image", () => {
    const moved = moveCorner(onOutline, 0, { x: 0.2, y: 0.2 });
    expect(adjustState(moved)).toBe("adjusted");
    expect(adjustTools(moved)).toEqual({ rotate: true, autoCrop: true, fullImage: true });
    expect(adjustState(resetToDetected(moved))).toBe("on-outline");
  });

  it("nothing found: no Auto crop, and Full image only once moved", () => {
    expect(adjustState(nothing)).toBe("none-found");
    expect(adjustTools(nothing)).toEqual({ rotate: true, autoCrop: false, fullImage: false });
    const moved = moveCorner(nothing, 0, { x: 0.2, y: 0.2 });
    expect(adjustTools(moved).fullImage).toBe(true);
    expect(adjustTools(moved).autoCrop).toBe(false);
  });

  it("says what the edit started on", () => {
    expect(foundAnnouncement(onOutline)).toBe("Receipt found and cropped. Check the edges.");
    expect(foundAnnouncement(unsure)).toBe("Receipt edges unclear. Starting with the full image.");
    expect(foundAnnouncement(nothing)).toBe("Couldn't find the receipt's edges.");
  });
});
