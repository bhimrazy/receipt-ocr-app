import { describe, expect, it } from "vitest";
import { amountsIn, normaliseAmount } from "@/lib/receipt-to-csv/amount";

describe("normaliseAmount", () => {
  it.each([
    ["100.42", false, "100.42"],
    ["22800", false, "22800.00"],
    ["1,356.00", false, "1356.00"],
    ["1,40,850.00", false, "140850.00"],
    ["12,400", false, "12400.00"],
    ["25,15", false, "25.15"],
    ["1.234,56", false, "1234.56"],
    ["155.100", false, "155100.00"],
    ["1.234.567", false, "1234567.00"],
    ["6.450", true, "6.450"],
    ["0.500", false, "0.500"],
  ])("reads %s (three decimals: %s) as %s", (raw, threeDecimal, expected) => {
    expect(normaliseAmount(raw, threeDecimal)).toBe(expected);
  });

  it.each(["1,234.567", "1,2,3", "12.34.56", "1234,5678", "abc", ""])(
    "leaves %s unread when its separators are ambiguous",
    (raw) => {
      expect(normaliseAmount(raw)).toBeNull();
    },
  );
});

describe("amountsIn", () => {
  it("closes a space after a separator: 22, 800 is 22,800", () => {
    expect(amountsIn("22, 800").map((a) => a.value)).toEqual(["22800.00"]);
  });

  it("joins a total split across two boxes: 583. then 968", () => {
    expect(amountsIn("583. 968").map((a) => a.value)).toEqual(["583968.00"]);
  });

  it("does not join across unrelated numbers", () => {
    expect(amountsIn("5, 100 200").map((a) => a.raw)).toEqual(["5", "100", "200"]);
    expect(amountsIn("12. 50").map((a) => a.raw)).toEqual(["12", "50"]);
    expect(amountsIn("1, 250.50").map((a) => a.raw)).toEqual(["1", "250.50"]);
  });

  it("drops dates and times, and keeps an unreadable number in the list", () => {
    expect(amountsIn("45.00 14:22 04/12/2026 10.12.2025").map((a) => a.value)).toEqual(["45.00"]);
    expect(amountsIn("12 1,234.567").map((a) => a.value)).toEqual(["12.00", null]);
  });

  it("does not treat percentages or currency symbols as amounts", () => {
    expect(amountsIn("VAT 13% Rs 156.00").map((a) => a.value)).toEqual(["156.00"]);
    expect(amountsIn("$100.42").map((a) => a.value)).toEqual(["100.42"]);
    expect(amountsIn("25,15 €").map((a) => a.value)).toEqual(["25.15"]);
  });

  it("flags negative amounts", () => {
    expect(amountsIn("-Rs 60.00")[0]?.negative).toBe(true);
    expect(amountsIn("( 100, 000)")[0]?.negative).toBe(true);
    expect(amountsIn("Rs 60.00")[0]?.negative).toBe(false);
  });
});
