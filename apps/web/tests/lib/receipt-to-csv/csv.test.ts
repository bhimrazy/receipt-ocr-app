import { describe, expect, it } from "vitest";
import { csvFilename } from "@/lib/csv";
import { CSV_BOM, receiptCsv, receiptCsvFilename } from "@/lib/receipt-to-csv/csv";

const fields = {
  merchant: "Blue Door Bistro",
  date: "2026-10-21",
  currency: "USD",
  tax: "6.82",
  total: "100.42",
};

describe("receiptCsv", () => {
  it("writes a header and one row, starting with a UTF-8 byte order mark", () => {
    const csv = receiptCsv(fields);
    expect([...new TextEncoder().encode(csv).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(csv).toBe(
      `${CSV_BOM}merchant,receipt_date,currency,tax,total\nBlue Door Bistro,2026-10-21,USD,6.82,100.42\n`,
    );
  });

  it("writes amounts as plain dot-decimal numbers", () => {
    const csv = receiptCsv({ ...fields, tax: "1,40,850.5", total: "22, 800" });
    expect(csv.endsWith(",USD,140850.50,22800.00\n")).toBe(true);
    expect(receiptCsv({ ...fields, currency: "EUR", total: "25,15" })).toContain(
      ",EUR,6.82,25.15\n",
    );
    expect(receiptCsv({ ...fields, currency: "KWD", total: "6.450" })).toContain(
      ",KWD,6.82,6.450\n",
    );
  });

  it("keeps an unreadable amount as typed, and an empty box empty", () => {
    expect(receiptCsv({ ...fields, total: "n/a", tax: "" })).toContain(",USD,,n/a\n");
  });

  it("quotes commas and quotes, and keeps accents", () => {
    expect(receiptCsv({ ...fields, merchant: 'Café "Sol", Berlin' })).toContain(
      '"Café ""Sol"", Berlin",',
    );
  });

  it.each(['=HYPERLINK("http://x")', "+1+1", "-2+3", "@SUM(A1)"])(
    "guards a merchant that starts a formula: %s",
    (merchant) => {
      const data = receiptCsv({ ...fields, merchant }).split("\n")[1]!;
      expect(
        data.startsWith(`'${merchant}`) || data.startsWith(`"'${merchant.replace(/"/g, '""')}`),
      ).toBe(true);
    },
  );

  it("keeps a line break from starting a second row", () => {
    expect(receiptCsv({ ...fields, merchant: "Blue\nDoor" }).split("\n")).toHaveLength(3);
  });
});

describe("receiptCsvFilename", () => {
  it("follows the app's csvFilename rule", () => {
    expect(receiptCsvFilename("Blue Door Bistro")).toBe(csvFilename("receipt", "Blue Door Bistro"));
    expect(receiptCsvFilename("Blue Door Bistro")).toMatch(
      /^receipt-blue-door-bistro-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    expect(receiptCsvFilename("")).toMatch(/^receipt-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});
