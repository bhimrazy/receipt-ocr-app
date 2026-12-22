import type { Detection, Quad } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { overlap, polygonToQuad, summarise, sweep, type Scored } from "../../bench/corner-score";

const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

describe("overlap", () => {
  it("scores IoU and how much of the truth the outline keeps", () => {
    const truth = rect(0.2, 0.2, 0.8, 0.8);
    expect(overlap(truth, truth)).toEqual({ iou: 1, contain: 1 });
    const half = overlap(truth, rect(0.2, 0.2, 0.5, 0.8));
    expect(half.iou).toBeCloseTo(0.5, 2);
    expect(half.contain).toBeCloseTo(0.5, 2);
    expect(overlap(truth, null)).toEqual({ iou: 0, contain: 0 });
  });
});

describe("polygonToQuad", () => {
  it("returns a quad around a polygon with a cut corner", () => {
    const poly = [
      { x: 0.2, y: 0.2 },
      { x: 0.7, y: 0.2 },
      { x: 0.8, y: 0.3 },
      { x: 0.8, y: 0.8 },
      { x: 0.2, y: 0.8 },
    ];
    const quad = polygonToQuad(poly)!;
    expect(quad).toHaveLength(4);
    expect(overlap(quad, rect(0.2, 0.2, 0.8, 0.8)).iou).toBeGreaterThan(0.98);
  });

  it("gives nothing for fewer than four hull points", () => {
    expect(
      polygonToQuad([
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
      ]),
    ).toBeNull();
  });
});

const row = (
  classicalIou: number,
  modelIou: number,
  agreement: number,
  level: Detection["level"],
) =>
  ({
    id: "x",
    tags: [],
    classical: {
      detection: { quad: null, confidence: 0, level: "suggest" },
      iou: classicalIou,
      contain: 1,
      ms: 1,
    },
    model: { quad: rect(0, 0, 1, 1), score: 1, iou: modelIou, contain: 1, ms: 1 },
    gate: { quad: null, level, iou: modelIou, contain: level === "apply" ? 0.95 : 1 },
    agreement,
  }) satisfies Scored;

describe("summarise and sweep", () => {
  const rows = [
    row(0.5, 0.95, 0.95, "apply"),
    row(0.95, 0.85, 0.92, "apply"),
    row(0.3, 0.6, 0.4, "suggest"),
  ];

  it("counts precise and harmful outlines and what the gate applies", () => {
    const s = summarise(rows);
    expect(s.precise).toEqual({ classical: 1, model: 1 });
    expect(s.harmful).toEqual({ classical: 2, model: 1 });
    expect(s.gateApply).toMatchObject({ n: 2, precise: 1, harmful: 0, lowContain: 2 });
    expect(s.gateApply.lowestIou).toBeCloseTo(0.85);
  });

  it("re-counts the gate at other thresholds", () => {
    expect(sweep(rows, [0.9, 0.94])).toEqual([
      { t: 0.9, pass: 2, precise: 1, harmful: 0 },
      { t: 0.94, pass: 1, precise: 1, harmful: 0 },
    ]);
  });
});
