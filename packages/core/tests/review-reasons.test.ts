import { describe, expect, it } from "vitest";
import {
  linesCheck,
  linesMismatch,
  editedReasons,
  isDateReason,
  REPEATED_ITEMS_LIMIT,
  lineNeedsCheck,
  recheckedReasons,
  repeatedItemRun,
  reviewReasons,
  withLineChecks,
  totalsGap,
  totalsMismatch,
  type CheckedFields,
} from "../src/review-reasons";

const fields = ({
  lines = [],
  ...rest
}: Partial<Omit<CheckedFields, "items">> & { lines?: string[] }) => ({
  merchant: "Test Shop",
  receiptDate: "2026-11-01",
  currency: "USD",
  subtotal: null,
  tax: null,
  tip: null,
  discount: null,
  serviceCharge: null,
  total: null,
  items: lines.map((totalPrice, i) => ({ name: `Item ${i}`, totalPrice })),
  ...rest,
});

describe("totalsMismatch", () => {
  it("accepts prices that already include tax: total equals the line sum or the subtotal", () => {
    expect(totalsMismatch(fields({ lines: ["10.00", "5.00"], tax: "1.36", total: "15.00" }))).toBe(
      null,
    );
    expect(totalsMismatch(fields({ subtotal: "15.00", tax: "1.36", total: "15.00" }))).toBe(null);
    expect(
      totalsMismatch(
        fields({ lines: ["10.00", "5.00"], tax: "1.36", tip: "2.00", total: "17.00" }),
      ),
    ).toBe(null);
  });

  it("counts negative lines as discounts", () => {
    expect(
      totalsMismatch(fields({ lines: ["10.00", "5.00", "-2.50"], tax: "1.00", total: "13.50" })),
    ).toBe(null);
    expect(totalsMismatch(fields({ lines: ["10.00", "-2.50"], total: "7.50" }))).toBe(null);
  });

  it("accepts tax and tip added on top", () => {
    expect(
      totalsMismatch(fields({ subtotal: "20.00", tax: "1.60", tip: "3.00", total: "24.60" })),
    ).toBe(null);
  });

  it("takes off a discount and adds a service charge (a Nepali restaurant bill)", () => {
    // 1000 - 100 discount + 10% service charge 90 + 13% VAT 128.70 = 1118.70
    const bill = { subtotal: "1000.00", discount: "100.00", serviceCharge: "90.00", tax: "128.70" };
    expect(totalsMismatch(fields({ ...bill, total: "1118.70" }))).toBe(null);
    expect(totalsMismatch(fields({ ...bill, serviceCharge: null, total: "1018.70" }))).toBe(1028.7);
  });

  it("doesn't take a discount off twice when a discount line is already in the items", () => {
    expect(
      totalsMismatch(fields({ lines: ["10.00", "-2.00"], discount: "2.00", total: "8.00" })),
    ).toBe(null);
  });

  it("flags a real mismatch with the sum it expected", () => {
    expect(totalsMismatch(fields({ lines: ["10.00", "5.00"], tax: "1.20", total: "19.99" }))).toBe(
      16.2,
    );
    expect(totalsMismatch(fields({ subtotal: "20.00", tax: "1.60", total: "30.00" }))).toBe(21.6);
  });

  it("compares to the cent: a one-cent gap always counts, float sums never do", () => {
    expect(totalsMismatch(fields({ lines: ["0.06"], total: "0.07" }))).toBe(0.06);
    expect(totalsMismatch(fields({ lines: ["0.10", "0.20"], total: "0.30" }))).toBe(null);
    expect(totalsMismatch(fields({ subtotal: "0.10", tax: "0.20", total: "0.30" }))).toBe(null);
  });

  it("has nothing to compare without a total or any amounts", () => {
    expect(totalsMismatch(fields({ lines: ["1.00"] }))).toBe(null);
    expect(totalsMismatch(fields({ total: "5.00" }))).toBe(null);
  });
});

