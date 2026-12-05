import { csvFilename, row } from "../csv-cells";
import { normaliseAmount } from "@receipt-ocr/vision";

/** Excel on Windows reads a UTF-8 file as ANSI without it (`Bäckerei` breaks); other readers skip it. */
export const CSV_BOM = "﻿";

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

const PLAIN = /^-?\d+(\.\d+)?$/;

/**
 * The amount as the visitor sees it, as a plain number where that is certain. A plain number goes
 * through untouched (`6.450` stays `6.450`, `12.345` stays `12.345`, the sign stays). Separators are
 * only rewritten where they are evident: both kinds, a repeated kind, or a lone comma before one or
 * two digits (`25,15`). Parentheses mean negative. Anything else is exported as typed.
 */
function plainAmount(typed: string): string {
  const text = typed.trim();
  if (PLAIN.test(text)) return text;
  const negative = /^\(.*\)$/.test(text) || /^[-−]/.test(text);
  const body = text
    .replace(/^[-−(\s]+|[)\s]+$/g, "")
    .replace(/^(?:[$€£¥₹]|[A-Za-z]{1,3}\.?)\s*|\s*(?:[$€£¥₹]|[A-Za-z]{1,3}\.?)$/g, "")
    .replace(/(?<=\d)\s(?=\d{3}(?!\d))/g, "");
  if (!/^\d[\d.,]*$/.test(body)) return text;
  const sign = negative ? "-" : "";
  if (PLAIN.test(body)) return `${sign}${body}`;
  const dots = body.split(".").length - 1;
  const commas = body.split(",").length - 1;
  const evident = (dots > 0 && commas > 0) || dots > 1 || commas > 1 || /^\d+,\d{1,2}$/.test(body);
  const value = evident ? normaliseAmount(body) : null;
  return value === null ? text : `${sign}${value}`;
}

/** One header row and one data row, with the BOM. */
export function receiptCsv(fields: CsvFields): string {
  const data = [
    fields.merchant.trim(),
    fields.date.trim(),
    fields.currency.trim(),
    plainAmount(fields.tax),
    plainAmount(fields.total),
  ];
  return `${CSV_BOM}${row([...RECEIPT_CSV_HEADERS])}\n${row(data)}\n`;
}

export const receiptCsvFilename = (merchant: string) => csvFilename("receipt", merchant);
