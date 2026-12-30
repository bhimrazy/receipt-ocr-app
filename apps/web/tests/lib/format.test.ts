import { describe, expect, it } from "vitest";
import {
  formatAmount,
  formatReceiptDate,
  formatReceiptMoney,
  formatTimeUntil,
  money,
  pct,
  receiptDateParts,
} from "@/lib/format";

describe("money", () => {
  it("formats decimal strings from numeric columns", () => {
    expect(money("11.00")).toBe("$11.00");
    expect(money(11)).toBe("$11.00");
  });

  it("honours the currency", () => {
    expect(money("11.00", "EUR")).toContain("11.00");
  });

  it("treats null, undefined, and unparseable values as zero", () => {
    expect(money(null)).toBe("$0.00");
    expect(money(undefined)).toBe("$0.00");
    expect(money("not a number")).toBe("$0.00");
  });
});

describe("formatAmount", () => {
  it("writes a plain amount with no symbol, and nothing for no amount", () => {
    expect(formatAmount("1234.5")).toBe("1,234.50");
    expect(formatAmount(null)).toBeNull();
  });
});

describe("formatReceiptMoney", () => {
  it("adds the symbol only for a currency that was read, never a default one", () => {
    expect(formatReceiptMoney("12.5", "USD")).toBe("$12.50");
    expect(formatReceiptMoney("12.5", null)).toBe("12.50");
    expect(formatReceiptMoney("1200.00", "JPY")).toBe("¥1,200");
    expect(formatReceiptMoney("10.5", "JPY")).toBe("¥10.50");
    expect(formatReceiptMoney(null, null)).toBeNull();
    expect(formatReceiptMoney(null, "USD")).toBeNull();
  });
});

describe("pct", () => {
  it("renders a 0–1 confidence as a percentage", () => {
    expect(pct("0.9500")).toBe("95%");
    expect(pct(1)).toBe("100%");
    expect(pct(0)).toBe("0%");
  });

  it("treats missing confidence as zero", () => {
    expect(pct(null)).toBe("0%");
    expect(pct(undefined)).toBe("0%");
  });
});

describe("formatTimeUntil", () => {
  const now = new Date("2026-11-04T17:30:00Z");
  it("uses minutes under an hour and whole hours above", () => {
    expect(formatTimeUntil(new Date("2026-11-04T17:31:00Z"), now)).toBe("in 1 minute");
    expect(formatTimeUntil(new Date("2026-11-04T18:15:00Z"), now)).toBe("in 45 minutes");
    expect(formatTimeUntil(new Date("2026-11-05T00:00:00Z"), now)).toBe("in 6 hours");
  });
  it("switches to days past 48 hours, rounding up", () => {
    expect(formatTimeUntil(new Date("2026-11-06T17:30:00Z"), now)).toBe("in 48 hours");
    expect(formatTimeUntil(new Date("2026-11-06T18:30:00Z"), now)).toBe("in 3 days");
    expect(formatTimeUntil(new Date("2026-12-01T00:00:00Z"), now)).toBe("in 27 days");
  });
  it("never says zero or a past time", () => {
    expect(formatTimeUntil(new Date("2026-11-04T17:00:00Z"), now)).toBe("in 1 minute");
  });
});

describe("formatReceiptDate", () => {
  it("shows a receipt that printed Bikram Sambat in BS first, with the AD day", () => {
    expect(formatReceiptDate("2023-07-25", "bikram-sambat")).toBe("9 Shrawan 2080 · 25 Jul 2023");
    expect(receiptDateParts("2023-07-25", "bikram-sambat")).toEqual({
      bs: "9 Shrawan 2080",
      ad: "25 Jul 2023",
    });
  });

  it("shows every other receipt in AD only", () => {
    expect(formatReceiptDate("2023-07-25", "gregory")).toBe("25 Jul 2023");
    expect(formatReceiptDate("2023-07-25", null)).toBe("25 Jul 2023");
    expect(formatReceiptDate(null, "bikram-sambat")).toBeNull();
  });
});
