import type { ReceiptWithItems } from "@receipt-ocr/core";
import { describe, expect, it } from "vitest";
import { formatReceiptMoney } from "@/lib/format";
import { totalsGap } from "@receipt-ocr/core/review-reasons";
import {
  checksFor,
  fieldMarks,
  firstToCorrect,
  likelyAnswer,
  linesOffSubtotal,
  shortReason,
  stillOff,
  totalsVerdict,
  totalsView,
  type TotalsInput,
} from "@/lib/receipt-checks";

const receipt = (fields: Partial<ReceiptWithItems> & { lines?: string[] }) => {
  const { lines = [], ...rest } = fields;
  return {
    confidence: "0.98",
    currency: "USD",
    imageObjectKey: "r.jpg",
    merchant: "Test Shop",
    receiptDate: "2026-11-01",
    reviewReasons: [],
    subtotal: null,
    tax: null,
    tip: null,
    discount: null,
    serviceCharge: null,
    total: null,
    ...rest,
    items: lines.map((totalPrice) => ({ totalPrice, confidence: "0.99" })),
  } as unknown as ReceiptWithItems;
};

const money = (value: string | null) => (value === null ? null : `$${value}`);

describe("checksFor", () => {
  it("is empty when no check failed, whatever the confidence", () => {
    expect(
      checksFor(receipt({ confidence: "0.5", lines: ["10.00"], total: "12.00" }), money),
    ).toEqual([]);
  });

  it("explains a totals mismatch with the sum it expected, and mentions rounding only for a gap under 1.00", () => {
    const check = (total: string) =>
      checksFor(receipt({ reviewReasons: ["totals_mismatch"], lines: ["10.00"], total }), money);
    expect(check("12.00")).toEqual([
      "The amounts add up to $10.00, but the total says $12.00. Check the numbers against the photo.",
    ]);
    expect(check("10.01")).toEqual([
      "The amounts add up to $10.00, but the total says $10.01. Rounding can explain a gap this small; otherwise check the numbers against the photo.",
    ]);
  });

  it("compares with the paper receipt when the file can't be shown", () => {
    expect(
      checksFor(
        receipt({ reviewReasons: ["repeated_items", "date_conflict"] }),
        money,
        "paper receipt",
      ),
    ).toEqual([
      "The same line items are listed many times in a row, which can happen when the photo is misread. Check them against the paper receipt.",
      "The dates printed on the receipt don't agree. Check the date against the paper receipt.",
    ]);
  });

  it("names the file a PDF was uploaded as, and keeps unknown reasons visible", () => {
    expect(
      checksFor(
        receipt({ imageObjectKey: "r.pdf", reviewReasons: ["date_conflict", "something_new"] }),
        money,
      ),
    ).toEqual([
      "The dates printed on the receipt don't agree. Check the date against the PDF.",
      "Something on this receipt needs a check. Compare it with the PDF.",
    ]);
  });

  it("asks for a check of a total read as zero", () => {
    expect(checksFor(receipt({ reviewReasons: ["zero_total"], total: "0.00" }), money)).toEqual([
      "The total was read as $0.00. Some receipts really are zero; otherwise compare the total with the photo.",
    ]);
    expect(shortReason(["zero_total"])).toBe("Total is zero");
  });

  it("explains the legacy low-confidence flag with the score", () => {
    expect(
      checksFor(receipt({ confidence: "0.62", reviewReasons: ["low_confidence"] }), money),
    ).toEqual(["Overall confidence is 62%. Compare the merchant, date and total with the photo."]);
  });

  it("asks for a check of an item list that repeats", () => {
    expect(checksFor(receipt({ reviewReasons: ["repeated_items"] }), money)).toEqual([
      "The same line items are listed many times in a row, which can happen when the photo is misread. Check them against the photo.",
    ]);
    expect(shortReason(["repeated_items"])).toBe("Items repeat");
  });
});

