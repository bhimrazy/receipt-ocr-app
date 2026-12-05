import { describe, expect, it } from "vitest";
import type { LayoutLine } from "../../src/layout/rows";
import { segmentReceipt, type ReceiptSegments } from "../../src/layout/segment";

/** A name, or a name and an amount whose right edge is at `right` (400 by default). */
type Cell = string | [name: string, amount: string, right?: number];

const turn = (deg: number) => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return (p: { x: number; y: number }) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c });
};

/** A box 20 px tall for `text`, 10 px a character, with its top-left corner at (x, y). */
const at = (text: string, x: number, y: number, deg = 0): LayoutLine => ({
  text,
  box: [
    { x, y },
    { x: x + text.length * 10, y },
    { x: x + text.length * 10, y: y + 20 },
    { x, y: y + 20 },
  ].map(turn(deg)),
});

/** One row per cell, 30 px apart; an empty name prints the amount alone. */
const receipt = (rows: Cell[], deg = 0): LayoutLine[] =>
  rows.flatMap((row, k) => {
    const y = 30 * k;
    if (typeof row === "string") return [at(row, 10, y, deg)];
    const [name, amount, right = 400] = row;
    const price = at(amount, right - amount.length * 10, y, deg);
    return name ? [at(name, 10, y, deg), price] : [price];
  });

/** Each block's lines as text, to read a test at a glance. */
const texts = (lines: LayoutLine[], s: ReceiptSegments) => ({
  header: s.header.map((i) => lines[i]!.text),
  items: s.items.map((i) => lines[i]!.text),
  totals: s.totals.map((i) => lines[i]!.text),
  footer: s.footer.map((i) => lines[i]!.text),
});

const items = (s: ReceiptSegments) => s.itemRows.map((r) => [r.name, r.amount]);

const CAFE: Cell[] = [
  "BLUE DOOR CAFE",
  "12 High Street",
  "Date: 04/12/2026",
  ["Latte", "4.50"],
  ["Bagel", "3.00"],
  ["Subtotal", "7.50"],
  ["Tax", "0.75"],
  ["TOTAL", "8.25"],
  ["Cash", "10.00"],
  ["Change", "1.75"],
  "Thank you",
];

