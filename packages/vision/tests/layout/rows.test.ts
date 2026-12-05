import { describe, expect, it } from "vitest";
import {
  groupRows,
  levelledRects,
  lineAmount,
  lineHeightOf,
  pageAngle,
  priceColumn,
  type LayoutLine,
} from "../../src/layout/rows";

/** A box `w` wide and `h` tall with its top-left corner at (x, y). */
const line = (text: string, x: number, y: number, w = text.length * 10, h = 20): LayoutLine => ({
  text,
  box: [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ],
});

const turn = (lines: LayoutLine[], deg: number): LayoutLine[] => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return lines.map((l) => ({
    ...l,
    box: l.box.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c })),
  }));
};

const column = (lines: LayoutLine[]) => {
  const rects = levelledRects(lines, pageAngle(lines));
  return priceColumn(lines, rects, lineHeightOf(rects), false);
};

describe("pageAngle", () => {
  it("reads the tilt from wide lines and ignores short words", () => {
    const lines = turn(
      [line("A WIDE HEADER LINE", 0, 0), line("ANOTHER WIDE LINE", 0, 40), line("ok", 0, 80)],
      4,
    );
    expect((pageAngle(lines) * 180) / Math.PI).toBeCloseTo(4, 5);
  });

  it("is level with no wide line", () => {
    expect(pageAngle([line("ab", 0, 0)])).toBe(0);
    expect(pageAngle([])).toBe(0);
  });
});

describe("lineAmount", () => {
  it("reads the last amount, its sign, and a tax-class letter after it", () => {
    expect(lineAmount("Bread 1 x1,99 1,99C", false)).toEqual({ milli: 1990, raw: "1,99" });
    expect(lineAmount("Rabat -2,00", false)?.milli).toBe(-2000);
    expect(lineAmount("SUMA PLN 8,27", false)?.milli).toBe(8270);
  });

  it("reads three decimals only when asked", () => {
    expect(lineAmount("6.450", true)?.milli).toBe(6450);
    expect(lineAmount("6.450", false)?.milli).toBe(6_450_000);
  });

  it("reads no amount in a unit after a whole number", () => {
    expect(lineAmount("Milk 1L", false)).toBeNull();
    expect(lineAmount("Eggs 12", false)?.milli).toBe(12_000);
  });

  it("takes long bare digits for an id, and words for no amount", () => {
    expect(lineAmount("PAN 301234567", false)).toBeNull();
    expect(lineAmount("Thank you", false)).toBeNull();
  });
});

describe("priceColumn", () => {
  it("takes the right-most column over a quantity column", () => {
    const lines = [1, 2, 3].flatMap((k) => [
      line(`Item ${k}`, 0, k * 30),
      line(`${k}`, 200, k * 30, 10),
      line(`${k}.00`, 300, k * 30, 40),
    ]);
    expect([...column(lines).keys()]).toEqual([2, 5, 8]);
  });

  it("takes only lines that end in their amount", () => {
    const lines = [1, 2, 3].map((k) => line(`${k}.00`, 300, k * 30, 40));
    lines.push(line("4.50 kg", 300, 120, 40), line("4,50 €", 300, 150, 40));
    lines.push(line("(5.00)", 300, 180, 40));
    expect([...column(lines).keys()]).toEqual([0, 1, 2, 4, 5]);
  });

  it("follows a column that leans, as on a keystoned photo", () => {
    const lines = Array.from({ length: 8 }, (_, k) =>
      line(`${k + 1}.00`, 300 + k * 12, k * 30, 40),
    );
    lines.push(line("99.00", 150, 120, 40));
    expect(column(lines).size).toBe(8);
    expect(column(lines).has(8)).toBe(false);
  });
});

describe("groupRows", () => {
  it("puts a price on the row it sits beside, even with padded boxes", () => {
    // Boxes 30 tall at a 22 px pitch: box height overstates the row pitch.
    const lines = [0, 1, 2, 3].flatMap((k) => [
      line(`Name ${k}`, 0, k * 22, 60, 30),
      line(`${k + 1}.00`, 300, k * 22 + 3, 40, 30),
    ]);
    const rects = levelledRects(lines, 0);
    const height = lineHeightOf(rects);
    const rows = groupRows(lines, rects, priceColumn(lines, rects, height, false), height);
    expect(rows.map((r) => r.lines)).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
    ]);
    expect(rows[2]).toMatchObject({ priceLine: 5, price: { milli: 3000 }, text: "Name 2 3.00" });
  });

  it("gives a price with no row beside it a row of its own", () => {
    const lines = [
      line("Coffee", 0, 0),
      line("3.50", 300, 0, 40),
      line("4.00", 300, 30, 40),
      line("x", 300, 60, 40),
    ];
    const rects = levelledRects(lines, 0);
    const height = lineHeightOf(rects);
    const rows = groupRows(lines, rects, priceColumn(lines, rects, height, false), height);
    expect(rows.map((r) => r.lines)).toEqual([[0, 1], [2], [3]]);
  });
});
