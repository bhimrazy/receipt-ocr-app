import { describe, expect, it } from "vitest";
import { csvFilename } from "@/lib/csv";
import { CSV_BOM } from "@/lib/csv-cells";
import { receiptCsv, receiptCsvFilename } from "@/lib/receipt-to-csv/csv";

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

  it("writes evident groupings as plain dot-decimal numbers", () => {
    const row = (over: Partial<typeof fields>) => receiptCsv({ ...fields, ...over }).split("\n")[1];
    expect(row({ tax: "1,40,850.5", total: "$1,234.56" })).toBe(
      "Blue Door Bistro,2026-10-21,USD,140850.50,1234.56",
    );
    expect(row({ total: "25,15" })).toBe("Blue Door Bistro,2026-10-21,USD,6.82,25.15");
    expect(row({ total: "1.234,56" })).toBe("Blue Door Bistro,2026-10-21,USD,6.82,1234.56");
  });

  it("exports what the visitor saw: a plain number, its sign and its decimals stay", () => {
    const total = (typed: string) =>
      receiptCsv({ ...fields, total: typed })
        .split("\n")[1]!
        .split(",")[4];
    expect(total("-45.00")).toBe("-45.00");
    expect(total("(45.00)")).toBe("-45.00");
    expect(total("12.345")).toBe("12.345");
    expect(total("6.450")).toBe("6.450");
    expect(total("22800")).toBe("22800");
    expect(total("0.500")).toBe("0.500");
  });

  it("joins a space grouping of three digits but not other spacing", () => {
    const total = (typed: string) => receiptCsv({ ...fields, total: typed }).split("\n")[1]!;
    expect(total("1 250")).toMatch(/,1250$/);
    expect(total("1 250 000")).toMatch(/,1250000$/);
    expect(total("12 50")).toBe("Blue Door Bistro,2026-10-21,USD,6.82,12 50");
  });

  it("leaves an ambiguous single separator as typed", () => {
    const total = (typed: string) => receiptCsv({ ...fields, total: typed }).split("\n")[1]!;
    expect(total("22, 800")).toBe('Blue Door Bistro,2026-10-21,USD,6.82,"22, 800"');
    expect(total("12,345")).toBe('Blue Door Bistro,2026-10-21,USD,6.82,"12,345"');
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