describe("segmentReceipt", () => {
  it("cuts a receipt into header, items, totals and footer", () => {
    const lines = receipt(CAFE);
    const s = segmentReceipt(lines);
    expect(texts(lines, s)).toEqual({
      header: ["BLUE DOOR CAFE", "12 High Street", "Date: 04/12/2026"],
      items: ["Latte", "4.50", "Bagel", "3.00"],
      totals: [
        "Subtotal",
        "7.50",
        "Tax",
        "0.75",
        "TOTAL",
        "8.25",
        "Cash",
        "10.00",
        "Change",
        "1.75",
      ],
      footer: ["Thank you"],
    });
    expect(s.itemRows).toEqual([
      {
        name: "Latte",
        nameLines: [3],
        priceLine: 4,
        amount: "4.50",
        detailLines: [],
        wrapped: false,
      },
      {
        name: "Bagel",
        nameLines: [5],
        priceLine: 6,
        amount: "3.00",
        detailLines: [],
        wrapped: false,
      },
    ]);
  });

  it("puts every line in exactly one block", () => {
    const lines = receipt(CAFE);
    const s = segmentReceipt(lines);
    const all = [...s.header, ...s.items, ...s.totals, ...s.footer].sort((a, b) => a - b);
    expect(all).toEqual(lines.map((_, i) => i));
    s.blockOf.forEach((block, i) => expect(s[block]).toContain(i));
  });

  it("gives the same blocks for a photo tilted a few degrees", () => {
    const level = segmentReceipt(receipt(CAFE));
    for (const deg of [-5, 3]) expect(segmentReceipt(receipt(CAFE, deg))).toEqual(level);
  });

  it("has an empty header when the photo starts at the items", () => {
    const lines = receipt([
      ["Nasi Goreng", "62,000"],
      ["Es Teh", "24,000"],
      ["TOTAL", "86,000"],
    ]);
    const s = segmentReceipt(lines);
    expect(s.header).toEqual([]);
    expect(items(s)).toEqual([
      ["Nasi Goreng", "62000.00"],
      ["Es Teh", "24000.00"],
    ]);
  });

  it("opens the totals at an unlabelled amount that equals the items so far", () => {
    // A subtotal whose label the OCR could not read.
    const lines = receipt([
      ["Rice", "10.00"],
      ["Fish", "5.00"],
      ["Tea", "7.00"],
      ["??", "22.00"],
      ["?", "24.20"],
    ]);
    const s = segmentReceipt(lines);
    expect(items(s)).toEqual([
      ["Rice", "10.00"],
      ["Fish", "5.00"],
      ["Tea", "7.00"],
    ]);
    expect(s.totals.map((i) => lines[i]!.text)).toEqual(["??", "22.00", "?", "24.20"]);
  });

  it("keeps a header field with an amount (a bill number) out of the items", () => {
    const lines = receipt(["SHOP", ["Bill No:", "1234"], ["Tea", "2.00"], ["TOTAL", "2.00"]]);
    expect(segmentReceipt(lines).header).toEqual([0, 1, 2]);
  });

  it("folds a line discount into the item above, with the restated net price", () => {
    const lines = receipt([
      ["Bread", "1,99C"],
      ["Honey", "4,99C"],
      ["Rabat", "-2,00"],
      ["", "2,99C"],
      ["SUMA PLN", "4,98"],
    ]);
    const s = segmentReceipt(lines);
    expect(items(s)).toEqual([
      ["Bread", "1.99"],
      ["Honey", "2.99"],
    ]);
    expect(s.itemRows[1]!.detailLines).toEqual([4, 5, 6]);
  });

  it("joins a product whose total wrapped onto the next row", () => {
    const lines = receipt([
      "SHOP",
      // The open product and the wrapped total sit left of the price column.
      ["Wireless Router", "2 x Rs 8,750.00 = Rs", 345],
      ["AX3000", "17,500.00", 260],
      ["UPS 650VA", "1 x Rs 12,400.00 = Rs 12,400.00"],
      ["Cat6 Cable", "3 x Rs 4,150.00 = Rs 12,450.00"],
      ["TOTAL", "Rs 42,350.00"],
    ]);
    expect(items(segmentReceipt(lines))).toEqual([
      ["Wireless Router AX3000", "17500.00"],
      ["UPS 650VA", "12400.00"],
      ["Cat6 Cable", "12450.00"],
    ]);
  });

  it("reads three-decimal amounts when told", () => {
    const lines = receipt([
      ["Tea", "0.750"],
      ["Cake", "2.500"],
      ["TOTAL", "3.250"],
    ]);
    expect(items(segmentReceipt(lines, { threeDecimal: true }))).toEqual([
      ["Tea", "0.75"],
      ["Cake", "2.50"],
    ]);
  });

  describe("a row with no price", () => {
    /** Item rows with a quantity box at x 250 between the name and the price. */
    const counted = (rows: [string, string | null][]) =>
      rows.flatMap(([name, price], k) => {
        const y = 30 * k;
        if (price === null) return [at(name, 10, y)];
        const count = name === "TOTAL" ? [] : [at("1", 250, y)];
        return [at(name, 10, y), ...count, at(price, 400 - price.length * 10, y)];
      });

    it("continues the name above on a receipt with a quantity column", () => {
      const lines = counted([
        ["HAEMUL", "85,000"],
        ["DENJANG", null],
        ["BO SSAM", "32,000"],
        ["TOTAL", "117,000"],
      ]);
      const s = segmentReceipt(lines);
      expect(items(s)).toEqual([
        ["HAEMUL DENJANG", "85000.00"],
        ["BO SSAM", "32000.00"],
      ]);
      expect(s.itemRows.map((r) => r.wrapped)).toEqual([true, false]);
    });

    it("keeps a heading, a free item or a row whose price wrapped below as its own row", () => {
      const lines = [
        ...counted([
          ["Burger", "9.00"],
          ["DRINKS", null],
          ["Cola", "4.00"],
          ["Free Sauce", null],
          ["Tea", "3.00"],
          ["Very long muffin name", null],
        ]),
        at("3.00", 360, 180),
        at("TOTAL", 10, 210),
        at("19.00", 350, 210),
      ];
      expect(items(segmentReceipt(lines))).toEqual([
        ["Burger", "9.00"],
        ["DRINKS", null],
        ["Cola", "4.00"],
        ["Free Sauce", null],
        ["Tea", "3.00"],
        ["Very long muffin name", null],
        ["", "3.00"],
      ]);
    });

    it("is an item with no price on a receipt without one", () => {
      const lines = receipt([
        ["Ice Tea", "18,000"],
        "Free Ice Tea",
        ["Hot Tea", "4,000"],
        ["TOTAL", "22,000"],
      ]);
      expect(items(segmentReceipt(lines))).toEqual([
        ["Ice Tea", "18000.00"],
        ["Free Ice Tea", null],
        ["Hot Tea", "4000.00"],
      ]);
    });
  });

  it("keeps an item whose name starts with a totals word among the items", () => {
    const names = ["Tip Top Bread", "Round Steak", "Balance Bar", "Cash Bag", "Grand Marnier"];
    const lines = receipt([
      "SHOP",
      ["Milk", "2.00"],
      ...names.map((n): Cell => [n, "1.00"]),
      ["Service Kit", "3.00"],
      ["Service Charge 10%", "1.00"],
      ["TOTAL", "11.00"],
    ]);
    expect(items(segmentReceipt(lines)).map(([name]) => name)).toEqual([
      "Milk",
      ...names,
      "Service Kit",
    ]);
  });

  it("keeps an item that equals the running sum when no totals label follows", () => {
    const lines = receipt([
      ["Coffee", "2.00"],
      ["Tea", "3.00"],
      ["Cake", "5.00"],
      ["Pie", "4.00"],
      ["Total", "14.00"],
    ]);
    expect(items(segmentReceipt(lines)).map(([name]) => name)).toEqual([
      "Coffee",
      "Tea",
      "Cake",
      "Pie",
    ]);
  });

  it("keeps whole numbers above the first price out of the price column", () => {
    const lines = receipt([
      ["", "Order 55"],
      ["", "Springfield 62704"],
      "ACME STORE",
      ["Milk 1L", "2.00"],
      ["Bread", "3.00"],
      ["TOTAL", "5.00"],
    ]);
    const s = segmentReceipt(lines);
    expect(s.header).toEqual([0, 1, 2]);
    expect(items(s)).toEqual([
      ["Milk 1L", "2.00"],
      ["Bread", "3.00"],
    ]);
  });

  it("returns empty blocks for no lines and for lines with no amount", () => {
    expect(segmentReceipt([])).toEqual({
      header: [],
      items: [],
      totals: [],
      footer: [],
      blockOf: [],
      itemRows: [],
    });
    const words = segmentReceipt(receipt(["A NOTE", "with no prices"]));
    expect(words.header).toEqual([0, 1]);
    expect(words.itemRows).toEqual([]);
  });
});