describe("totalsGap", () => {
  const added = (gap: ReturnType<typeof totalsGap>) =>
    gap!.parts.map((part) => [part.field, part.amount]);

  it("lists what the sum adds, leaving out what wasn't read", () => {
    const gap = totalsGap(
      fields({
        subtotal: "1000.00",
        discount: "100.00",
        serviceCharge: "90.00",
        tax: "128.70",
        total: "1110.55",
      }),
    );
    expect(gap).toMatchObject({ sum: 1118.7, total: 1110.55, unpricedItems: 0 });
    expect(added(gap)).toEqual([
      ["subtotal", 1000],
      ["discount", -100],
      ["serviceCharge", 90],
      ["tax", 128.7],
    ]);
    expect(
      added(totalsGap(fields({ lines: ["10.00", "-2.00"], tip: "1.00", total: "9.99" }))),
    ).toEqual([
      ["items", 8],
      ["tip", 1],
    ]);
  });

  it("compares with the closest sum the total could be, not the one that adds everything", () => {
    // Prices that include the tax: the total is above the lines, not 105.04 below lines plus tax.
    const inclusive = { lines: ["1000.00"], tax: "115.04" };
    const above = totalsGap(fields({ ...inclusive, total: "1010.00" }));
    expect(added(above)).toEqual([["items", 1000]]);
    expect(above).toMatchObject({ sum: 1000, total: 1010 });
    // Two sums that disagree: the closest one wins, whichever it came from.
    const lines = totalsGap(fields({ lines: ["30.00"], subtotal: "20.00", total: "31.50" }));
    expect(added(lines)).toEqual([["items", 30]]);
    // As close to both: the fuller one.
    expect(added(totalsGap(fields({ lines: ["10.00"], tax: "2.00", total: "11.00" })))).toEqual([
      ["items", 10],
      ["tax", 2],
    ]);
  });

  it("gives a direction only when every sum is on the same side of the total", () => {
    const inclusive = { lines: ["1000.00"], tax: "115.04" };
    const direction = (total: string) => totalsGap(fields({ ...inclusive, total }))?.direction;
    expect(direction("990.00")).toBe("lower");
    // Higher than prices that include tax, lower than prices that don't.
    expect(direction("1080.00")).toBeNull();
    expect(direction("1200.00")).toBe("higher");
  });

  it("counts lines without a price, and has no base when none has one", () => {
    const lines = ["10.00", null] as unknown as string[];
    expect(totalsGap(fields({ lines, total: "12.50" }))).toMatchObject({
      sum: 10,
      unpricedItems: 1,
    });
    // The subtotal covers them, even when the lines that have a price come closer.
    expect(totalsGap(fields({ lines, subtotal: "15.00", total: "10.50" }))).toMatchObject({
      sum: 15,
      direction: "lower",
      unpricedItems: 0,
    });
    const none = totalsGap(
      fields({ lines: [null] as unknown as string[], tax: "1.00", total: "12.50" }),
    );
    expect(added(none)).toEqual([["tax", 1]]);
  });

  it("is null exactly when totals_mismatch isn't raised, and its parts make its sum", () => {
    const amounts = [null, "0.00", "0.07", "1.50", "10.00", "15.00"];
    let gaps = 0;
    for (const subtotal of amounts)
      for (const tax of amounts)
        for (const discount of [null, "1.50"])
          for (const tip of [null, "2.00"])
            for (const total of [...amounts, "16.50", "17.00"]) {
              const bill = fields({
                subtotal,
                tax,
                discount,
                tip,
                total,
                lines: ["10.00", "5.00"],
              });
              const gap = totalsGap(bill);
              expect(gap !== null).toBe(reviewReasons(bill).includes("totals_mismatch"));
              if (!gap) continue;
              gaps++;
              const sum = gap.parts.reduce((all, part) => all + Math.round(part.amount * 100), 0);
              expect(sum).toBe(Math.round(gap.sum * 100));
              expect(gap.sum).not.toBe(gap.total);
              if (gap.direction) expect(gap.total > gap.sum).toBe(gap.direction === "higher");
            }
    expect(gaps).toBeGreaterThan(100);
  });
});

