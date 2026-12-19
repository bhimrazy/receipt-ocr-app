import type { ReceiptWithItems } from "@receipt-ocr/core";
import { totalsMismatch } from "@receipt-ocr/core/review-reasons";
import { formatConfidence } from "@/lib/format";

type CheckedReceipt = Pick<
  ReceiptWithItems,
  | "confidence"
  | "currency"
  | "discount"
  | "imageObjectKey"
  | "items"
  | "merchant"
  | "receiptDate"
  | "reviewReasons"
  | "serviceCharge"
  | "subtotal"
  | "tax"
  | "tip"
  | "total"
>;

/** "photo" or "PDF", so failure and review copy names what the person actually uploaded. */
export function fileNoun(receipt: { imageObjectKey: string | null }) {
  return receipt.imageObjectKey?.endsWith(".pdf") ? "PDF" : "photo";
}

const SHORT: Partial<Record<string, string>> = {
  no_merchant: "No merchant",
  no_date: "No date found",
  no_total: "No total",
  zero_total: "Total is zero",
  no_currency: "No currency",
  totals_mismatch: "Amounts don't add up",
  repeated_items: "Items repeat",
  date_ambiguous: "Date unclear",
  date_conflict: "Date unclear",
  date_implausible: "Date unclear",
  low_confidence: "Hard to read",
};

/** The first reason in a few words, for a row with no room for the sentence; null without one. */
export function shortReason(reasons: readonly string[]): string | null {
  for (const reason of reasons) {
    if (reason === "possible_duplicate") continue;
    return SHORT[reason] ?? "Needs a check";
  }
  return null;
}

/**
 * The receipt's stored review reasons in plain words, one line each: the same list that puts it in Needs review.
 * A reason this version doesn't know gets a generic line rather than none. A possible duplicate has its own
 * notice, with a link to the other receipt, so it has no line here.
 */
export function checksFor(receipt: CheckedReceipt, money: (value: string | null) => string | null) {
  const noun = fileNoun(receipt);
  const lines = receipt.reviewReasons.flatMap((reason) => {
    switch (reason) {
      case "possible_duplicate":
        return [];
      case "no_merchant":
        return "No merchant name was found.";
      case "no_date":
        return "No date was found.";
      case "no_total":
        return "No total was found.";
      case "zero_total":
        return `The total was read as ${money("0.00") ?? "0.00"}. Some receipts really are zero; otherwise compare the total with the ${noun}.`;
      case "no_currency":
        return `No currency was found. Amounts show without a currency symbol until you set it.`;
      case "totals_mismatch": {
        const expected = totalsMismatch(receipt);
        return expected === null
          ? `The amounts don't add up to the total. Check them against the ${noun}.`
          : `The amounts add up to ${money(expected.toFixed(2))}, but the total says ${money(receipt.total)}. Rounding can explain a small gap; otherwise check the numbers against the ${noun}.`;
      }
      case "repeated_items":
        return `The same line items are listed many times in a row, which can happen when the ${noun} is misread. Line items can't be edited, so check that the total matches the ${noun}.`;
      case "date_ambiguous":
        return `The date could be read more than one way, or is a long time ago. Check it against the ${noun}.`;
      case "date_conflict":
        return `The dates printed on the receipt don't agree. Check the date against the ${noun}.`;
      case "date_implausible":
        return `The printed date isn't a possible date for this receipt, so none was saved. Check the ${noun}.`;
      case "low_confidence":
        return `Overall confidence is ${formatConfidence(receipt.confidence) ?? "low"}. Compare the merchant, date and total with the ${noun}.`;
      default:
        return `Something on this receipt needs a check. Compare it with the ${noun}.`;
    }
  });
  return [...new Set(lines)];
}
