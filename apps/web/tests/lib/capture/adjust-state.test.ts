import { gateDetections, type Quad } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { adjustState, adjustTools, foundAnnouncement } from "@/lib/capture/adjust-state";
import { cropInfo } from "@/lib/capture/crop-outcome";
import {
  editFromDetection,
  fullImage,
  moveCorner,
  resetToDetected,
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
const unsureOutline = editFromDetection({ quad, level: "suggest", detector: "model" }, null, {
  shown: true,
});
const nothing = editFromDetection({ quad: null, level: "none" }, null);

describe("adjustState and adjustTools", () => {
  it("finding: nothing acts", () => {
    expect(adjustState(null)).toBe("finding");
    expect(adjustTools(null)).toEqual({ rotate: false, autoCrop: false, fullImage: false });
  });

  it("on the outline: Full image acts, Auto crop does not", () => {
    expect(adjustState(onOutline)).toBe("on-outline");
    expect(adjustTools(onOutline)).toEqual({ rotate: true, autoCrop: false, fullImage: true });
  });

  it("cropped to an outline we are less sure of: said on screen and to a screen reader", () => {
    expect(adjustState(unsureOutline)).toBe("unsure-outline");
    expect(adjustTools(unsureOutline)).toEqual(adjustTools(onOutline));
    expect(foundAnnouncement(unsureOutline)).toBe(
      "Receipt cropped, but we're less sure of the edges. Check them before you continue.",
    );
    const moved = moveCorner(unsureOutline, 0, { x: 0.2, y: 0.2 });
    expect(adjustState(moved)).toBe("adjusted");
    expect(adjustState(resetToDetected(moved))).toBe("unsure-outline");
    // Auto crop on a photo that started whole for the same reason.
    expect(adjustState(resetToDetected(unsure), true)).toBe("unsure-outline");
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

  it("a receipt that nearly fills the photo and starts whole is called whole everywhere", () => {
    const [near, far] = [0.01, 0.99];
    const page: Quad = [
      { x: near, y: near },
      { x: far, y: near },
      { x: far, y: far },
      { x: near, y: far },
    ];
    const found = gateDetections({ quad: page, confidence: 0.6, level: "suggest" }, null);
    const edit = editFromDetection(found, null, { shown: true });
    expect(adjustState(edit)).toBe("unsure-full");
    expect(adjustTools(edit)).toMatchObject({ autoCrop: true, fullImage: false });
    expect(foundAnnouncement(edit)).toBe("Receipt edges unclear. Starting with the full image.");
    expect(cropInfo(edit, { seen: true })).toMatchObject({ outcome: "full_image", start: "full" });
  });

  it("says what the edit started on", () => {
    expect(foundAnnouncement(onOutline)).toBe("Receipt found and cropped. Check the edges.");
    expect(foundAnnouncement(unsure)).toBe("Receipt edges unclear. Starting with the full image.");
    expect(foundAnnouncement(nothing)).toBe("Couldn't find the receipt's edges.");
  });
});
