import { csvFilename, row } from "../csv-cells";
import { isThreeDecimal, normaliseAmount } from "./amount";

/** Excel on Windows reads a UTF-8 file as ANSI without it (`Bäckerei` breaks); other readers skip it. */
export const CSV_BOM = "\uFEFF";

export const RECEIPT_CSV_HEADERS = [
  "merchant",
  "receipt_date",
  "currency",
  "tax",
  "total",
] as const;

/** What the visitor sees in the four boxes, as typed. A box left empty stays an empty cell. */
export type CsvFields = {
  merchant: string;
  date: string;
  currency: string;
  tax: string;
  total: string;
};

/** A typed amount as a plain number (`22,800` becomes `22800.00`), or as typed when it can't be read. */
function plainAmount(typed: string, currency: string): string {
  const text = typed.trim();
  return normaliseAmount(text.replace(/^[^\d]+|[^\d]+$/g, ""), isThreeDecimal(currency)) ?? text;
}

/** One header row and one data row, with the BOM. Amounts are dot-decimal numbers with no grouping. */
export function receiptCsv(fields: CsvFields): string {
  const currency = fields.currency.trim();
  const data = [
    fields.merchant.trim(),
    fields.date.trim(),
    currency,
    plainAmount(fields.tax, currency),
    plainAmount(fields.total, currency),
  ];
  return `${CSV_BOM}${row([...RECEIPT_CSV_HEADERS])}\n${row(data)}\n`;
}

export const receiptCsvFilename = (merchant: string) => csvFilename("receipt", merchant);