describe("totalsView", () => {
  const view = (fields: Parameters<typeof receipt>[0]) => {
    const r = receipt({ reviewReasons: ["totals_mismatch"], ...fields });
    return totalsView(r, (value) => formatReceiptMoney(value, r.currency));
  };

  it("names what was added, and gives the sum and the difference", () => {
    expect(
      view({
        subtotal: "1000.00",
        discount: "100.00",
        tax: "128.70",
        tip: "10.00",
        total: "1250.55",
        serviceCharge: "90.00",
      }),
    ).toEqual({
      sumLabel: "Subtotal + service charge + tax + tip",
      sum: "$1,228.70",
      gapLabel: "Total is higher by",
      gap: "$21.85",
      note: null,
    });
    expect(
      view({ subtotal: "1000.00", discount: "100.00", tax: "117.00", total: "890.00" }),
    ).toMatchObject({ sumLabel: "Subtotal − discount", gapLabel: "Total is lower by" });
    expect(view({ lines: ["10.00", "5.00"], total: "14.99" })).toMatchObject({
      sumLabel: "Line items",
      sum: "$15.00",
      gapLabel: "Total is lower by",
      gap: "$0.01",
    });
  });

  it("claims no direction when tax-inclusive prices would turn it around", () => {
    expect(view({ lines: ["1000.00"], tax: "115.04", total: "1080.00" })).toEqual({
      sumLabel: "Line items + tax",
      sum: "$1,115.04",
      gapLabel: "Total is off by",
      gap: "$35.04",
      note: null,
    });
  });

  it("says how many lines had no price to count", () => {
    expect(
      view({ lines: ["10.00", null, null] as unknown as string[], total: "14.99" })?.note,
    ).toBe("2 lines have no price and aren't counted.");
  });

  it("shows no decimals for a currency without them, unless some were read", () => {
    expect(view({ currency: "JPY", subtotal: "1000.00", total: "1200.00" })).toMatchObject({
      sum: "¥1,000",
      gap: "¥200",
    });
    expect(view({ currency: "JPY", subtotal: "1000.00", total: "1000.50" })).toMatchObject({
      sum: "¥1,000",
      gap: "¥0.50",
    });
  });

  it("shows no numbers it can't back up", () => {
    // No priced line and no subtotal: the tax alone isn't a sum.
    const unpriced = {
      lines: [null] as unknown as string[],
      tax: "1.00",
      total: "9.99",
      reviewReasons: ["totals_mismatch"],
    };
    expect(view(unpriced)).toBeNull();
    expect(checksFor(receipt(unpriced), money)).toEqual([
      "The line items have no prices, so the total couldn't be checked. Compare it with the photo.",
    ]);
    // Flagged, but the stored numbers agree now.
    const agrees = { subtotal: "9.99", total: "9.99", reviewReasons: ["totals_mismatch"] };
    expect(view(agrees)).toBeNull();
    expect(checksFor(receipt(agrees), money)).toEqual([
      "The amounts need a check. Compare them with the photo.",
    ]);
    expect(fieldMarks(receipt(agrees))).toEqual({ total: "Check the total" });
    // Doesn't add up, but nothing flagged it.
    expect(view({ subtotal: "5.00", total: "9.99", reviewReasons: [] })).toBeNull();
  });
});

describe("stillOff", () => {
  const said = (fields: Parameters<typeof receipt>[0]) =>
    stillOff(totalsGap(receipt(fields)), money);

  it("says how far the total is from the rest, in the same words as the rows", () => {
    expect(said({ lines: ["10.00"], total: "42.00" })).toBe(
      "The total is still $32.00 higher than the other amounts.",
    );
    expect(said({ lines: ["10.00"], total: "9.50" })).toBe(
      "The total is still $0.50 lower than the other amounts.",
    );
    expect(said({ lines: ["1000.00"], tax: "115.04", total: "1080.00" })).toBe(
      "The total is still $35.04 off the other amounts.",
    );
  });

  it("says nothing when the amounts add up or can't be compared", () => {
    expect(said({ lines: ["10.00"], total: "10.00" })).toBeNull();
    expect(said({ lines: [null] as unknown as string[], total: "10.00" })).toBeNull();
  });
});

