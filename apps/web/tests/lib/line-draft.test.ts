import type { ReceiptWithItems } from "@receipt-ocr/core";
import { describe, expect, it } from "vitest";
import {
  calculation,
  canAddLine,
  foldLine,
  isBlank,
  isChanged,
  keptLines,
  lineMark,
  lineNote,
  lineProblems,
  linesChanged,
  linesFrom,
  linesToSend,
  newLine,
  plainAmount,
  revertLine,
  shownProblems,
  showProblems,
  suggestedAmount,
  typeInLine,
  valuesOf,
  type LineDraft,
  type LineField,
} from "@/lib/line-draft";

const stored = (id: string, fields: object = {}) => ({
  id,
  name: "Rice\n5 kg",
  quantity: 2,
  unitPrice: "345.00",
  totalPrice: "690.00",
  ...fields,
});
const load = (currency: string | null, ...items: object[]) =>
  linesFrom({ currency, items } as unknown as ReceiptWithItems);
const one = (fields: object = {}, currency = "NPR") => load(currency, stored("a", fields))[0]!;
const type = (line: LineDraft, field: LineField, text: string, currency = "NPR") =>
  typeInLine(line, field, text, currency);

describe("a loaded line", () => {
  it("shows a name on one line, and is sent back exactly as it was loaded", () => {
    const line = one();
    expect(line.name).toBe("Rice 5 kg");
    expect(linesChanged([line])).toBe(false);
    expect(linesToSend([line])).toEqual([stored("a")]);
  });

  it("isn't changed by typing the same value another way", () => {
    let line = type(one(), "totalPrice", "690");
    line = type(line, "quantity", "2,0");
    line = type(line, "name", " Rice  5 kg");
    expect(isChanged(line)).toBe(false);
    expect(linesToSend([line])).toEqual([stored("a")]);
  });

  it("sends only the changed field as typed, and goes back with Undo edit", () => {
    const line = type(one(), "totalPrice", "790");
    expect(linesToSend([line])).toEqual([stored("a", { totalPrice: "790" })]);
    expect(linesChanged([line])).toBe(true);
    expect(isChanged(revertLine(line))).toBe(false);
  });

  it("shows both decimals of an amount the database gave without its last zeros", () => {
    const line = one({ unitPrice: "345", totalPrice: "690.5" });
    expect([line.unitPrice, line.totalPrice]).toEqual(["345.00", "690.50"]);
    expect(isChanged(line)).toBe(false);
    expect(revertLine(type(line, "totalPrice", "1")).totalPrice).toBe("690.50");
  });

  it("shows no decimals in a currency without them", () => {
    const line = one({ unitPrice: "450.00", totalPrice: "900.00" }, "JPY");
    expect([line.unitPrice, line.totalPrice]).toEqual(["450", "900"]);
    expect(isChanged(line)).toBe(false);
  });
});

describe("adding and removing", () => {
  it("leaves out an added line with nothing in it, and a removed one", () => {
    const [a, b] = load("NPR", stored("a"), stored("b"));
    const blank = newLine("new-1");
    expect(isBlank(blank)).toBe(true);
    expect(linesChanged([a!, b!, blank])).toBe(false);
    expect(foldLine([a!, blank], "new-1")).toEqual([a]);

    const salt = type(type(blank, "name", "Salt"), "totalPrice", "55");
    const lines = [a!, { ...b!, removed: true }, salt];
    expect(linesChanged(lines)).toBe(true);
    expect(linesToSend(lines)).toEqual([
      stored("a"),
      { name: "Salt", quantity: "1", unitPrice: "", totalPrice: "55" },
    ]);
  });

  it("stops at the most lines a receipt can have, not counting a removed one", () => {
    const full = load("NPR", ...Array.from({ length: 300 }, (_, i) => stored(String(i))));
    expect(canAddLine(full)).toBe(false);
    full[0] = { ...full[0]!, removed: true };
    expect(keptLines(full)).toHaveLength(299);
    expect(canAddLine(full)).toBe(true);
  });
});

describe("the amount that works itself out", () => {
  it("follows quantity and unit price until one is typed", () => {
    let line = type(type(newLine("n"), "unitPrice", "55"), "quantity", "3");
    expect(line.totalPrice).toBe("165.00");
    line = type(line, "totalPrice", "160");
    expect(type(line, "quantity", "4").totalPrice).toBe("160");
    // Emptied, it follows again.
    expect(type(type(line, "totalPrice", ""), "quantity", "4").totalPrice).toBe("220.00");
  });

  it("never replaces an amount that was printed", () => {
    expect(type(one(), "quantity", "3").totalPrice).toBe("690.00");
    expect(type(one({ totalPrice: null }), "quantity", "3").totalPrice).toBe("1035.00");
  });

  it("rounds to what the currency prints", () => {
    const amount = (quantity: string, unitPrice: string, currency: string) =>
      type(type(newLine("n"), "quantity", quantity, currency), "unitPrice", unitPrice, currency)
        .totalPrice;
    expect(amount("1.005", "100", "USD")).toBe("100.50");
    expect(amount("0.335", "1", "USD")).toBe("0.34");
    expect(amount("1.5", "333", "JPY")).toBe("500");
    expect(amount("2", "-1.50", "USD")).toBe("-3.00");
  });
});

