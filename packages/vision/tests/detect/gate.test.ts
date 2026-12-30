import { describe, expect, it } from "vitest";
import type { Detection } from "../../src/detect/detect-quad";
import {
  AGREE_IOU,
  CROP_MARGIN,
  gateDetections,
  MODEL_MIN_SCORE,
  quadFromCorners,
  type ModelCorners,
} from "../../src/detect/gate";
import { growQuad, isConvex, type Quad } from "../../src/geometry";
import { quadIoU } from "../../src/stabilise/quad-iou";
import { createStabiliser, HIDE_AFTER_MS } from "../../src/stabilise/stabiliser";

const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const classical = (quad: Quad | null, level: Detection["level"] = "suggest"): Detection => ({
  quad,
  confidence: 0.9,
  level: quad ? level : "none",
});
const model = (quad: Quad, score = 0.999): ModelCorners => ({ quad, score });

const paper = rect(0.2, 0.1, 0.8, 0.9);
const outline = growQuad(paper, CROP_MARGIN);

describe("gateDetections", () => {
  it("keeps the classical detection, with the margin, when there is no model answer", () => {
    const found = classical(paper, "apply");
    expect(gateDetections(found, null)).toEqual({
      ...found,
      quad: outline,
      detector: "classical",
    });
    expect(gateDetections(null, null)).toEqual({
      quad: null,
      confidence: 0,
      level: "none",
      detector: "classical",
    });
  });

  it("applies the model's quad when the two agree", () => {
    const own = rect(0.21, 0.1, 0.8, 0.9);
    const gated = gateDetections(classical(paper), model(own));
    expect(gated.quad).toEqual(growQuad(own, CROP_MARGIN));
    expect(gated.level).toBe("apply");
    expect(gated.detector).toBe("model");
    expect(gated.confidence).toBeCloseTo(quadIoU(own, paper));
  });

  it("only suggests the model's quad when the classical one disagrees or is missing", () => {
    // The hand-held case: the classical outline takes in the hand and the background.
    const huge = rect(0, 0, 1, 1);
    expect(gateDetections(classical(huge, "apply"), model(paper))).toMatchObject({
      quad: outline,
      level: "suggest",
    });
    expect(gateDetections(classical(null), model(paper))).toMatchObject({
      quad: outline,
      level: "suggest",
      confidence: 0,
    });
  });

  it("moves each side out by the margin, never past the frame, and agrees on the edges as found", () => {
    // A 0.6 x 0.8 receipt: 2% of its width at the sides, of its height at the top and bottom.
    const found = model(paper);
    const { quad, confidence } = gateDetections(classical(paper), found);
    expect(quad![0].x).toBeCloseTo(0.2 - 0.6 * CROP_MARGIN);
    expect(quad![0].y).toBeCloseTo(0.1 - 0.8 * CROP_MARGIN);
    expect(quad![2].x).toBeCloseTo(0.8 + 0.6 * CROP_MARGIN);
    expect(quad![2].y).toBeCloseTo(0.9 + 0.8 * CROP_MARGIN);
    expect(confidence).toBe(1);
    // Finding the same edges again gives the same outline.
    expect(gateDetections(classical(paper), found).quad).toEqual(quad);
    expect(gateDetections(null, model(rect(0, 0.005, 0.9, 1))).quad).toEqual([
      { x: 0, y: 0 },
      { x: expect.closeTo(0.918), y: 0 },
      { x: expect.closeTo(0.918), y: 1 },
      { x: 0, y: 1 },
    ]);
  });

  it("keeps the edges as found where the margin would fold the outline at the photo's edge", () => {
    const quad: Quad = [
      { x: 0.3, y: 0.5 },
      { x: 0.998, y: 0.2 },
      { x: 1, y: 0.5 },
      { x: 0.998, y: 0.8 },
    ];
    expect(isConvex(quad)).toBe(true);
    expect(isConvex(growQuad(quad, CROP_MARGIN))).toBe(false);
    expect(gateDetections(null, model(quad)).quad).toEqual(quad);
    expect(gateDetections(classical(quad), null).quad).toEqual(quad);
  });

  it("never grows an outline to the whole photo", () => {
    const nearlyAll = rect(0.01, 0.01, 0.99, 0.99);
    expect(gateDetections(null, model(nearlyAll)).quad).toEqual(nearlyAll);
    expect(gateDetections(classical(nearlyAll), null).quad).toEqual(nearlyAll);
  });

  it("draws the line at AGREE_IOU", () => {
    // Shrinking a unit-height rectangle's width to w gives IoU w against the original.
    const wide = rect(0, 0, 1, 0.5);
    const at = rect(0, 0, AGREE_IOU, 0.5);
    const under = rect(0, 0, AGREE_IOU - 0.01, 0.5);
    expect(gateDetections(classical(wide), model(at)).level).toBe("apply");
    expect(gateDetections(classical(wide), model(under)).level).toBe("suggest");
  });

  it("shows no outline, never the classical one, when the model's answer is no use", () => {
    // The hand-held case: the classical outline takes in the hand and the background.
    const huge = classical(rect(0, 0, 1, 1), "apply");
    const bowtie: Quad = [paper[0], paper[2], paper[1], paper[3]];
    const nothing = { quad: null, confidence: 0, level: "none", detector: "model" };
    for (const answer of [
      model(paper, MODEL_MIN_SCORE - 0.01),
      model(bowtie),
      model(rect(0.4, 0.4, 0.5, 0.5)),
    ]) {
      expect(gateDetections(huge, answer)).toEqual(nothing);
    }
    expect(gateDetections(null, model(bowtie))).toEqual(nothing);
  });

  it("shows no outline when a loaded model gave no answer, and the classical one before it loads", () => {
    const found = classical(paper, "apply");
    expect(gateDetections(found, null, { loaded: true })).toEqual({
      quad: null,
      confidence: 0,
      level: "none",
      detector: "model",
    });
    expect(gateDetections(found, null, { loaded: false })).toEqual({
      ...found,
      quad: outline,
      detector: "classical",
    });
  });
});

