import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { receiptsToCsv } from "@/lib/csv";
import { checkedReceipt, heroCsvColumns, heroCsvRows, heroReceipt } from "@/lib/landing-examples";
import { SAMPLE } from "@/lib/receipt-to-csv/view";

describe("hero example", () => {
  it("is the sample photo, and its parts add up to the total printed on it", async () => {
    const pixels = (src: string) =>
      sharp(path.join(import.meta.dirname, "../../public", src))
        .removeAlpha()
        .raw()
        .toBuffer();
    expect((await pixels(heroReceipt.photo.src)).equals(await pixels(SAMPLE.src))).toBe(true);
    expect(heroReceipt.lines.map((line) => line.price)).toEqual([
      "$22.00",
      "$29.50",
      "$18.00",
      "$8.50",
    ]);
    expect(heroReceipt).toMatchObject({ tax: "$6.82", tip: "$15.60", total: "$100.42" });
  });

  it("shows real Receipts CSV columns, in export order, and the receipt as its first row", () => {
    const header = receiptsToCsv([]).trim().split(",");
    const positions = heroCsvColumns.map((column) => header.indexOf(column));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(heroCsvRows[0]).toEqual(["Blue Door Bistro", "2026-10-21", "USD", "6.82", "100.42"]);
    expect(heroCsvRows.map((row) => row.length)).toEqual(
      heroCsvRows.map(() => heroCsvColumns.length),
    );
  });
});

describe("Needs review example", () => {
  it("is flagged by the app's own check, for the mismatch alone, with its sentence", () => {
    expect(checkedReceipt.reasons).toEqual(["totals_mismatch"]);
    expect(checkedReceipt.headline).toBe("Amounts don't add up");
    expect(checkedReceipt.checks).toEqual([
      "The amounts add up to $23.60, but the total says $26.30. Rounding can explain a small gap; otherwise check the numbers against the photo.",
    ]);
  });

  it("prints line totals that match quantity times price", () => {
    for (const line of checkedReceipt.lines) {
      expect(Number(line.price)).toBeCloseTo(line.quantity * Number(line.unitPrice), 2);
    }
  });
});