describe("linesCheck", () => {
  const bill = (fields: object, ...prices: (string | null)[]) => ({
    merchant: "M",
    receiptDate: "2026-09-14",
    subtotal: null,
    tax: null,
    tip: null,
    discount: null,
    serviceCharge: null,
    total: null,
    currency: null,
    ...fields,
    items: prices.map((totalPrice) => ({ totalPrice })),
  });

  it("says how far the lines are from the subtotal, even when the subtotal matches the total", () => {
    const off = bill({ subtotal: "90.17", total: "90.17" }, "50.00", "49.42");
    expect(totalsGap(off)).toBeNull();
    expect(linesCheck(off)).toEqual({
      sum: 99.42,
      unpriced: 0,
      match: false,
      off: { field: "subtotal", amount: 90.17, by: 9.25 },
    });
    expect(linesMismatch(off)).toBe(true);
    expect(linesMismatch({ ...off, items: [{ totalPrice: "90.17" }] })).toBe(false);
  });

  it("compares with the total only when nothing else is added to it", () => {
    expect(linesCheck(bill({ total: "35.50" }, "30.00", null))).toEqual({
      sum: 30,
      unpriced: 1,
      match: false,
      off: { field: "total", amount: 35.5, by: -5.5 },
    });
    expect(linesCheck(bill({ total: "35.50", tax: "3.00" }, "30.00"))).toMatchObject({
      match: false,
      off: null,
    });
  });

  it("accepts a rounded subtotal, and lines that reach the total another way", () => {
    expect(linesCheck(bill({ subtotal: "90", total: "90" }, "89.60")).match).toBe(true);
    // The subtotal is before the discount, which is also one of the lines.
    const discounted = bill(
      { subtotal: "100.10", discount: "10.00", total: "90.10" },
      "100.10",
      "-10.00",
    );
    expect(linesCheck(discounted)).toMatchObject({ match: true, off: null });
  });

  it("has nothing to say without a subtotal or a total, and no mismatch to report", () => {
    expect(linesCheck(bill({}, "5.00"))).toEqual({ sum: 5, unpriced: 0, match: null, off: null });
    expect(linesMismatch(bill({ total: "9.10" }, "5.00"))).toBeUndefined();
    expect(linesMismatch(bill({ subtotal: "9.10" }, "5.00", null))).toBeUndefined();
    expect(linesMismatch(bill({ subtotal: "9.10" }))).toBeUndefined();
  });
});

describe("reviewReasons", () => {
  it("is empty for a complete receipt that adds up", () => {
    expect(reviewReasons(fields({ lines: ["10.00"], total: "10.00" }))).toEqual([]);
  });

  it("names each missing required field: merchant, date, total, currency", () => {
    expect(
      reviewReasons(fields({ merchant: " ", receiptDate: null, currency: null, total: null })),
    ).toEqual(["no_merchant", "no_date", "no_total", "no_currency"]);
  });

  it("flags a zero total, which a model may write for one it couldn't read", () => {
    expect(reviewReasons(fields({ total: "0" }))).toEqual(["zero_total"]);
    expect(reviewReasons(fields({ total: "0.00", subtotal: "0.00" }))).toEqual(["zero_total"]);
    expect(reviewReasons(fields({ total: "0.01", subtotal: "0.01" }))).toEqual([]);
  });

  it("adds a totals mismatch", () => {
    expect(reviewReasons(fields({ lines: ["10.00"], total: "12.00" }))).toEqual([
      "totals_mismatch",
    ]);
  });

  it("keeps the resolver's date reasons, in a fixed order", () => {
    expect(reviewReasons(fields({ total: "1.00" }), ["date_conflict", "date_ambiguous"])).toEqual([
      "date_ambiguous",
      "date_conflict",
    ]);
  });

  it("says the date was implausible rather than missing when the resolver rejected it", () => {
    expect(
      reviewReasons(fields({ receiptDate: null, total: "1.00" }), ["date_implausible"]),
    ).toEqual(["date_implausible"]);
  });

  it("tells date reasons apart", () => {
    expect(["date_conflict", "no_date", "low_confidence"].filter(isDateReason)).toEqual([
      "date_conflict",
    ]);
  });
});

