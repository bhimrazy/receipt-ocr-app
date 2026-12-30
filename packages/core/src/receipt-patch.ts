import { parseCategory } from "@receipt-ocr/ai/categories";
import { z } from "zod";
import { RECEIPT_CALENDARS, type ReceiptCalendar } from "@receipt-ocr/calendar";
import {
  parseAmountField,
  parseCurrencyField,
  parseReceiptDate,
  type AmountField,
  type Parsed,
} from "./receipt-fields";

/** Fields a user may correct on an extracted receipt. Amounts are `numeric(12,2)` literals; null clears a field. */
export type ReceiptPatch = {
  merchant?: string | null;
  receiptDate?: string | null;
  receiptDateCalendar?: ReceiptCalendar | null;
  category?: string | null;
  currency?: string | null;
  invoiceNumber?: string | null;
  merchantTaxId?: string | null;
  subtotal?: string | null;
  tax?: string | null;
  tip?: string | null;
  discount?: string | null;
  serviceCharge?: string | null;
  total?: string | null;
};

function text(input: unknown, max: number): Parsed<string | null> {
  if (input === null || input === undefined) return { value: null };
  if (typeof input !== "string") return { error: "invalid" };
  const trimmed = input.trim();
  if (trimmed.length > max) return { error: "too long" };
  return { value: trimmed === "" ? null : trimmed };
}

function field<T>(parse: (input: unknown) => Parsed<T>, message: (error: string) => string) {
  return z
    .unknown()
    .transform((input, ctx) => {
      const parsed = parse(input);
      if ("error" in parsed) {
        ctx.addIssue(message(parsed.error));
        return z.NEVER;
      }
      return parsed.value;
    })
    .optional();
}

const amount = (key: AmountField) =>
  field(
    (input) => parseAmountField(key, input),
    (error) => error,
  );

const limited = (label: string, max: number) =>
  field(
    (input) => text(input, max),
    (error) =>
      error === "too long"
        ? `${label} can be at most ${max} characters.`
        : `${label} must be text.`,
  );

const receiptPatchSchema = z.strictObject({
  merchant: limited("Merchant", 200),
  receiptDate: field(
    (input) => {
      const parsed = text(input, 32);
      if ("error" in parsed || parsed.value === null) return parsed;
      return parseReceiptDate(parsed.value) === parsed.value ? parsed : { error: "invalid" };
    },
    () => "Enter a real date from 2000 on, as YYYY-MM-DD.",
  ),
  receiptDateCalendar: field(
    (input): Parsed<ReceiptCalendar | null> =>
      input === null || input === ""
        ? { value: null }
        : RECEIPT_CALENDARS.includes(input as ReceiptCalendar)
          ? { value: input as ReceiptCalendar }
          : { error: "invalid" },
    () => "The calendar must be gregory or bikram-sambat.",
  ),
  category: field(
    (input) => {
      const parsed = text(input, 40);
      if ("error" in parsed || parsed.value === null) return parsed;
      const category = parseCategory(parsed.value);
      return category ? { value: category } : { error: "invalid" };
    },
    () => "Unknown category.",
  ),
  currency: field(parseCurrencyField, (error) => error),
  invoiceNumber: limited("Bill number", 64),
  merchantTaxId: limited("Tax ID", 32),
  subtotal: amount("subtotal"),
  tax: amount("tax"),
  tip: amount("tip"),
  discount: amount("discount"),
  serviceCharge: amount("serviceCharge"),
  total: amount("total"),
});

/**
 * A PATCH body as a `ReceiptPatch`, or the first problem in words. Unknown fields are refused, and a field that
 * doesn't parse is an error, never dropped. The date's upper bound (the upload day + 1) is checked by the
 * repository, which knows the upload time.
 */
export function parseReceiptPatch(body: unknown): { patch: ReceiptPatch } | { error: string } {
  const result = receiptPatchSchema.safeParse(body);
  if (result.success) {
    return {
      patch: Object.fromEntries(
        Object.entries(result.data).filter(([, value]) => value !== undefined),
      ) as ReceiptPatch,
    };
  }
  const issue = result.error.issues[0]!;
  return {
    error:
      issue.code === "unrecognized_keys"
        ? `Unknown field: ${issue.keys.join(", ")}`
        : issue.code === "custom"
          ? issue.message
          : "Send the changes as a JSON object.",
  };
}
