import { readFileSync } from "node:fs";
import path from "node:path";
import type { ItemRow } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { blockAt, SEGMENT_LABELS } from "../segment-labels";
import { scoreFixture, similarity, summarise } from "../segment-score";

const item = (name: string, amount: string | null): ItemRow => ({
  name,
  amount,
  nameLines: [],
  priceLine: null,
  detailLines: [],
  wrapped: false,
});

describe("blockAt", () => {
  it("cuts on the line's centre", () => {
    const cuts = { items: 100, totals: 200, footer: 300 };
    expect([50, 100, 199, 200, 300].map((y) => blockAt(cuts, y))).toEqual([
      "header",
      "items",
      "items",
      "totals",
      "footer",
    ]);
  });

  it("labels every recorded fixture", () => {
    const dir = path.join(import.meta.dirname, "..", "ocr-lines");
    const names = ["synthetic.json", "real.json"].flatMap((f) =>
      Object.keys(JSON.parse(readFileSync(path.join(dir, f), "utf8"))),
    );
    expect(names.filter((n) => !SEGMENT_LABELS[n])).toEqual([]);
  });
});

describe("similarity", () => {
  it("ignores case, spaces and punctuation", () => {
    expect(similarity("MULNAENGMYO N", "Mulnaengmyon")).toBe(1);
    expect(similarity("0ZUJSKO LIHUN", "Ozujsko limun")).toBeCloseTo(10 / 12);
    expect(similarity("", "")).toBe(1);
  });
});

describe("scoreFixture", () => {
  it("counts wrong lines per block and matches items one to one", () => {
    const score = scoreFixture(
      ["header", "items", "items", "totals"],
      ["header", "items", "totals", "totals"],
      [item("Tea", "2.00"), item("Tea", "2.00"), item("Free Water", null)],
      [
        { name: "Tea", totalPrice: 2 },
        { name: "Free water", totalPrice: 0 },
      ],
    );
    expect(score).toMatchObject({
      lines: 4,
      linesRight: 3,
      wrong: [{ index: 2, want: "items", got: "totals" }],
      itemsPredicted: 3,
      itemsTruth: 2,
      priceMatched: 1,
      nameMatched: 2,
    });
    expect(score.blocks.items).toEqual({ right: 1, truth: 2, predicted: 1 });
    expect(score.blocks.totals).toEqual({ right: 1, truth: 1, predicted: 2 });
  });
});

describe("summarise", () => {
  it("adds fixtures up and reports item F1", () => {
    const right = scoreFixture(
      ["items"],
      ["items"],
      [item("Tea", "2.00")],
      [{ name: "Tea", totalPrice: 2 }],
    );
    const off = scoreFixture(
      ["items", "footer"],
      ["items", "totals"],
      [],
      [{ name: "Cake", totalPrice: 3 }],
    );
    const s = summarise([right, off]);
    expect(s).toMatchObject({
      fixtures: 2,
      allRight: 1,
      atMostOneWrong: 2,
      lines: 3,
      linesRight: 2,
    });
    expect(s.priceF1).toBeCloseTo(2 / 3);
    expect(s.blocks.footer).toEqual({ right: 0, truth: 1, predicted: 0 });
  });
});
