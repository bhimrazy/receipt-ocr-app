import { gateDetections, type Quad } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import {
  adjustState,
  adjustTools,
  foundAnnouncement,
  guessOf,
  isUncropped,
  keptCrop,
  tookGuess,
} from "@/lib/capture/adjust-state";
import { cropInfo } from "@/lib/capture/crop-outcome";
import {
  editFromDetection,
  type EditState,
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
const unsure = editFromDetection({ quad, level: "suggest", detector: "model" }, null);
const nothing = editFromDetection({ quad: null, level: "none" }, null);
const settled = (edit: EditState): EditState => ({ ...edit, settled: true });

describe("isUncropped", () => {
  it("is true for a photo that starts whole, whether its edges were unsure or not found", () => {
    expect(isUncropped(unsure)).toBe(true);
    expect(isUncropped(nothing)).toBe(true);
  });

  it("is false once the user has settled the crop, or it is no longer the whole photo", () => {
    expect(isUncropped(settled(unsure))).toBe(false);
    expect(isUncropped(resetToDetected(unsure))).toBe(false);
    expect(isUncropped(moveCorner(nothing, 0, { x: 0.2, y: 0.2 }))).toBe(false);
  });

  it("is false for a cropped photo, and for one the user made whole", () => {
    expect(isUncropped(onOutline)).toBe(false);
    expect(isUncropped(fullImage(onOutline))).toBe(false);
  });
});

describe("guessOf and tookGuess", () => {
  it("offers the unsure outline, turned with the photo, until the crop is settled or moved", () => {
    expect(guessOf(unsure)).toEqual(quad);
    const turned = rotateClockwise(unsure);
    expect(guessOf(turned)).toEqual(turned.detected);
    expect(guessOf(settled(unsure))).toBeNull();
    expect(guessOf(moveCorner(unsure, 0, { x: 0.2, y: 0.2 }))).toBeNull();
  });

  it("draws the outline that Use this crop and the Crop step then use, margin included", () => {
    const score = { score: 1, quad };
    const found = gateDetections({ quad: null, confidence: 0, level: "none" }, score);
    const edit = editFromDetection(found, null);
    const guess = guessOf(edit);
    expect(guess).toEqual(found.quad);
    expect(guess).not.toEqual(quad);
    expect(resetToDetected(edit).quad).toEqual(guess);
  });

  it("offers nothing for a sure crop or a photo with no outline", () => {
    expect(guessOf(onOutline)).toBeNull();
    expect(guessOf(nothing)).toBeNull();
  });

  it("can go back only from an unsure outline the user took", () => {
    expect(tookGuess(settled(resetToDetected(unsure)))).toBe(true);
    expect(tookGuess(settled(unsure))).toBe(false);
    expect(tookGuess(settled(onOutline))).toBe(false);
  });

  it("keeps an untouched draft as the whole photo it is, and any frame the user settled", () => {
    const draft = resetToDetected(unsure);
    expect(keptCrop(draft)).toEqual(unsure);
    expect(keptCrop(settled(draft))).toEqual(settled(draft));
    expect(keptCrop(settled(unsure))).toEqual(settled(unsure));
    expect(keptCrop(onOutline)).toBe(onOutline);
  });
});

describe("adjustState and adjustTools", () => {
  it("finding: nothing acts", () => {
    expect(adjustState(null)).toBe("finding");
    expect(adjustTools(null)).toEqual({ rotate: false, autoCrop: false, fullImage: false });
  });

  it("on the outline: Whole photo acts, Auto crop does not", () => {
    expect(adjustState(onOutline)).toBe("on-outline");
    expect(adjustTools(onOutline)).toEqual({ rotate: true, autoCrop: false, fullImage: true });
  });

  it("a draft on an unsure outline says so until the user settles it", () => {
    const draft = resetToDetected(unsure);
    expect(adjustState(draft)).toBe("unsure-outline");
    expect(adjustTools(draft)).toEqual({ rotate: true, autoCrop: false, fullImage: true });
    expect(adjustState(settled(draft))).toBe("on-outline");
  });

  it("the whole photo by choice offers Auto crop", () => {
    expect(adjustState(settled(fullImage(onOutline)))).toBe("full-kept");
    expect(adjustState(settled(unsure))).toBe("full-kept");
    expect(adjustTools(unsure)).toEqual({ rotate: true, autoCrop: true, fullImage: false });
  });

  it("a hand-moved crop offers both Auto crop and Whole photo", () => {
    const moved = moveCorner(onOutline, 0, { x: 0.2, y: 0.2 });
    expect(adjustState(moved)).toBe("adjusted");
    expect(adjustTools(moved)).toEqual({ rotate: true, autoCrop: true, fullImage: true });
    expect(adjustState(resetToDetected(moved))).toBe("on-outline");
  });

  it("nothing found: no Auto crop, and Whole photo only once moved", () => {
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
    const edit = editFromDetection(found, null);
    expect(adjustState(edit)).toBe("full-kept");
    expect(isUncropped(edit)).toBe(true);
    expect(adjustTools(edit)).toMatchObject({ autoCrop: true, fullImage: false });
    expect(foundAnnouncement(edit)).toBe(
      "Not sure of the receipt's edges. The whole photo is kept.",
    );
    expect(cropInfo(edit, { seen: true })).toMatchObject({ outcome: "full_image", start: "full" });
  });

  it("says what the edit started on", () => {
    expect(foundAnnouncement(onOutline)).toBe("Receipt found and cropped. Check the edges.");
    expect(foundAnnouncement(unsure)).toBe(
      "Not sure of the receipt's edges. The whole photo is kept.",
    );
    expect(foundAnnouncement(nothing)).toBe("Couldn't find the receipt's edges.");
  });
});
