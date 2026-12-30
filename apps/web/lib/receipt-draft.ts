import type { ReceiptWithItems } from "@receipt-ocr/core";
import { adToBs, bsIso, bsToAd, parseBsInput, type ReceiptCalendar } from "@receipt-ocr/calendar";
import {
  AMOUNT_FIELDS,
  EARLIEST_RECEIPT_DATE,
  parseAmountField,
  parseCurrencyField,
  type AmountField,
} from "@receipt-ocr/core/receipt-fields";
import { totalsGap, type TotalsGap } from "@receipt-ocr/core/review-reasons";

/** The edit form's values, as typed. */
export type ReceiptDraft = {
  merchant: string;
  /** AD, `YYYY-MM-DD`: what the AD field holds and what is saved. */
  receiptDate: string;
  /** What the BS field holds, as typed. */
  receiptDateBs: string;
  receiptDateCalendar: ReceiptCalendar;
  category: string;
  currency: string;
  invoiceNumber: string;
  merchantTaxId: string;
} & Record<AmountField, string>;

export const AMOUNT_KEYS = Object.keys(AMOUNT_FIELDS) as AmountField[];

export function draftFrom(receipt: ReceiptWithItems): ReceiptDraft {
  const bs = receipt.receiptDate ? adToBs(receipt.receiptDate) : null;
  return {
    merchant: receipt.merchant ?? "",
    receiptDate: receipt.receiptDate ?? "",
    receiptDateBs: bs ? bsIso(bs) : "",
    receiptDateCalendar:
      receipt.receiptDateCalendar === "bikram-sambat" ? "bikram-sambat" : "gregory",
    category: receipt.category ?? "Other",
    // Empty, not USD, when none was read: typing USD is then a change that saves and clears no_currency.
    currency: receipt.currency ?? "",
    invoiceNumber: receipt.invoiceNumber ?? "",
    merchantTaxId: receipt.merchantTaxId ?? "",
    subtotal: receipt.subtotal ?? "",
    discount: receipt.discount ?? "",
    serviceCharge: receipt.serviceCharge ?? "",
    tax: receipt.tax ?? "",
    tip: receipt.tip ?? "",
    total: receipt.total ?? "",
  };
}

/**
 * The AD day a BS entry stands for, or why it can't be saved. Empty is "no date"; an entry must also fall
 * within what the server accepts (2000-01-01 to a day after the upload).
 */
export function bsEntry(text: string, latest: string): { ad: string | null } | { error: string } {
  if (!text.trim()) return { ad: null };
  const bs = parseBsInput(text);
  const ad = bs ? bsToAd(bs) : null;
  if (!ad) return { error: "Enter a BS date as YYYY-MM-DD, like 2080-04-09." };
  if (ad < EARLIEST_RECEIPT_DATE || ad > latest) {
    return { error: "That BS date is outside the dates a receipt can have." };
  }
  return { ad };
}

/**
 * What saving would send: only what changed, so an untouched field is never re-validated or re-saved. A calendar
 * needs a date. A BS entry that isn't a date counts as a change of the date, sent as typed.
 */
export function draftChanges(draft: ReceiptDraft, initial: ReceiptDraft, latest: string) {
  const { receiptDateBs, ...final } = draft;
  if (final.receiptDateCalendar === "bikram-sambat") {
    const entry = bsEntry(receiptDateBs, latest);
    final.receiptDate = "error" in entry ? receiptDateBs : (entry.ad ?? "");
  }
  return Object.fromEntries(
    Object.entries(final).filter(
      ([key, value]) =>
        value !== initial[key as keyof ReceiptDraft] &&
        (key !== "receiptDateCalendar" || final.receiptDate !== ""),
    ),
  ) as Partial<Omit<ReceiptDraft, "receiptDateBs">>;
}

/** The totals check on the amounts as typed; null when they add up or one of them can't be read yet. */
export function draftGap(draft: ReceiptDraft, items: ReceiptWithItems["items"]): TotalsGap | null {
  const amounts = {} as Record<AmountField, string | null>;
  for (const key of AMOUNT_KEYS) {
    const parsed = parseAmountField(key, draft[key]);
    if ("error" in parsed) return null;
    amounts[key] = parsed.value;
  }
  return totalsGap({ merchant: null, receiptDate: null, currency: null, ...amounts, items });
}

export type CheckedInput = AmountField | "currency";

/** What the server would refuse in the changed amounts and currency, in its words, in the form's order. */
export function draftProblems(
  draft: ReceiptDraft,
  initial: ReceiptDraft,
): Partial<Record<CheckedInput, string>> {
  const problems: Partial<Record<CheckedInput, string>> = {};
  for (const key of ["currency", ...AMOUNT_KEYS] as const) {
    if (draft[key] === initial[key]) continue;
    const parsed =
      key === "currency" ? parseCurrencyField(draft[key]) : parseAmountField(key, draft[key]);
    if ("error" in parsed) problems[key] = parsed.error;
  }
  return problems;
}