describe("totalsMismatch rounding", () => {
  it("accepts a whole-number total rounded to the unit, as NPR bills are", () => {
    // 1000 + 13% VAT 130.45 = 1130.45, printed as 1130 or 1131.
    const bill = { subtotal: "1000.00", tax: "130.45" };
    expect(totalsMismatch(fields({ ...bill, total: "1130.00" }))).toBe(null);
    expect(totalsMismatch(fields({ ...bill, total: "1131.00" }))).toBe(null);
  });

  it("still flags a gap of a whole unit, or any gap on a total with cents", () => {
    expect(totalsMismatch(fields({ subtotal: "1000.00", tax: "130.00", total: "1131.00" }))).toBe(
      1130,
    );
    expect(totalsMismatch(fields({ subtotal: "1000.00", tax: "130.45", total: "1130.40" }))).toBe(
      1130.45,
    );
  });
});

describe("editedReasons", () => {
  const base = fields({ lines: ["10.00"], total: "10.00" });

  it("rechecks only the reasons that read a changed field", () => {
    expect(editedReasons(["no_merchant"], { ...base, total: "12.00" }, new Set(["total"]))).toEqual(
      ["no_merchant", "totals_mismatch"],
    );
    expect(editedReasons(["no_merchant"], base, new Set(["merchant"]))).toEqual([]);
  });

  it("clears zero_total once a person sets the total, and keeps it when they set it to zero", () => {
    expect(editedReasons(["zero_total"], base, new Set(["total"]))).toEqual([]);
    const zero = fields({ total: "0.00", subtotal: "0.00" });
    expect(editedReasons(["zero_total"], zero, new Set(["total"]))).toEqual(["zero_total"]);
  });

  it("rechecks the totals and the repeated lines when the items changed", () => {
    const wrong = fields({ lines: ["10.00", "9.00"], total: "10.00" });
    const items = new Set(["items"]);
    expect(editedReasons(["totals_mismatch"], base, items)).toEqual([]);
    expect(editedReasons([], wrong, items)).toEqual(["totals_mismatch"]);
    expect(editedReasons(["repeated_items"], base, items)).toEqual([]);
    expect(editedReasons(["repeated_items"], base, new Set(["total"]))).toEqual(["repeated_items"]);
    const loop = Array.from({ length: 12 }, () => ({ name: "Tea", totalPrice: "1.00" }));
    expect(editedReasons([], { ...base, items: loop, total: "12.00" }, items)).toEqual([
      "repeated_items",
    ]);
  });

  it("adds nothing for fields the edit didn't touch, so an old receipt isn't newly flagged", () => {
    expect(editedReasons([], { ...base, merchant: null, total: "12.00" }, new Set())).toEqual([]);
  });

  it("keeps low_confidence and codes it doesn't know", () => {
    expect(editedReasons(["low_confidence", "something_new"], base, new Set(["total"]))).toEqual([
      "low_confidence",
      "something_new",
    ]);
  });

  it("drops the date reasons when the date or its calendar changed", () => {
    expect(editedReasons(["date_conflict"], base, new Set(["tax"]))).toEqual(["date_conflict"]);
    expect(editedReasons(["date_conflict"], base, new Set(["receiptDateCalendar"]))).toEqual([]);
    expect(
      editedReasons(["date_implausible"], { ...base, receiptDate: null }, new Set(["receiptDate"])),
    ).toEqual(["no_date"]);
  });
});

