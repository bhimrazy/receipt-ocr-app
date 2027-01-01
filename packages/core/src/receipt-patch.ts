import { parseCategory } from "@receipt-ocr/ai/categories";
import { z } from "zod";
import { RECEIPT_CALENDARS, type ReceiptCalendar } from "@receipt-ocr/calendar";
import {
  MAX_RECEIPT_ITEMS,
  parseAmountField,
  parseCurrencyField,
  parseReceiptDate,
  parseReceiptItem,
  type AmountField,
  type Parsed,
  type ReceiptItemEdit,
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

/** What a save sends beside the fields. */
export type ReceiptSave = {
  /** The whole list of lines, in order: it replaces the stored one. */
  items?: ReceiptItemEdit[];
  /** The receipt's `updatedAt` when the caller loaded it; a save on a newer receipt is refused. */
  version?: Date;
};

function text(input: unknown, max: number): Parsed<string | null> {
  if (input === null || input === undefined) return { value: null };
  // Postgres text can't hold a NUL character.
  if (typeof input !== "string" || input.includes("\0")) return { error: "invalid" };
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

const itemNumber = (key: string) =>
  z.union([z.string(), z.number(), z.null()], `${key} must be text or null.`);

// Every key is required, so a line sent without its amount can't clear it by accident.
const itemSchema = z
  .strictObject({
    id: z.string("id must be text.").optional(),
    name: z.string("name must be text."),
    quantity: itemNumber("quantity"),
    unitPrice: itemNumber("unitPrice"),
    totalPrice: itemNumber("totalPrice"),
  })
  .transform(({ id, ...line }, ctx): ReceiptItemEdit => {
    const parsed = parseReceiptItem(line);
    if ("value" in parsed) return { ...(id === undefined ? {} : { id }), ...parsed.value };
    ctx.addIssue(Object.values(parsed.errors)[0]!);
    return z.NEVER;
  });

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
  items: z
    .array(itemSchema, "items must be a list.")
    .max(MAX_RECEIPT_ITEMS, `A receipt can have up to ${MAX_RECEIPT_ITEMS} lines.`)
    .optional(),
  version: z.iso.datetime("version must be the receipt's updatedAt.").optional(),
});

/**
 * A PATCH body as a `ReceiptPatch`, with the lines and the version beside it, or the first problem in words (with its
 * line number). Lines need a version: they replace the whole list. Unknown fields are refused, and a field that
 * doesn't parse is an error, never dropped. The date's upper bound (the upload day + 1) is checked by the
 * repository, which knows the upload time.
 */
export function parseReceiptPatch(
  body: unknown,
): ({ patch: ReceiptPatch } & ReceiptSave) | { error: string } {
  const result = receiptPatchSchema.safeParse(body);
  if (result.success) {
    const { items, version, ...fields } = result.data;
    if (items && !version) return { error: "Send version, the receipt's updatedAt, with items." };
    return {
      patch: Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined),
      ) as ReceiptPatch,
      ...(items ? { items } : {}),
      ...(version ? { version: new Date(version) } : {}),
    };
  }
  const issue = result.error.issues[0]!;
  const [, index] = issue.path;
  const line = typeof index === "number" ? `Line ${index + 1}: ` : "";
  return {
    error:
      issue.code === "unrecognized_keys"
        ? `${line}Unknown field: ${issue.keys.join(", ")}`
        : issue.path.length > 0
          ? `${line}${issue.message}`
          : "Send the changes as a JSON object.",
  };
}
