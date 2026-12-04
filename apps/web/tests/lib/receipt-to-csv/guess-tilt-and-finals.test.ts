import { describe, expect, it } from "vitest";
import { amountsIn } from "@/lib/receipt-to-csv/amount";
import { guessFields, type GuessLine } from "@/lib/receipt-to-csv/guess";

const today = new Date("2026-12-04T10:00:00Z");

type Cell = string | [string, string];

/**
 * Each row turned `angleOf(rowIndex)` degrees: about the page origin when the angle is the same for
 * every row (a tilted photo), about the row's own left edge when it varies (a keystone).
 */
function page(rows: Cell[], angleOf: (row: number) => number, conf = 0.95): GuessLine[] {
  const uniform = rows.every((_, r) => angleOf(r) === angleOf(0));
  return rows.flatMap((row, r) => {
    const deg = angleOf(r);
    const cos = Math.cos((deg * Math.PI) / 180);
    const sin = Math.sin((deg * Math.PI) / 180);
    const y = 40 + r * 30;
    const box = (text: string, x: number): GuessLine => {
      const w = text.length * 10;
      const at = (dx: number, dy: number) =>
        uniform
          ? { x: (x + dx) * cos - (y + dy) * sin, y: (x + dx) * sin + (y + dy) * cos }
          : { x: 10 + (x - 10 + dx) * cos - dy * sin, y: y + (x - 10 + dx) * sin + dy * cos };
      return { text, conf, box: [at(0, 0), at(w, 0), at(w, 20), at(0, 20)] };
    };
    return typeof row === "string" ? [box(row, 10)] : [box(row[0], 10), box(row[1], 400)];
  });
}

const totals: Cell[] = [
  ["Subtotal", "100.00"],
  ["Tax", "13.00"],
  ["TOTAL", "113.00"],
];
const guess = (rows: Cell[], angleOf: (row: number) => number = () => 0) =>
  guessFields(page(rows, angleOf), { today });

describe("a block of totals with few wide lines", () => {
  it.each([3, -3, 5, -5])("is read at %i degrees", (deg) => {
    const g = guess(totals, () => deg);
    expect(g.total?.value).toBe("113.00");
    expect(g.tax?.value).toBe("13.00");
  });

  it.each([21, 25, -25])("returns no total and no tax at %i degrees", (deg) => {
    const g = guess(["ACME STORE", ...totals], () => deg);
    expect(g.total).toBeNull();
    expect(g.tax).toBeNull();
  });

  it("reads a keystone, where the angle changes from the top to the bottom", () => {
    const items = Array.from({ length: 30 }, (_, i): Cell => [
      `Item number ${i + 1} large`,
      "3.00",
    ]);
    const rows: Cell[] = ["ACME STORE", ...items, ["Subtotal", "100.00"], ...totals.slice(1)];
    const g = guess(rows, (r) => -4 + (8 * r) / (rows.length - 1));
    expect(g.total?.value).toBe("113.00");
    expect(g.tax?.value).toBe("13.00");
  });
});

describe("a final amount the total label filter drops", () => {
  const base: Cell[] = ["ACME STORE", ["Subtotal", "95.00"], ["TOTAL", "100.00"]];

  it.each([
    ["Total incl. Service", "110.00"],
    ["Total with Tip", "115.00"],
    ["To Pay", "113.00"],
    ["Payable", "113.00"],
    ["Gross", "120.00"],
  ])("leaves the total empty when %s prints %s and nothing adds up", (label, amount) => {
    expect(guess([...base, [label, amount]]).total).toBeNull();
  });

  it("keeps TOTAL when a balance due after a deposit is smaller", () => {
    expect(guess([...base, ["Balance Due", "40.00"]]).total?.value).toBe("100.00");
  });
});

describe("three decimals with no currency code", () => {
  it("reads 0.750 and 6.450 as three-decimal amounts", () => {
    const g = guess([
      "ACME CAFE",
      ["Tea", "0.750"],
      ["Cake", "2.500"],
      ["Rice", "3.200"],
      ["TOTAL", "6.450"],
    ]);
    expect(g.total?.value).toBe("6.450");
  });

  it("doubts 6.450 when single-group amounts are all it has to go by", () => {
    const g = guess(["ACME CAFE", ["Cake", "2.500"], ["Rice", "3.200"], ["TOTAL", "6.450"]]);
    expect(g.total?.confidence ?? 1).toBeLessThan(0.6);
  });
});

describe("a currency prefix glued to the number", () => {
  it.each(["Rs.1,500.00", "NRs.1,250.00", "Rp.1.500.000", "RM12.50"])("reads %s", (text) => {
    const found = amountsIn(text);
    expect(found).toHaveLength(1);
    expect(found[0]?.value).not.toBeNull();
  });

  it("finds the total after a glued prefix", () => {
    const g = guess(["ACME STORE", ["TOTAL", "Rs.1,500.00"]]);
    expect(g.total?.value).toBe("1500.00");
  });
});

describe("an amount printed with /-", () => {
  it("is not doubted as ambiguous", () => {
    const g = guess(["ACME STORE", ["TOTAL", "1,250/-"]]);
    expect(g.total?.value).toBe("1250.00");
    expect(g.total?.confidence).toBeGreaterThan(0.8);
  });
});
