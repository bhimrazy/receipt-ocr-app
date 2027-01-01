/**
 * Normalising the receipt fields `receipts` constrains, before they are
 * written. The bounds match the table's CHECKs, so a value that passes here
 * can't fail the write (the repository applies the date's upper bound in SQL,
 * against the row's own upload time). Client-safe: no server imports.
 */

import { asciiDigits } from "@receipt-ocr/calendar";

/** Earliest receipt date accepted, as in `receipts_receipt_date_check`. */
export const EARLIEST_RECEIPT_DATE = "2000-01-01";

/** The latest date a receipt uploaded at `createdAt` may carry: the day after its UTC upload day. */
export function latestReceiptDate(createdAt: Date | string): string {
  return new Date(new Date(createdAt).getTime() + 86_400_000).toISOString().slice(0, 10);
}

/**
 * Whether `value` is a real `YYYY-MM-DD` calendar day (years 100 to 9999), so
 * a `::date` cast can't throw on it. `2026-02-30` is not.
 */
export function isIsoDay(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * A real `YYYY-MM-DD` calendar day from 2000 on, else null. `2026-02-30`, a
 * day-first `14/09/26` and a timestamp are all null: nothing guesses an order.
 */
export function parseReceiptDate(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  return isIsoDay(text) && text >= EARLIEST_RECEIPT_DATE ? text : null;
}

/** Largest magnitude in cents a `numeric(12,2)` column holds: 9,999,999,999.99. */
const MAX_AMOUNT_CENTS = 999_999_999_999;

/**
 * An amount as a `numeric(12,2)` literal, or null when it is missing or would
 * overflow the column once rounded to cents. A misread barcode or card number
 * becomes "not read" instead of failing the whole receipt.
 */
export function storableAmount(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round(Math.abs(value) * 100) <= MAX_AMOUNT_CENTS ? String(value) : null;
}

/** Largest item quantity kept; anything above is a misread. */
export const MAX_ITEM_QUANTITY = 1_000_000;

/** An item quantity as `receipt_items.quantity` holds it, to 3 decimals; 1 when missing or implausible. */
export function storableQuantity(value: number | null | undefined): number {
  if (value == null) return 1;
  const quantity = Math.round(value * 1000) / 1000;
  return quantity > 0 && quantity <= MAX_ITEM_QUANTITY ? quantity : 1;
}

/** An ISO 4217-shaped code in upper case, else null (shown as USD, as before). */
export function parseCurrency(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase() ?? "";
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

/** A typed value as it is stored, or why it can't be. */
export type Parsed<T> = { value: T } | { error: string };

/** `numeric(12,2)`: at most 10 digits before the point. */
const MAX_INTEGER_DIGITS = 10;

/**
 * A typed amount as a `numeric(12,2)` literal (`"1234.50"`), null for an empty field, or an error. Spaces and
 * currency symbols are dropped. A dot is always the decimal mark, with at most 2 decimals. Commas group thousands,
 * Western or Indian (`1,234,567`, `1,23,456.50`). The one other comma read is a decimal comma that can't be a
 * grouping (`12,50`). Anything else, exponents included, is an error: never a guess. A pasted minus sign and a
 * trailing dot (`12.`) are fine.
 */
export function parseAmount(input: unknown, { negative = true } = {}): Parsed<string | null> {
  if (input === null || input === undefined) return { value: null };
  if (typeof input === "number") return fromNumber(input, negative);
  if (typeof input !== "string") return { error: "invalid" };
  const text = asciiDigits(input)
    .replace(/[\s\p{Sc}]/gu, "")
    .replace("\u2212", "-");
  if (text === "") return { value: null };
  const match =
    /^(-?)(\d{1,3}(?:,\d{2,3})*,\d{3}|\d+)(?:\.(\d{0,2}))?$/.exec(text) ??
    /^(-?)(\d+),(\d{1,2})$/.exec(text);
  if (!match) return { error: "invalid" };
  const [, sign = "", whole = "", fraction = ""] = match;
  return literal(sign, whole.replaceAll(",", ""), fraction, negative);
}

/** A JSON number is already a value, never read through the grouping rules. */
function fromNumber(value: number, negative: boolean): Parsed<string | null> {
  if (!Number.isFinite(value)) return { error: "invalid" };
  // Past this, cents stop being exact and print as `1e+21`.
  if (Math.abs(value) >= 1e13) return { error: "too large" };
  const cents = Math.round(value * 100);
  // Large amounts pick up float noise when multiplied, so they are compared after dividing back.
  if (Math.abs(value * 100 - cents) > 1e-6 && cents / 100 !== value) return { error: "invalid" };
  const digits = String(Math.abs(cents)).padStart(3, "0");
  return literal(cents < 0 ? "-" : "", digits.slice(0, -2), digits.slice(-2), negative);
}

function literal(
  sign: string,
  integer: string,
  fraction: string,
  negative: boolean,
): Parsed<string | null> {
  const whole = integer.replace(/^0+(?=\d)/, "");
  if (whole.length > MAX_INTEGER_DIGITS) return { error: "too large" };
  const value = `${whole}.${fraction.padEnd(2, "0")}`;
  if (value === "0.00") return { value };
  if (sign && !negative) return { error: "negative" };
  return { value: `${sign}${value}` };
}

/**
 * A typed item quantity, 1 for an empty field, or the problem as a sentence. Not `parseAmount`, which reads `0,750`
 * as 750: here `0,750` and `1,25` are decimals, and `1,250`, which could be either, is refused.
 */
export function parseQuantity(input: unknown): Parsed<number> {
  if (input === null || input === undefined) return { value: 1 };
  const invalid = { error: "Quantity must be a number, like 2 or 1.25." };
  if (typeof input !== "string" && typeof input !== "number") return invalid;
  let text = asciiDigits(String(input)).replace(/\s/g, "");
  if (text === "") return { value: 1 };
  text = text.replace(/^-?(?=[.,]\d)/, "$&0"); // `.5` is 0.5
  if (/^-?(0,\d{1,3}|\d+,\d{1,2})$/.test(text)) text = text.replace(",", ".");
  if (/^-?\d[\d.]*,[\d.,]*$/.test(text)) return { error: "Use a dot for decimals, like 1.25." };
  const match = /^-?\d+(?:\.(\d*))?$/.exec(text);
  if (!match) return invalid;
  if ((match[1] ?? "").length > 3) return { error: "Quantity can have at most 3 decimals." };
  const value = Number(text);
  if (value <= 0) return { error: "Quantity must be more than 0." };
  if (value > MAX_ITEM_QUANTITY) return { error: "Quantity is too large." };
  return { value };
}

/** Most lines a receipt can have, as in the reader's schema (`packages/ai`). */
export const MAX_RECEIPT_ITEMS = 300;

/** Longest item name in characters, as in the reader's schema. */
const MAX_ITEM_NAME = 300;

/** A corrected line. `id` is the stored line it came from, left out for a new one. */
export type ReceiptItemEdit = {
  id?: string;
  name: string;
  quantity: number;
  unitPrice: string | null;
  totalPrice: string | null;
};

type ItemField = Exclude<keyof ReceiptItemEdit, "id">;

/**
 * A typed line as it is stored, or the problem with each field as a sentence: the editor's messages and the server's.
 * Prices may be negative (a discount or return line) or empty. Numbers that don't multiply out are fine here;
 * `lineNeedsCheck` marks those.
 */
export function parseReceiptItem(
  line: Record<ItemField, unknown>,
): { value: Omit<ReceiptItemEdit, "id"> } | { errors: Partial<Record<ItemField, string>> } {
  const name = parseItemName(line.name);
  const quantity = parseQuantity(line.quantity);
  const unitPrice = parseItemAmount("Unit price", line.unitPrice);
  const totalPrice = parseItemAmount("Amount", line.totalPrice);
  if ("value" in name && "value" in quantity && "value" in unitPrice && "value" in totalPrice) {
    return {
      value: {
        name: name.value,
        quantity: quantity.value,
        unitPrice: unitPrice.value,
        totalPrice: totalPrice.value,
      },
    };
  }
  return {
    errors: Object.fromEntries(
      Object.entries({ name, quantity, unitPrice, totalPrice }).flatMap(([field, parsed]) =>
        "error" in parsed ? [[field, parsed.error]] : [],
      ),
    ),
  };
}

function parseItemName(input: unknown): Parsed<string> {
  // Postgres can't store a NUL in text.
  if (typeof input !== "string" || input.includes("\0")) return { error: "Name must be text." };
  const name = input.trim();
  if (name === "") return { error: "Add a name, or remove this line." };
  return name.length > MAX_ITEM_NAME
    ? { error: `Name can be at most ${MAX_ITEM_NAME} characters.` }
    : { value: name };
}

function parseItemAmount(label: string, input: unknown): Parsed<string | null> {
  const parsed = parseAmount(input);
  if ("value" in parsed) return parsed;
  if (parsed.error === "too large") return { error: `${label} is too large.` };
  return {
    error: /\d\.\d{3,}$/.test(asciiDigits(String(input)).trim())
      ? `${label} can have at most 2 decimals.`
      : `${label} must be a number, like 12.50.`,
  };
}

/** The amounts a person can correct, in the order a receipt adds them. */
export const AMOUNT_FIELDS = {
  subtotal: { label: "Subtotal", negative: true },
  discount: { label: "Discount", negative: false },
  serviceCharge: { label: "Service charge", negative: false },
  tax: { label: "Tax", negative: true },
  tip: { label: "Tip", negative: true },
  total: { label: "Total", negative: true },
} as const;

export type AmountField = keyof typeof AMOUNT_FIELDS;

/** `parseAmount` for one field, with the problem as a sentence: the editor's message and the server's. */
export function parseAmountField(field: AmountField, input: unknown): Parsed<string | null> {
  const { label, negative } = AMOUNT_FIELDS[field];
  const parsed = parseAmount(input, { negative });
  if ("value" in parsed) return parsed;
  return {
    error:
      parsed.error === "negative"
        ? `${label} can't be negative.`
        : parsed.error === "too large"
          ? `${label} is too large.`
          : `${label} must be an amount, like 12.50.`,
  };
}

/** A typed currency code, null for an empty field, or the problem as a sentence. */
export function parseCurrencyField(input: unknown): Parsed<string | null> {
  if (input === null || input === undefined) return { value: null };
  if (typeof input === "string") {
    if (input.trim() === "") return { value: null };
    const code = parseCurrency(input);
    if (code) return { value: code };
  }
  return { error: "Currency must be a 3-letter code, like USD." };
}
