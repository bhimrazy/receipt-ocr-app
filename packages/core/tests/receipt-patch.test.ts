import { describe, expect, it } from "vitest";
import { receiptExtractionSchema } from "@receipt-ocr/ai";
import { storedExtraction } from "../src/extraction-fields";
import { MAX_ITEM_QUANTITY, MAX_RECEIPT_ITEMS, parseAmount } from "../src/receipt-fields";
import { parseReceiptPatch } from "../src/receipt-patch";

describe("parseAmount", () => {
  it.each([
    ["12.50", "12.50"],
    ["12.5", "12.50"],
    ["12,50", "12.50"],
    ["12,5", "12.50"],
    ["1,234", "1234.00"],
    ["1,234.56", "1234.56"],
    ["1,234,567", "1234567.00"],
    ["1,23,456.50", "123456.50"],
    ["1 234.50", "1234.50"],
    ["€5", "5.00"],
    ["$ 12.00", "12.00"],
    ["५००", "500.00"],
    ["-3", "-3.00"],
    ["\u22123", "-3.00"],
    ["12.", "12.00"],
    ["0", "0.00"],
    ["-0", "0.00"],
    ["007.10", "7.10"],
    [12.5, "12.50"],
    [0.1 + 0.2, "0.30"],
    [1234, "1234.00"],
    [9_999_999_999.99, "9999999999.99"],
  ])("reads %s as %s", (input, expected) => {
    expect(parseAmount(input)).toEqual({ value: expected });
  });

  it.each([null, undefined, "", "  "])("reads %s as empty", (input) => {
    expect(parseAmount(input)).toEqual({ value: null });
  });

  it.each([
    // A dot is always the decimal mark: three decimals are an error, never thousands.
    "1.234",
    "0.125",
    "12.500",
    "1.234.567",
    "1.234,56",
    "abc",
    "1e12",
    ",50",
    "1,2345",
    "1,234.567",
    "12,34,5",
    "1'234.50",
    "Rs 500",
    "5-",
    "--5",
    1.234,
    Number.NaN,
    true,
    {},
  ])("refuses %s", (input) => {
    expect(parseAmount(input)).toEqual({ error: "invalid" });
  });

  it("refuses an amount the column can't hold, and a negative one where it is not allowed", () => {
    expect(parseAmount("12345678901")).toEqual({ error: "too large" });
    for (const huge of [1e12, 1e13, 1e19, 1e22, -1e300]) {
      expect(parseAmount(huge)).toEqual({ error: "too large" });
    }
    expect(parseAmount(9_999_999_999.99)).toEqual({ value: "9999999999.99" });
    expect(parseAmount("-5", { negative: false })).toEqual({ error: "negative" });
  });
});

describe("parseReceiptPatch", () => {
  it("parses every editable field", () => {
    expect(
      parseReceiptPatch({
        merchant: "  Test Shop ",
        receiptDate: "2026-01-31",
        receiptDateCalendar: "bikram-sambat",
        category: "meals",
        currency: "npr",
        invoiceNumber: "SI-0042-81/82",
        merchantTaxId: "",
        subtotal: "1,000.00",
        tax: "130",
        tip: null,
        discount: "50,00",
        serviceCharge: "100",
        total: "1180",
      }),
    ).toEqual({
      patch: {
        merchant: "Test Shop",
        receiptDate: "2026-01-31",
        receiptDateCalendar: "bikram-sambat",
        category: "Meals",
        currency: "NPR",
        invoiceNumber: "SI-0042-81/82",
        merchantTaxId: null,
        subtotal: "1000.00",
        tax: "130.00",
        tip: null,
        discount: "50.00",
        serviceCharge: "100.00",
        total: "1180.00",
      },
    });
  });

  it("leaves out fields that weren't sent", () => {
    expect(parseReceiptPatch({ total: "12,50" })).toEqual({ patch: { total: "12.50" } });
    expect(parseReceiptPatch({})).toEqual({ patch: {} });
  });

  it.each<[unknown, string]>([
    [{ total: "abc" }, "Total must be an amount, like 12.50."],
    [{ subtotal: "€5x" }, "Subtotal must be an amount, like 12.50."],
    [{ discount: "-5" }, "Discount can't be negative."],
    [{ serviceCharge: "-1" }, "Service charge can't be negative."],
    [{ total: "1e12" }, "Total must be an amount, like 12.50."],
    [{ currency: "EURO" }, "Currency must be a 3-letter code, like USD."],
    [{ currency: "US$" }, "Currency must be a 3-letter code, like USD."],
    [{ category: "Bribes" }, "Unknown category."],
    [{ receiptDate: "2026-02-30" }, "Enter a real date from 2000 on, as YYYY-MM-DD."],
    [{ receiptDate: "31/01/2026" }, "Enter a real date from 2000 on, as YYYY-MM-DD."],
    [{ receiptDateCalendar: "bs" }, "The calendar must be gregory or bikram-sambat."],
    [{ merchant: "x".repeat(201) }, "Merchant can be at most 200 characters."],
    [{ invoiceNumber: "x".repeat(65) }, "Bill number can be at most 64 characters."],
    [{ merchantTaxId: 123456789 }, "Tax ID must be text."],
    // Postgres refuses a NUL in text, which would be a server error.
    [{ merchant: "Test\0Shop" }, "Merchant must be text."],
    [{ invoiceNumber: "SI-1\0" }, "Bill number must be text."],
    [{ merchantTaxId: "\0" }, "Tax ID must be text."],
    [{ status: "completed" }, "Unknown field: status"],
    [[1], "Send the changes as a JSON object."],
  ])("refuses %j: %s", (body, error) => {
    expect(parseReceiptPatch(body)).toEqual({ error });
  });
});