describe("quadFromCorners", () => {
  it("keeps a model's top-left, top-right, bottom-right, bottom-left order", () => {
    expect(quadFromCorners([0.2, 0.1, 0.8, 0.1, 0.8, 0.9, 0.2, 0.9])).toEqual(paper);
  });

  it("starts at the top-left and runs clockwise whatever corner the model starts at", () => {
    // A receipt turned a quarter: the model calls the image's top-right corner its top-left.
    const turned = [0.8, 0.1, 0.8, 0.9, 0.2, 0.9, 0.2, 0.1];
    expect(quadFromCorners(turned)).toEqual(paper);
    const anticlockwise = [0.2, 0.1, 0.2, 0.9, 0.8, 0.9, 0.8, 0.1];
    expect(quadFromCorners(anticlockwise)).toEqual(paper);
  });

  it("clamps corners to the frame", () => {
    expect(quadFromCorners([-0.05, -0.02, 1.03, 0, 1, 1.2, 0, 1])).toEqual(rect(0, 0, 1, 1));
  });
});

describe("gateDetections with the stabiliser", () => {
  it("holds the last model outline through the miss grace, then hides it, never showing the classical one", () => {
    const s = createStabiliser({ width: 1000, height: 1000 });
    const huge = classical(rect(0, 0, 1, 1), "apply");
    const step = 1000 / 6;
    let t = 0;
    for (let i = 0; i < 6; i++, t += step) s.push(gateDetections(huge, model(paper)), t);
    const lastGood = t - step;
    // Motion blur: the model is unsure, the classical detector finds the hand and the background.
    const unsureFrom = t;
    let shown = s.push(gateDetections(huge, model(paper, 0.2)), t);
    while (shown.quad && t - unsureFrom < HIDE_AFTER_MS + 2 * step) {
      expect(quadIoU(shown.quad, outline)).toBeGreaterThan(0.95);
      t += step;
      shown = s.push(gateDetections(huge, model(paper, 0.2)), t);
    }
    expect(shown.quad).toBeNull();
    expect(t - lastGood).toBeGreaterThanOrEqual(HIDE_AFTER_MS);
  });
});
