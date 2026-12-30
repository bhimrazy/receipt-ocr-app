import { describe, expect, it } from "vitest";
import {
  benchResults,
  costBars,
  dollars,
  failureMap,
  fieldVsReceipt,
  percent,
  pipelineStrip,
  receiptAccuracy,
  receiptToRow,
  sampleSize,
  span,
} from "@/lib/content/guide-figures";
import { parseInline } from "@/lib/content/guide-text";
import { guidePages } from "@/lib/content/guides";
import type { GuideBlock, GuideFigureId } from "@/lib/content/types";

const guide = guidePages.find((page) => page.slug === "receipt-ocr")!;
const blocks = guide.sections.flatMap((section) => section.blocks);
const section = (id: string) => guide.sections.find((s) => s.id === id)!.blocks;
const table = (caption: string) => {
  const block = blocks.find((b) => b.kind === "table" && b.caption.startsWith(caption));
  if (block?.kind !== "table") throw new Error(`no table "${caption}"`);
  return block;
};
const code = (label: string) => {
  const block = blocks.find((b) => b.kind === "code" && b.label === label);
  if (block?.kind !== "code") throw new Error(`no code block ${label}`);
  return block.code;
};
const text = (b: GuideBlock) => (b.kind === "p" ? b.text : "");

describe("the receipt OCR guide's figures", () => {
  it("draws each figure once, and every figure has a caption and a text alternative", () => {
    const figures = [guide.leadFigure, ...blocks].filter(
      (b): b is Extract<GuideBlock, { kind: "figure" }> => b?.kind === "figure",
    );
    const ids: GuideFigureId[] = [
      "receipt-to-row",
      "pipeline-strip",
      "field-vs-receipt",
      "bench-results",
      "sample-size",
      "failure-map",
      "cost-bars",
    ];
    expect(figures.map((f) => f.figure).sort()).toEqual([...ids].sort());
    expect(guide.leadFigure?.figure).toBe("receipt-to-row");
    for (const figure of figures) {
      expect(figure.caption.length, figure.figure).toBeGreaterThan(20);
      expect(figure.alt.length, figure.figure).toBeGreaterThan(figure.title.length);
    }
  });

  it("the photo-to-row figure shows the worked example's receipt, text, fields and row", () => {
    const image = blocks.find((b) => b.kind === "image");
    expect(image?.kind === "image" && image.src).toBe(receiptToRow.photo.src);
    const ocr = code("receipt.txt").split("\n");
    for (const [start, end] of receiptToRow.lines) {
      expect(
        ocr.some((line) => line.startsWith(start) && line.endsWith(end)),
        `${start} … ${end}`,
      ).toBe(true);
    }
    const json = JSON.parse(code("extraction.json")) as Record<string, unknown>;
    for (const field of receiptToRow.fields) {
      expect(String(json[field.key]), field.key).toBe(field.value);
    }
    const [header = "", values = ""] = code("receipts.csv").split("\n");
    const csv = Object.fromEntries(header.split(",").map((h, i) => [h, values.split(",")[i]]));
    receiptToRow.row.columns.forEach((column, i) => {
      expect(Number(csv[column]) || csv[column], column).toEqual(
        Number(receiptToRow.row.values[i]) || receiptToRow.row.values[i],
      );
    });
    const checklist = blocks.find((b) => b.kind === "checklist");
    if (checklist?.kind !== "checklist") throw new Error("no step 5 checklist");
    expect(checklist.items).toHaveLength(receiptToRow.checks.length);
    const step5 = checklist.items
      .map((item) => `${item.check} ${item.numbers}`)
      .join(" ")
      .toLowerCase();
    for (const check of receiptToRow.checks) {
      expect(step5, check).toContain(check.replace(/^lines /, ""));
    }
  });

  it("the step strip names the steps of the step list", () => {
    const pipeline = section("how-it-works").find((b) => b.kind === "pipeline");
    expect(pipeline?.kind === "pipeline" && pipeline.steps.map((s) => s.name)).toEqual([
      ...pipelineStrip.steps,
    ]);
    expect(pipelineStrip.steps[pipelineStrip.ocrStep - 1]).toBe("Read");
  });

  it("the accuracy chart computes the accuracy table's numbers", () => {
    const rows = table("Share of receipts with every field correct").rows;
    expect(rows.map((row) => row[0])).toEqual(
      fieldVsReceipt.perField.map((p) => percent(p * 100, 0)),
    );
    fieldVsReceipt.perField.forEach((p, i) => {
      expect(fieldVsReceipt.marks.map((n) => percent(receiptAccuracy(p, n)))).toEqual(
        rows[i]?.slice(1),
      );
    });
    const title = [guide.leadFigure, ...blocks].find(
      (b) => b?.kind === "figure" && b.figure === "field-vs-receipt",
    );
    // The title and "In short" round the 66.8% the chart prints.
    const right = receiptAccuracy(fieldVsReceipt.highlight, fieldVsReceipt.maxFields);
    expect(Math.round(100 / (100 - right))).toBe(3);
    expect(title?.kind === "figure" && title.title).toBe(
      `At ${percent(fieldVsReceipt.highlight * 100, 0)} per field, one ${fieldVsReceipt.maxFields}-field receipt in three has a mistake`,
    );
    expect(guide.summary.map((point) => point.value)).toContain(`About ${percent(right, 0)}`);
  });

  it("the receipt-bench bars are the receipt-bench table", () => {
    const rows = table("receipt-bench results").rows;
    expect(rows).toHaveLength(benchResults.length);
    benchResults.forEach((bar, i) => {
      expect(span(bar.correct, (v) => percent(v))).toBe(rows[i]?.[1]);
      expect(`${span(bar.passedWrong, String)} receipts`).toBe(rows[i]?.[2]);
    });
    const best = span(benchResults[0]!.correct, (v) => percent(v, 0));
    expect(guide.summary.map((point) => point.value)).toContain(best);
    expect(text(section("how-accurate")[0]!)).toContain(best);
  });

  it("the sample-size ranges are Mindee's numbers", () => {
    const mindee = section("how-accurate")
      .map(text)
      .find((t) => t.includes("Mindee"))!;
    const { measured, small, large } = sampleSize;
    for (const fact of [
      `test ${small.receipts} receipts`,
      `measure ${measured}%`,
      `between ${percent(small.low)} and ${percent(small.high)}`,
      `${large.receipts.toLocaleString("en-US")} receipts to get within about ${large.within} points`,
    ]) {
      expect(mindee).toContain(fact);
    }
  });

  it("the failure map follows the section's paragraphs, in order", () => {
    const leads = section("why-receipts-are-hard").flatMap((b) => {
      const first = parseInline(text(b))[0];
      return first?.kind === "bold" ? [first.text.replace(/\.$/, "")] : [];
    });
    expect(failureMap.map((item) => item.title)).toEqual(leads);
  });

  it("the cost bars are the cost table's list prices", () => {
    const rows = table("List prices for 1,000").rows;
    expect(rows).toHaveLength(costBars.length);
    costBars.forEach((bar, i) => {
      expect(rows[i]?.[0].startsWith(bar.row), bar.label).toBe(true);
      expect(rows[i]?.[1].startsWith(span(bar.price, dollars)), bar.label).toBe(true);
    });
    const prices = costBars.flatMap((bar) => bar.price);
    expect(Math.max(...prices)).toBeLessThanOrEqual(100);
    expect(guide.summary.map((point) => point.value)).toContain(
      span([Math.min(...prices), Math.max(...prices)], dollars),
    );
  });
});