describe("parseReceiptPatch items", () => {
  const version = "2027-01-01T10:00:00.123Z";
  const line = { name: "Tea", quantity: "1", unitPrice: null, totalPrice: "10" };

  it("reads typed lines, with the version beside the patch", () => {
    expect(
      parseReceiptPatch({
        total: "5",
        items: [
          { id: "a", name: " Apples ", quantity: "0,750", unitPrice: "120", totalPrice: "90.5" },
          { name: "Discount", quantity: "", unitPrice: "", totalPrice: "-5" },
        ],
        version,
      }),
    ).toEqual({
      patch: { total: "5.00" },
      items: [
        { id: "a", name: "Apples", quantity: 0.75, unitPrice: "120.00", totalPrice: "90.50" },
        { name: "Discount", quantity: 1, unitPrice: null, totalPrice: "-5.00" },
      ],
      version: new Date(version),
    });
    expect(parseReceiptPatch({ items: [], version })).toMatchObject({ items: [] });
    expect(parseReceiptPatch({ total: "5", version })).toEqual({
      patch: { total: "5.00" },
      version: new Date(version),
    });
  });

  it.each<[unknown, string]>([
    [{ ...line, name: "  " }, "Add a name, or remove this line."],
    [{ ...line, name: "x".repeat(301) }, "Name can be at most 300 characters."],
    [{ ...line, name: "a\0b" }, "Name must be text."],
    [{ ...line, quantity: "0" }, "Quantity must be more than 0."],
    [{ ...line, quantity: "1,250" }, "Use a dot for decimals, like 1.25."],
    [{ ...line, unitPrice: "1.459" }, "Unit price can have at most 2 decimals."],
    [{ ...line, totalPrice: "ten" }, "Amount must be a number, like 12.50."],
    [{ ...line, totalPrice: "12345678901" }, "Amount is too large."],
    [{ ...line, confidence: 1 }, "Unknown field: confidence"],
    [{ ...line, totalPrice: undefined }, "totalPrice must be text or null."],
    [{ ...line, id: 7 }, "id must be text."],
  ])("refuses %j with its line number: %s", (bad, error) => {
    expect(parseReceiptPatch({ items: [line, bad], version })).toEqual({
      error: `Line 2: ${error}`,
    });
  });

  it("refuses a list without a version, one that is too long, and a version it can't read", () => {
    expect(parseReceiptPatch({ items: [line] })).toHaveProperty("error");
    expect(parseReceiptPatch({ items: [line], version: "yesterday" })).toHaveProperty("error");
    expect(parseReceiptPatch({ items: Array(MAX_RECEIPT_ITEMS + 1).fill(line), version })).toEqual({
      error: "A receipt can have up to 300 lines.",
    });
  });

  it("takes back every line the reader can store, unchanged", () => {
    const edges = [
      { quantity: 0.001, unitPrice: 9_999_999_999.99, totalPrice: -9_999_999_999.99 },
      { quantity: MAX_ITEM_QUANTITY, unitPrice: -0.01, totalPrice: 0 },
      { quantity: 1.2345, unitPrice: 1.459, totalPrice: 1e-7 },
      { quantity: 0, unitPrice: 1e12, totalPrice: 1e12 },
    ];
    const extraction = receiptExtractionSchema.parse({
      merchant: null,
      receiptDate: null,
      dates: [],
      invoiceNumber: null,
      merchantTaxId: null,
      category: "Other",
      currency: null,
      subtotal: null,
      discount: null,
      serviceCharge: null,
      tax: null,
      tip: null,
      total: null,
      confidence: 1,
      // The most lines and the longest names the reader's own schema lets through.
      items: Array.from({ length: 300 }, (_, i) => ({
        ...edges[i % edges.length]!,
        name: "\u0915".repeat(300),
        confidence: 1,
      })),
    });
    const column = (value: string | null) => value && Number(value).toFixed(2);
    const stored = storedExtraction(extraction, "2027-01-01").items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unitPrice: column(item.unitPrice),
      totalPrice: column(item.totalPrice),
    }));
    const typed = stored.map((item) => ({ ...item, quantity: String(item.quantity) }));
    expect(parseReceiptPatch({ items: typed, version })).toMatchObject({ items: stored });
  });
});