describe("totalsVerdict", () => {
  const amounts = (fields: Partial<TotalsInput>, ...lines: (string | null)[]): TotalsInput => ({
    subtotal: null,
    discount: null,
    serviceCharge: null,
    tax: null,
    tip: null,
    total: null,
    ...fields,
    items: lines.map((totalPrice) => ({ totalPrice })),
  });
  const said = (...args: Parameters<typeof amounts>) => {
    const { kind, title, detail } = totalsVerdict(amounts(...args), money);
    return [kind, title, detail];
  };

  it("names the lines first, with the one comparison that can be made", () => {
    expect(said({ subtotal: "10.00", total: "10.80", tax: "0.80" }, "9.00", "3.25")).toEqual([
      "warn",
      "Lines are $2.25 more than the subtotal",
      "2 lines add up to $12.25, subtotal says $10.00",
    ]);
    expect(said({ total: "20.00" }, "9.50")).toEqual([
      "warn",
      "The line is $10.50 less than the total",
      "1 line adds up to $9.50, total says $20.00",
    ]);
  });

  it("gives no difference when tax or a tip is in the total and there is no subtotal", () => {
    expect(said({ total: "20.00", tax: "1.50" }, "9.50", "1.00")).toEqual([
      "warn",
      "Lines don't match the total yet",
      "2 lines add up to $10.50",
    ]);
  });

  it("says how many lines have no amount to count", () => {
    expect(said({ subtotal: "10.00" }, "8.50", null)).toEqual([
      "warn",
      "Lines are $1.50 less than the subtotal",
      "2 lines add up to $8.50, subtotal says $10.00. 1 line isn't counted.",
    ]);
    const off = said({ subtotal: "10.00", tax: "0.80", total: "12.00" }, "10.00", null, null);
    expect(off[2]).toBe(
      "Lines match the subtotal. Check the tax and total. 2 lines aren't counted.",
    );
  });

  it("turns to the total once the lines match", () => {
    const off = amounts({ subtotal: "10.00", tax: "0.80", total: "12.00" }, "10.00");
    expect(totalsVerdict(off, money)).toEqual({
      kind: "warn",
      about: "total",
      title: "The total doesn't match yet",
      detail: "Lines match the subtotal. Check the tax and total.",
      still: "The total is still $1.20 higher than the other amounts.",
    });
  });

  it("says when everything matches, and shows a difference that only rounding explains", () => {
    expect(said({ subtotal: "10.00", tax: "0.80", total: "10.80" }, "4.00", "6.00")).toEqual([
      "ok",
      "Totals match",
      "2 lines add up to $10.00",
    ]);
    // The discount is one of the lines.
    expect(said({ discount: "1.00", total: "9.00" }, "10.00", "-1.00")[1]).toBe("Totals match");
    expect(said({ total: "30.00" }, "30.45")).toEqual([
      "ok",
      "Totals match after rounding",
      "1 line adds up to $30.45, total says $30.00",
    ]);
    expect(said({ total: "31.00", tax: "0.50" }, "30.50")[1]).toBe("Totals match");
  });

  it("claims nothing without numbers to compare", () => {
    expect(said({})).toEqual(["idle", "Nothing to add up yet", "No lines"]);
    expect(said({}, "5.00")[1]).toBe("No subtotal or total to compare with");
    expect(said({ total: "5.00" })).toEqual(["idle", "No lines to compare with the total", ""]);
    expect(said({ subtotal: "5.00" }, "5.00")[1]).toBe("Lines match the subtotal. No total yet");
  });
});

describe("linesOffSubtotal", () => {
  it("is said only against a printed subtotal", () => {
    const r = receipt({ lines: ["9.00", "3.25"], subtotal: "10.00", total: "10.00" });
    expect(linesOffSubtotal(r, money)).toBe("That is $2.25 more than the subtotal.");
    expect(linesOffSubtotal({ ...r, subtotal: null }, money)).toBeNull();
    expect(linesOffSubtotal({ ...r, subtotal: "12.25" }, money)).toBeNull();
  });
});

describe("likelyAnswer", () => {
  it("is correcting for a missing value, neither for a mismatch, confirming for a doubt", () => {
    expect(likelyAnswer(["totals_mismatch", "no_date"])).toBe("correct");
    expect(likelyAnswer(["date_implausible"])).toBe("correct");
    expect(likelyAnswer(["totals_mismatch", "date_ambiguous"])).toBeNull();
    expect(likelyAnswer(["date_conflict"])).toBe("confirm");
    expect(likelyAnswer(["zero_total", "repeated_items"])).toBe("confirm");
  });
});

describe("firstToCorrect", () => {
  it("is the first input a reason is about, in the form's order", () => {
    const first = (...reviewReasons: string[]) =>
      firstToCorrect(receipt({ reviewReasons } as Parameters<typeof receipt>[0]));
    expect(first("totals_mismatch", "no_currency", "date_conflict")).toBe("receiptDate");
    expect(first("totals_mismatch")).toBe("total");
    expect(first("repeated_items")).toBe("items");
    expect(first("low_confidence")).toBeUndefined();
  });

  it("is the line whose numbers disagree before the total, and not before a missing date", () => {
    const items = [
      { id: "a", needsCheck: false },
      { id: "b", needsCheck: true },
    ] as unknown as ReceiptWithItems["items"];
    const first = (...reviewReasons: string[]) =>
      firstToCorrect({ ...receipt({}), items, reviewReasons } as ReceiptWithItems);
    expect(first("totals_mismatch")).toEqual({ line: "b" });
    expect(first("totals_mismatch", "no_date")).toBe("receiptDate");
    // The total is what's missing, whatever the line says.
    expect(first("no_total")).toBe("total");
    expect(first("zero_total")).toBe("total");
  });
});

describe("fieldMarks", () => {
  it("marks the field each reason is about, the first reason for a field winning", () => {
    expect(
      fieldMarks(
        receipt({
          reviewReasons: [
            "no_merchant",
            "zero_total",
            "no_currency",
            "totals_mismatch",
            "repeated_items",
            "date_ambiguous",
            "date_conflict",
          ],
          subtotal: "5.00",
          total: "0.00",
        }),
      ),
    ).toEqual({
      merchant: "Not found",
      total: "Read as zero",
      currency: "Not found",
      items: "The same lines repeat",
      receiptDate: "Check this date",
    });
  });

  it("marks nothing for a reason about the whole receipt", () => {
    expect(
      fieldMarks(
        receipt({ reviewReasons: ["low_confidence", "possible_duplicate", "something_new"] }),
      ),
    ).toEqual({});
  });
});
