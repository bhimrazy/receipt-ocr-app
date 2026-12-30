import type { ReceiptWithItems } from "@receipt-ocr/core";
import { describe, expect, it } from "vitest";
import {
  draftChanges,
  draftFrom,
  draftGap,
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

describe("draftGap", () => {
  const items = [{ totalPrice: "10.00" }] as ReceiptWithItems["items"];

  it("checks the amounts as typed", () => {
    expect(draftGap(initial, items)).toMatchObject({ sum: 10, total: 12 });
    expect(draftGap(edit({ tax: "1" }), items)).toMatchObject({ sum: 11, total: 12 });
    expect(draftGap(edit({ tax: "2,00" }), items)).toBeNull();
    expect(draftGap(edit({ subtotal: "" }), items)).toMatchObject({ sum: 10 });
  });

  it("waits while an amount can't be read", () => {
    expect(draftGap(edit({ tax: "1.5x" }), items)).toBeNull();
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