describe("lineNeedsCheck", () => {
  const line = (quantity: number, unitPrice: string | null, totalPrice: string | null) => ({
    quantity,
    unitPrice,
    totalPrice,
  });

  it("accepts a line whose quantity times unit price is its total", () => {
    expect(lineNeedsCheck(line(1, "10.00", "10.00"), "USD")).toBe(false);
    expect(lineNeedsCheck(line(2, "4.50", "9.00"), "USD")).toBe(false);
  });

  it("marks a line that disagrees beyond rounding", () => {
    expect(lineNeedsCheck(line(3, "3.79", "15.16"), "USD")).toBe(true);
    expect(lineNeedsCheck(line(1, "10.00", "10.02"), "USD")).toBe(true);
  });

  it("allows rounding of a printed unit price and fractional quantities", () => {
    expect(lineNeedsCheck(line(3, "3.33", "10.00"), "USD")).toBe(false);
    expect(lineNeedsCheck(line(0.75, "4.99", "3.74"), "USD")).toBe(false);
    expect(lineNeedsCheck(line(0.75, "4.99", "4.20"), "USD")).toBe(true);
    expect(lineNeedsCheck(line(1, "120.00", "90.00"), "USD")).toBe(true);
  });

  it("uses the currency's minor unit", () => {
    expect(lineNeedsCheck(line(1, "500", "501"), "JPY")).toBe(true);
    expect(lineNeedsCheck(line(1, "500", "500"), "JPY")).toBe(false);
    expect(lineNeedsCheck(line(1, "1.00", "1.004"), null)).toBe(false);
  });

  it("allows for the two decimals amounts are stored with, in a currency that prints three", () => {
    expect(lineNeedsCheck(line(1.5, "0.33", "0.50"), "KWD")).toBe(false);
    expect(lineNeedsCheck(line(1, "0.33", "0.34"), "KWD")).toBe(true);
  });

  it("marks a missing total but not a missing unit price", () => {
    expect(lineNeedsCheck(line(1, "10.00", null), "USD")).toBe(true);
    expect(lineNeedsCheck(line(1, null, "10.00"), "USD")).toBe(false);
  });

  it("accepts discount lines with negative amounts", () => {
    expect(lineNeedsCheck(line(1, "-5.00", "-5.00"), "USD")).toBe(false);
    expect(lineNeedsCheck(line(1, "-5.00", "5.00"), "USD")).toBe(true);
  });

  it("allows for a quantity rounded to 3 decimals, only when it has that many", () => {
    expect(lineNeedsCheck(line(0.333, "30.00", "10.00"), "USD")).toBe(false);
    expect(lineNeedsCheck(line(0.333, "30.00", "10.03"), "USD")).toBe(true);
    expect(lineNeedsCheck(line(0.5, "30.00", "15.01"), "USD")).toBe(true);
  });
});

describe("withLineChecks", () => {
  it("marks each line from its own numbers", () => {
    const items = [
      { quantity: 0.75, unitPrice: "120.00", totalPrice: "90.00" },
      { quantity: 1, unitPrice: "10.00", totalPrice: "20.00" },
    ];
    expect(withLineChecks(items, "USD").map((i) => i.needsCheck)).toEqual([false, true]);
  });
});

