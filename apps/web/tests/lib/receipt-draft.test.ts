import type { ReceiptWithItems } from "@receipt-ocr/core";
import { describe, expect, it } from "vitest";
import {
  draftAmounts,
  draftChanges,
  draftFrom,
  draftProblems,
  type ReceiptDraft,
} from "@/lib/receipt-draft";

const LATEST = "2026-11-02";
const initial = draftFrom({
  merchant: "Test Shop",
  receiptDate: "2026-11-01",
  receiptDateCalendar: null,
  category: "Groceries",
  currency: null,
  subtotal: "10.00",
  total: "12.00",
} as ReceiptWithItems);
const edit = (fields: Partial<ReceiptDraft>) => ({ ...initial, ...fields });

describe("draftAmounts", () => {
  it("reads the amounts as typed, and leaves out one that can't be read", () => {
    expect(draftAmounts(edit({ tax: "2,00", tip: "1.5x" }))).toEqual({
      subtotal: "10.00",
      discount: null,
      serviceCharge: null,
      tax: "2.00",
      tip: null,
      total: "12.00",
    });
  });
});

describe("draftFrom", () => {
  it("shows whole amounts in a currency without decimals, and doesn't count them as changed", () => {
    const yen = draftFrom({ currency: "JPY", total: "1800.00" } as ReceiptWithItems);
    expect(yen.total).toBe("1800");
    expect(draftChanges(yen, yen, LATEST)).toEqual({});
  });
});

describe("draftChanges", () => {
  it("is empty for an untouched form, or a value typed back", () => {
    expect(draftChanges(initial, initial, LATEST)).toEqual({});
    expect(draftChanges(edit({ total: "12.00" }), initial, LATEST)).toEqual({});
  });

  it("holds only what changed", () => {
    expect(draftChanges(edit({ total: "13.00", currency: "EUR" }), initial, LATEST)).toEqual({
      total: "13.00",
      currency: "EUR",
    });
  });

  it("saves a BS entry as its AD day, and counts a half-typed one as unsaved work", () => {
    const bs = edit({ receiptDateCalendar: "bikram-sambat", receiptDateBs: "2080-04-10" });
    expect(draftChanges(bs, initial, LATEST)).toEqual({
      receiptDate: "2023-07-26",
      receiptDateCalendar: "bikram-sambat",
    });
    expect(draftChanges({ ...bs, receiptDateBs: "2080-4" }, initial, LATEST)).toHaveProperty(
      "receiptDate",
      "2080-4",
    );
  });

  it("leaves out a calendar without a date", () => {
    const undated = edit({ receiptDate: "" });
    expect(
      draftChanges(
        { ...undated, receiptDateCalendar: "bikram-sambat", receiptDateBs: "" },
        undated,
        LATEST,
      ),
    ).toEqual({});
  });
});

describe("draftProblems", () => {
  it("gives the server's words for changed amounts and currency it would refuse, in the form's order", () => {
    const problems = draftProblems(
      edit({ total: "abc", discount: "-1", currency: "US", tax: "1,50", tip: "" }),
      initial,
    );
    expect(problems).toEqual({
      currency: "Currency must be a 3-letter code, like USD.",
      discount: "Discount can't be negative.",
      total: "Total must be an amount, like 12.50.",
    });
    expect(Object.keys(problems)).toEqual(["currency", "discount", "total"]);
  });

  it("accepts a cleared field, and never questions one that wasn't touched", () => {
    expect(draftProblems(edit({ total: "" }), initial)).toEqual({});
    const odd = edit({ total: "odd" });
    expect(draftProblems(odd, odd)).toEqual({});
  });
});
