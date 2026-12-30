import type { ReceiptExtraction } from "@receipt-ocr/ai";
import { describe, expect, it } from "vitest";
import { storedExtraction } from "../src/extraction-fields";
import { REPEATED_ITEMS_LIMIT } from "../src/review-reasons";

const UPLOAD_DAY = "2026-11-10";

type Date3 = NonNullable<ReceiptExtraction["dates"]>[number];
const printed = (text: string, label: string | null = null): Date3 => ({
  text,
  label,
  calendar: null,
  role: "transaction",
});

/** A v3 reply for an NPR restaurant bill that balances: 1000 + 100 service + 143 VAT = 1243. */
const reply = (overrides: Partial<ReceiptExtraction> = {}): ReceiptExtraction => ({
  merchant: "Test Momo House",
  receiptDate: null,
  dates: [printed("15/07/2082", "Miti")],
  invoiceNumber: "B-1042",
  merchantTaxId: "999000001",
  category: "Meals",
  currency: "NPR",
  subtotal: 1000,
  discount: null,
  serviceCharge: 100,
  tax: 143,
  tip: null,
  total: 1243,
  confidence: 0.9,
  items: [
    { name: "Buff Momo", quantity: 2, unitPrice: 300, totalPrice: 600, confidence: 0.9 },
    { name: "Masala Tea", quantity: 4, unitPrice: 100, totalPrice: 400, confidence: 0.9 },
  ],
  ...overrides,
});

