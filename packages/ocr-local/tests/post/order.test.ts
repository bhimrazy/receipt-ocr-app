import type { Quad } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { orderQuad, readingOrder } from "../../src/post/order";

const box = (x: number, y: number, w: number, h: number): Quad => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

describe("orderQuad", () => {
  it("puts corners top-left, top-right, bottom-right, bottom-left from any order", () => {
    const [tl, tr, br, bl] = box(10, 20, 30, 5);
    expect(orderQuad([br, tl, bl, tr])).toEqual([tl, tr, br, bl]);
  });
});

describe("readingOrder", () => {
  it("reads rows top to bottom and left to right within a row", () => {
    const quads = [
      box(200, 52, 60, 10), // total amount, slightly lower than its label
      box(10, 10, 80, 10), // shop name
      box(10, 50, 60, 10), // "TOTAL"
      box(10, 30, 60, 10), // item
    ];
    expect(readingOrder(quads)).toEqual([1, 3, 2, 0]);
  });

  it("joins a row within half a line height and starts a new one past it", () => {
    // The right-hand box is higher. Within 5 px (half of 10) it shares the row and is read
    // second; 6 px lower, the left box is a row of its own and comes after.
    expect(readingOrder([box(100, 10, 50, 10), box(10, 15, 50, 10)])).toEqual([1, 0]);
    expect(readingOrder([box(100, 10, 50, 10), box(10, 16, 50, 10)])).toEqual([0, 1]);
  });

  it("handles no boxes", () => {
    expect(readingOrder([])).toEqual([]);
  });
});