describe("what a line says", () => {
  const values = (fields: object, currency = "NPR") => valuesOf(one(fields, currency));

  it("shows the calculation only when it adds something", () => {
    expect(calculation(values({}), "NPR")).toBe("2 × 345.00");
    expect(calculation(values({ unitPrice: null }), "NPR")).toBe("× 2");
    expect(calculation(values({ quantity: 1, unitPrice: null }), "NPR")).toBe("");
    expect(calculation(values({ quantity: 1, unitPrice: "690.00" }), "NPR")).toBe("");
  });

  it("names the numbers that disagree, and suggests an amount", () => {
    const off = values({ totalPrice: "790.00" });
    expect(lineMark(off, "NPR")).toBe("2 × 345.00 is 690.00, not 790.00.");
    expect(suggestedAmount(off, "NPR")).toBe("690.00");
    expect(lineMark(values({}), "NPR")).toBeNull();
    expect(lineMark(values({ totalPrice: null }), "NPR")).toBeNull();
    // A rounded unit price isn't a mistake.
    const thirds = values({ quantity: 3, unitPrice: "0.33", totalPrice: "1.00" });
    expect(lineMark(thirds, "NPR")).toBeNull();
  });

  it("never suggests the amount that is already there", () => {
    expect(lineMark(values({ quantity: 1.5, unitPrice: "0.33", totalPrice: "0.50" }), "KWD")).toBe(
      null,
    );
    for (const currency of ["NPR", "KWD", "JPY", null])
      for (const quantity of [1, 1.5, 3, 0.333, 2.675])
        for (let cents = 1; cents < 150; cents += 7)
          for (const by of [-1, 0, 1]) {
            const unitPrice = (cents / 100).toFixed(2);
            const totalPrice = ((Math.round(quantity * cents) + by) / 100).toFixed(2);
            const line = { name: "Tea", quantity, unitPrice, totalPrice };
            const suggested = suggestedAmount(line, currency);
            if (suggested !== null)
              expect(plainAmount(suggested, currency)).not.toBe(plainAmount(totalPrice, currency));
          }
  });

  it("says what was done to a line, and the old amount only when that changed", () => {
    // As the database gives them: without their last zeros.
    const line = one({ unitPrice: "345", totalPrice: "690" });
    expect(lineNote(line, "NPR")).toBeNull();
    expect(lineNote(type(line, "name", "Flour"), "NPR")).toEqual({ text: "Edited", was: null });
    expect(lineNote(type(line, "totalPrice", "790"), "NPR")).toEqual({
      text: "Edited, was 690.00",
      was: "690.00",
    });
    const empty = one({ unitPrice: null, totalPrice: null });
    expect(lineNote(type(empty, "totalPrice", "5"), "NPR")?.text).toBe("Edited, was empty");
    expect(lineNote(type(newLine("n"), "name", "Salt"), "NPR")?.text).toBe("Added");
  });
});

describe("problems", () => {
  it("are the server's words, for every line that would be refused", () => {
    const unnamed = one({ name: "" });
    expect(lineProblems(unnamed)).toEqual({ name: "Add a name, or remove this line." });
    expect(lineProblems({ ...unnamed, removed: true })).toEqual({});
    expect(lineProblems(newLine("n"))).toEqual({});
    expect(lineProblems(type(one(), "totalPrice", "abc"))).toEqual({
      totalPrice: "Amount must be a number, like 12.50.",
    });
  });

  it("show on a line once it is closed, and on all of them when a save is refused", () => {
    const lines = [one({ name: "" }), { ...type(one(), "quantity", "x"), key: "b" }];
    expect(foldLine(lines, "b").map((line) => [...line.left])).toEqual([[], ["quantity"]]);
    expect(showProblems(lines).map((line) => [...line.left])).toEqual([["name"], ["quantity"]]);
  });

  it("show on a field that was left, and not behind another one that is fine", () => {
    const line = type(one(), "totalPrice", "abc");
    expect(shownProblems(line)).toEqual([]);
    expect(shownProblems({ ...line, left: new Set<LineField>(["name", "totalPrice"]) })).toEqual([
      { field: "totalPrice", message: "Amount must be a number, like 12.50." },
    ]);
  });
});