describe("storedExtraction", () => {
  it("converts a BS-only date, tags the calendar and needs no review", () => {
    const stored = storedExtraction(reply(), UPLOAD_DAY);
    expect(stored).toMatchObject({
      receiptDate: "2025-11-01",
      receiptDateCalendar: "bikram-sambat",
      reviewReasons: [],
    });
  });

  it("stores the AD date when a Miti beside it agrees", () => {
    const dates = [printed("10/21/2026", "Date"), printed("04/07/2083", "Miti")];
    const stored = storedExtraction(reply({ dates, receiptDate: "2026-10-21" }), UPLOAD_DAY);
    expect(stored).toMatchObject({
      receiptDate: "2026-10-21",
      receiptDateCalendar: "bikram-sambat",
      reviewReasons: [],
    });
  });

  it("flags an AD date and a Miti that disagree, keeping the Miti for NPR", () => {
    const dates = [printed("10/21/2026", "Date"), printed("09/07/2083", "Miti")];
    const stored = storedExtraction(reply({ dates }), UPLOAD_DAY);
    expect(stored.receiptDate).toBe("2026-10-26");
    expect(stored.reviewReasons).toEqual(["date_conflict"]);
  });

  it("flags day/month order it can't settle, storing the model's reading", () => {
    const dates = [printed("05/06/2026", "Date")];
    const stored = storedExtraction(reply({ dates, receiptDate: "2026-06-05" }), UPLOAD_DAY);
    expect(stored).toMatchObject({ receiptDate: "2026-06-05", receiptDateCalendar: "gregory" });
    expect(stored.reviewReasons).toEqual(["date_ambiguous"]);
  });

  it("trusts the model's order when it is the currency's, and its reading of a date it can't parse", () => {
    const stored = (text: string, currency: string) =>
      storedExtraction(
        reply({ dates: [printed(text, "Date")], receiptDate: "2026-06-05", currency }),
        UPLOAD_DAY,
      );
    expect(stored("06/05/2026", "USD")).toMatchObject({
      receiptDate: "2026-06-05",
      reviewReasons: [],
    });
    expect(stored("5 czerwca 2026", "PLN")).toMatchObject({
      receiptDate: "2026-06-05",
      receiptDateCalendar: null,
      reviewReasons: ["date_ambiguous"],
    });
  });

  it("ignores a due date and a fiscal-year token when deciding the date", () => {
    const dates = [
      printed("FY 2082/83"),
      printed("15/07/2082", "Miti"),
      { ...printed("30/08/2082", "Due Date"), role: "other" as const },
    ];
    expect(storedExtraction(reply({ dates }), UPLOAD_DAY).receiptDate).toBe("2025-11-01");
  });

  it("adds a reason for each of merchant, total and currency the model couldn't read", () => {
    const stored = storedExtraction(
      reply({ merchant: null, total: null, currency: null }),
      UPLOAD_DAY,
    );
    expect(stored).toMatchObject({ merchant: null, total: null, currency: null });
    expect(stored.reviewReasons).toEqual(["no_merchant", "no_total", "no_currency"]);
  });

  /** Nothing the app could mistake for a reading: no upload day, no 0, no USD. */
  const UNREAD = {
    merchant: null,
    receiptDate: null,
    receiptDateCalendar: null,
    invoiceNumber: null,
    merchantTaxId: null,
    currency: null,
    subtotal: null,
    discount: null,
    serviceCharge: null,
    tax: null,
    tip: null,
    total: null,
  };

  it("stores null, never a default, for every field the model returned as unreadable", () => {
    const stored = storedExtraction(
      reply({
        merchant: null,
        receiptDate: null,
        dates: [],
        invoiceNumber: null,
        merchantTaxId: null,
        currency: null,
        subtotal: null,
        discount: null,
        serviceCharge: null,
        tax: null,
        tip: null,
        total: null,
      }),
      UPLOAD_DAY,
    );
    expect(stored).toMatchObject(UNREAD);
    expect(stored.reviewReasons).toEqual(["no_merchant", "no_date", "no_total", "no_currency"]);
  });

  it("stores no date when the model gives one but copied none from the receipt", () => {
    const due: Date3 = { ...printed("2026-12-01", "Due date"), role: "other" };
    for (const dates of [[], [due]]) {
      const stored = storedExtraction(reply({ receiptDate: UPLOAD_DAY, dates }), UPLOAD_DAY);
      expect(stored.receiptDate).toBeNull();
      expect(stored.reviewReasons).toContain("no_date");
    }
  });

  it("stores null for fields an older reply leaves out or fills with blanks", () => {
    // A v1 or v2 reply (raw_json from before v3) has no dates, bill number, tax id, discount or service charge.
    const old = {
      merchant: "  ",
      receiptDate: null,
      category: "Meals",
      currency: " ",
      subtotal: null,
      tax: null,
      tip: null,
      total: Number.NaN,
      confidence: 0.4,
      items: [],
    } as unknown as ReceiptExtraction;
    const stored = storedExtraction(old, UPLOAD_DAY);
    expect(stored).toMatchObject(UNREAD);
    expect(stored.reviewReasons).toEqual(["no_merchant", "no_date", "no_total", "no_currency"]);
  });

  it("keeps a total read as zero and flags it, since the model may have written 0 for an unreadable one", () => {
    const stored = storedExtraction(
      reply({ subtotal: null, serviceCharge: null, tax: null, total: 0, items: [] }),
      UPLOAD_DAY,
    );
    expect(stored.total).toBe("0");
    expect(stored.reviewReasons).toEqual(["zero_total"]);
  });

  it("keeps a currency that isn't an ISO code out, instead of guessing one", () => {
    for (const currency of ["Rs", "$", "N/A", "rupees"]) {
      expect(storedExtraction(reply({ currency }), UPLOAD_DAY).currency).toBeNull();
    }
  });

  it("drops a bill number that is the seller's PAN, whatever its spacing", () => {
    const stored = storedExtraction(
      reply({ invoiceNumber: "999 000 001", merchantTaxId: "999000001" }),
      UPLOAD_DAY,
    );
    expect(stored.invoiceNumber).toBeNull();
    expect(stored.merchantTaxId).toBe("999000001");
  });

  it("keeps a bill number with prefixes and a fiscal-year part as printed", () => {
    const stored = storedExtraction(reply({ invoiceNumber: " SI-0042-82/83 " }), UPLOAD_DAY);
    expect(stored.invoiceNumber).toBe("SI-0042-82/83");
  });

  it("balances service charge plus VAT, and flags a total that doesn't", () => {
    expect(storedExtraction(reply(), UPLOAD_DAY).reviewReasons).toEqual([]);
    expect(storedExtraction(reply({ serviceCharge: null }), UPLOAD_DAY).reviewReasons).toEqual([
      "totals_mismatch",
    ]);
  });

  it("accepts a total rounded to the rupee", () => {
    const stored = storedExtraction(reply({ tax: 143.4, total: 1243 }), UPLOAD_DAY);
    expect(stored.reviewReasons).toEqual([]);
  });

  it("stores a signed discount as a positive amount", () => {
    const stored = storedExtraction(
      reply({ discount: -50, serviceCharge: null, tax: null, total: 950 }),
      UPLOAD_DAY,
    );
    expect(stored.discount).toBe("50");
    expect(stored.reviewReasons).toEqual([]);
  });

  it("numbers items in printed order", () => {
    const stored = storedExtraction(reply(), UPLOAD_DAY);
    expect(stored.items.map((item) => [item.position, item.name])).toEqual([
      [0, "Buff Momo"],
      [1, "Masala Tea"],
    ]);
  });

  it("reads a v2 reply, with no printed dates, from the model's AD reading", () => {
    const v2: ReceiptExtraction = {
      merchant: "Blue Door Bistro",
      receiptDate: "2026-10-21",
      category: "Meals",
      currency: "USD",
      subtotal: 10,
      tax: 1,
      tip: null,
      total: 11,
      confidence: 0.95,
      items: [],
    };
    const stored = storedExtraction(v2, UPLOAD_DAY);
    expect(stored).toMatchObject({
      receiptDate: "2026-10-21",
      receiptDateCalendar: null,
      invoiceNumber: null,
      discount: null,
      reviewReasons: [],
    });
  });

  it("flags an item list that loops, and keeps every line as read", () => {
    const tea = {
      name: "Masala Tea",
      quantity: 1,
      unitPrice: 100,
      totalPrice: 100,
      confidence: 0.9,
    };
    const looped = storedExtraction(
      reply({ items: Array.from({ length: REPEATED_ITEMS_LIMIT }, () => tea) }),
      UPLOAD_DAY,
    );
    expect(looped.reviewReasons).toContain("repeated_items");
    expect(looped.items).toHaveLength(REPEATED_ITEMS_LIMIT);
    const fewer = storedExtraction(
      reply({ items: Array.from({ length: REPEATED_ITEMS_LIMIT - 1 }, () => tea) }),
      UPLOAD_DAY,
    );
    expect(fewer.reviewReasons).not.toContain("repeated_items");
  });

  it("drops a date after the upload day", () => {
    const stored = storedExtraction(reply({ dates: [printed("11/20/2026", "Date")] }), UPLOAD_DAY);
    expect(stored.receiptDate).toBeNull();
    expect(stored.reviewReasons).toEqual(["date_implausible"]);
  });
});