describe("recheckedReasons", () => {
  const clean = fields({ total: "10.00", subtotal: "10.00" });

  it("fills in the checks an old receipt never had, and drops low_confidence", () => {
    expect(recheckedReasons([], fields({ receiptDate: null, total: "10.00" }), [], false)).toEqual([
      "no_date",
    ]);
    expect(recheckedReasons(["low_confidence"], clean, [], false)).toEqual([]);
  });

  it("takes the resolver's date reasons, or keeps the stored ones when a person set the date", () => {
    expect(recheckedReasons([], clean, ["date_conflict"], false)).toEqual(["date_conflict"]);
    expect(recheckedReasons(["date_ambiguous"], clean, [], false)).toEqual([]);
    expect(recheckedReasons(["date_ambiguous"], clean, null, false)).toEqual(["date_ambiguous"]);
    expect(recheckedReasons([], clean, null, false)).toEqual([]);
  });

  it("adds or clears possible_duplicate, and keeps codes it doesn't know, last", () => {
    expect(recheckedReasons(["future_code"], clean, [], true)).toEqual([
      "possible_duplicate",
      "future_code",
    ]);
    expect(recheckedReasons(["possible_duplicate"], clean, [], false)).toEqual([]);
  });

  it("is stable: its own output rechecks to the same list", () => {
    const once = recheckedReasons(
      ["low_confidence"],
      fields({ total: "9.00", subtotal: "10.00" }),
      ["date_ambiguous"],
      true,
    );
    expect(once).toEqual(["totals_mismatch", "date_ambiguous", "possible_duplicate"]);
    expect(
      recheckedReasons(
        once,
        fields({ total: "9.00", subtotal: "10.00" }),
        ["date_ambiguous"],
        true,
      ),
    ).toEqual(once);
  });

  it("keeps repeated_items, which only a new read or an edit of the lines can change", () => {
    expect(recheckedReasons(["repeated_items"], clean, [], false)).toEqual(["repeated_items"]);
    expect(recheckedReasons([], clean, [], false)).toEqual([]);
  });
});

describe("repeatedItemRun", () => {
  const line = (name: string, totalPrice: string | null = "1.50") => ({ name, totalPrice });
  const many = (count: number, make: (i: number) => { name: string; totalPrice: string | null }) =>
    Array.from({ length: count }, (_, i) => make(i));

  it("is 0 for a list where nothing repeats back to back", () => {
    expect(repeatedItemRun([])).toBe(0);
    expect(repeatedItemRun([line("Tea"), line("Coffee"), line("Tea")])).toBe(0);
  });

  it("counts a line that repeats, ignoring case, spacing and punctuation", () => {
    const run = [line("Tea"), line("TEA "), line("tea."), line("T e a")];
    expect(repeatedItemRun([line("Bread", "2.00"), ...run, line("Milk")])).toBe(4);
  });

  it("does not count the same name at another price, as weighed goods are", () => {
    expect(repeatedItemRun(many(20, (i) => line("Bananas", `${i + 1}.00`)))).toBe(0);
  });

  it("counts how often a block of up to four lines repeats", () => {
    const block = ["Momo", "Tea", "Coke"];
    expect(repeatedItemRun(many(30, (i) => line(block[i % 3]!)))).toBe(10);
    expect(repeatedItemRun([line("Momo"), line("Tea"), line("Momo")])).toBe(0);
    const five = ["A", "B", "C", "D", "E"];
    expect(repeatedItemRun(many(25, (i) => line(five[i % 5]!)))).toBe(0);
  });

  it("counts a bottle and its deposit as one repeat, so six of them stay under the limit", () => {
    const bottles = many(12, (i) => (i % 2 ? line("Pfand", "0.25") : line("Cola", "1.50")));
    expect(repeatedItemRun(bottles)).toBe(6);
    expect(repeatedItemRun(bottles)).toBeLessThan(REPEATED_ITEMS_LIMIT);
  });

  it("keeps vowel signs, so Devanagari names that differ only in them are different lines", () => {
    expect(repeatedItemRun([line("दाल"), line("दिल"), line("दाल"), line("दिल")])).toBe(2);
    expect(repeatedItemRun([line("दाल"), line("दिल")])).toBe(0);
  });

  it("counts empty names at one price as a run", () => {
    expect(repeatedItemRun(many(15, () => line("", null)))).toBe(15);
  });
});
