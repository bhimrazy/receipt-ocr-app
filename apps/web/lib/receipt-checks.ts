import type { ReceiptWithItems } from "@receipt-ocr/core";
import { AMOUNT_FIELDS, type AmountField } from "@receipt-ocr/core/receipt-fields";
import {
  linesCheck,
  totalsGap,
  type TotalsGap,
  type TotalsPart,
} from "@receipt-ocr/core/review-reasons";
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
export function fileNoun(receipt: { imageObjectKey: string | null }): string {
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

/** Without a subtotal or a priced line there is no real sum to show, only the tax or tip. */
const hasBase = (gap: TotalsGap) =>
  gap.parts.some((part) => part.field === "subtotal" || part.field === "items");

const PART_NAMES: Record<TotalsPart["field"], string> = {
  subtotal: "Subtotal",
  items: "Line items",
  discount: "discount",
  serviceCharge: "service charge",
  tax: "tax",
  tip: "tip",
};

export type TotalsView = {
  /** What was added: "Subtotal − discount + tax". */
  sumLabel: string;
  sum: string;
  /** "Total is higher by", "Total is lower by" or, when the check can't tell which, "Total is off by". */
  gapLabel: string;
  gap: string;
  note: string | null;
};

type Money = (value: string | null) => string | null;

const GAP_LABELS = {
  higher: "Total is higher by",
  lower: "Total is lower by",
  either: "Total is off by",
};

const gapSize = (gap: TotalsGap) => Math.abs(gap.total - gap.sum).toFixed(2);

/** A gap as rows to show under the total; null without one, or without a real sum. */
export function gapView(gap: TotalsGap | null, money: Money): TotalsView | null {
  if (!gap || !hasBase(gap)) return null;
  const sum = money(gap.sum.toFixed(2));
  const by = money(gapSize(gap));
  if (sum === null || by === null) return null;
  return {
    sumLabel: gap.parts
      .map(({ field, amount }, i) =>
        i === 0 ? PART_NAMES[field] : `${amount < 0 ? "−" : "+"} ${PART_NAMES[field]}`,
      )
      .join(" "),
    sum,
    gapLabel: GAP_LABELS[gap.direction ?? "either"],
    gap: by,
    note:
      gap.unpricedItems > 0
        ? `${gap.unpricedItems} ${gap.unpricedItems === 1 ? "line has" : "lines have"} no price and ${gap.unpricedItems === 1 ? "isn't" : "aren't"} counted.`
        : null,
  };
}

/**
 * The sum and the difference to show beside the total, from the check that raised `totals_mismatch`. Null unless the
 * receipt has that reason and the numbers still disagree.
 */
export const totalsView = (receipt: CheckedReceipt, money: Money) =>
  receipt.reviewReasons.includes("totals_mismatch") ? gapView(totalsGap(receipt), money) : null;

/** Said after saving a correction that still doesn't add up; null when it does, or nothing can be compared. */
export function stillOff(gap: TotalsGap | null, money: Money): string | null {
  if (!gap || !hasBase(gap)) return null;
  const by = money(gapSize(gap));
  return gap.direction
    ? `The total is still ${by} ${gap.direction} than the other amounts.`
    : `The total is still ${by} off the other amounts.`;
}

export type Verdict = {
  /** `idle`: nothing is wrong, and nothing can be said to match either. */
  kind: "ok" | "warn" | "idle";
  /** What to look at. */
  about: "lines" | "total" | null;
  title: string;
  /** The numbers behind it. */
  detail: string;
  /** Said after a save that leaves it this way; null when nothing is off. */
  still: string | null;
};

export type TotalsInput = Record<AmountField, string | null> & {
  items: readonly { totalPrice: string | null }[];
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "7 lines add up to £90.17" */
export function linesSum(items: TotalsInput["items"], money: Money): string {
  const sum = items.reduce(
    (total, { totalPrice }) => total + Math.round(Number(totalPrice ?? 0) * 100),
    0,
  );
  const n = items.length;
  return n === 0
    ? "No lines"
    : `${n} ${plural(n, "line adds", "lines add")} up to ${money((sum / 100).toFixed(2))}`;
}

/**
 * Whether the numbers add up, and if not, where to look: the lines first, because the total may be right. It names a
 * difference only when one comparison is possible. `totalsGap` picks the closest of several sums, which is right for a
 * warning but misleads someone who is fixing the numbers.
 */
export function totalsVerdict(amounts: TotalsInput, money: Money): Verdict {
  const lines = linesCheck({ merchant: null, receiptDate: null, currency: null, ...amounts });
  const { match, off, unpriced } = lines;
  const n = amounts.items.length;
  const sum = linesSum(amounts.items, money);
  /** Adds how many lines have no amount, as a sentence of its own. */
  const counted = (detail: string) =>
    unpriced > 0
      ? `${detail.replace(/\.$/, "")}. ${unpriced} ${plural(unpriced, "line isn't", "lines aren't")} counted.`
      : detail;
  const plain = { about: null, detail: counted(sum), still: null };

  if (match === null) {
    const title = n > 0 ? "No subtotal or total to compare with" : "Nothing to add up yet";
    return { ...plain, kind: "idle", title };
  }
  if (off) {
    const by = money(Math.abs(off.by).toFixed(2));
    const than = `${by} ${off.by > 0 ? "more" : "less"} than the ${off.field}`;
    return {
      kind: "warn",
      about: "lines",
      title: `${plural(n, "The line is", "Lines are")} ${than}`,
      detail: counted(`${sum}, ${off.field} says ${money(off.amount.toFixed(2))}`),
      still: `${plural(n, "The line is", "The lines are")} still ${than}.`,
    };
  }
  if (!match) {
    return {
      ...plain,
      kind: "warn",
      about: "lines",
      title: "Lines don't match the total yet",
      still: "The lines still don't match the total.",
    };
  }
  const gap = totalsGap({ merchant: null, receiptDate: null, currency: null, ...amounts });
  if (gap) {
    const named = EXTRAS.filter((key) => Number(amounts[key]) !== 0).map((key) =>
      AMOUNT_FIELDS[key].label.toLowerCase(),
    );
    const check = [named.join(", "), "total"].filter(Boolean).join(" and ");
    return {
      kind: "warn",
      about: "total",
      title: "The total doesn't match yet",
      detail: counted(`${n > 0 ? "Lines match the subtotal. " : ""}Check the ${check}.`),
      still: stillOff(gap, money),
    };
  }
  if (amounts.total === null) {
    const title = n > 0 ? "Lines match the subtotal. No total yet" : "No total yet";
    return { ...plain, kind: "idle", title };
  }
  if (n === 0 && amounts.subtotal === null)
    return { ...plain, kind: "idle", title: "No lines to compare with the total", detail: "" };
  // A whole amount may have been rounded, so the check lets a small difference pass. Show it: it can be a slip too.
  const base = amounts.subtotal === null ? "total" : "subtotal";
  const by = Math.abs(lines.sum - Number(amounts[base]));
  if (n > 0 && by > 0.001 && by < 1 && (base === "subtotal" || !hasExtras(amounts)))
    return {
      ...plain,
      kind: "ok",
      title: "Totals match after rounding",
      detail: counted(`${sum}, ${base} says ${money(amounts[base])}`),
    };
  return { ...plain, kind: "ok", title: "Totals match" };
}

const EXTRAS = ["discount", "serviceCharge", "tax", "tip"] as const;
const hasExtras = (amounts: TotalsInput) => EXTRAS.some((key) => Number(amounts[key]) !== 0);

/** "That is £9.25 more than the subtotal.": said under the lines, which no warning mentions. Null when they match. */
export function linesOffSubtotal(amounts: TotalsInput, money: Money): string | null {
  const { off } = linesCheck({ merchant: null, receiptDate: null, currency: null, ...amounts });
  if (off?.field !== "subtotal") return null;
  return `That is ${money(Math.abs(off.by).toFixed(2))} ${off.by > 0 ? "more" : "less"} than the subtotal.`;
}

const MISSING: readonly string[] = [
  "no_merchant",
  "no_date",
  "no_total",
  "no_currency",
  "date_implausible",
];

/**
 * Which answer to the checks is the filled button: correcting when a value is missing, confirming when the reasons
 * are only doubts, and neither when the amounts don't add up, because either can be right.
 */
export function likelyAnswer(reasons: readonly string[]): "correct" | "confirm" | null {
  if (reasons.some((reason) => MISSING.includes(reason))) return "correct";
  return reasons.includes("totals_mismatch") ? null : "confirm";
}

export type MarkedField = "merchant" | "receiptDate" | "currency" | "total" | "items";

/**
 * A few words for each field a stored reason is about, to show on the field itself. Reasons about the whole receipt
 * (low confidence, a possible duplicate, codes this version doesn't know) mark none.
 */
export function fieldMarks(receipt: CheckedReceipt): Partial<Record<MarkedField, string>> {
  const marks: Partial<Record<MarkedField, string>> = {};
  for (const reason of receipt.reviewReasons) {
    const [field, mark] = markFor(reason, receipt) ?? [];
    if (field && mark) marks[field] ??= mark;
  }
  return marks;
}

export const TOTALS_MARK = "Doesn't match the other amounts";

/** Where "Correct details" starts in the edit form: a field, the list of lines, or one line's amount. */
export type FirstToCorrect = Exclude<MarkedField, "items"> | "items" | { line: string } | undefined;

/**
 * The first thing a reason is about, in the form's order. When the total doesn't match, a line whose own numbers
 * disagree is the likelier mistake, so it comes first; a total that is missing or zero comes before it.
 */
export function firstToCorrect(receipt: CheckedReceipt): FirstToCorrect {
  const marks = fieldMarks(receipt);
  const field = (["merchant", "receiptDate", "currency"] as const).find((key) => marks[key]);
  if (field) return field;
  if (receipt.reviewReasons.some((reason) => reason === "no_total" || reason === "zero_total"))
    return "total";
  const line = receipt.items.find((item) => item.needsCheck);
  if (line) return { line: line.id };
  return marks.items ? "items" : marks.total ? "total" : undefined;
}

function markFor(reason: string, receipt: CheckedReceipt): [MarkedField, string] | null {
  switch (reason) {
    case "no_merchant":
      return ["merchant", "Not found"];
    case "no_date":
      return ["receiptDate", "Not found"];
    case "date_implausible":
      return ["receiptDate", "Not a possible date"];
    case "date_ambiguous":
      return ["receiptDate", "Check this date"];
    case "date_conflict":
      return ["receiptDate", "Printed dates don't agree"];
    case "no_currency":
      return ["currency", "Not found"];
    case "no_total":
      return ["total", "Not found"];
    case "zero_total":
      return ["total", "Read as zero"];
    case "totals_mismatch": {
      const gap = totalsGap(receipt);
      return ["total", gap && hasBase(gap) ? TOTALS_MARK : "Check the total"];
    }
    case "repeated_items":
      return ["items", "The same lines repeat"];
    default:
      return null;
  }
}

/**
 * The receipt's stored review reasons in plain words, one line each: the same list that puts it in Needs review.
 * A reason this version doesn't know gets a generic line rather than none. A possible duplicate has its own
 * notice, with a link to the other receipt, so it has no line here. `source` is what to compare with: the paper
 * receipt when the uploaded file can't be shown.
 */
export function checksFor(receipt: CheckedReceipt, money: Money, source = fileNoun(receipt)) {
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
        return `The total was read as ${money("0.00") ?? "0.00"}. Some receipts really are zero; otherwise compare the total with the ${source}.`;
      case "no_currency":
        return `No currency was found. Amounts show without a currency symbol until you set it.`;
      case "totals_mismatch": {
        const gap = totalsGap(receipt);
        if (!gap) return `The amounts need a check. Compare them with the ${source}.`;
        if (!hasBase(gap))
          return `The line items have no prices, so the total couldn't be checked. Compare it with the ${source}.`;
        return `The amounts add up to ${money(gap.sum.toFixed(2))}, but the total says ${money(receipt.total)}. ${Number(gapSize(gap)) < 1 ? "Rounding can explain a gap this small; otherwise check" : "Check"} the numbers against the ${source}.`;
      }
      case "repeated_items":
        return `The same line items are listed many times in a row, which can happen when the ${fileNoun(receipt)} is misread. Check them against the ${source}.`;
      case "date_ambiguous":
        return `The date could be read more than one way, or is a long time ago. Check it against the ${source}.`;
      case "date_conflict":
        return `The dates printed on the receipt don't agree. Check the date against the ${source}.`;
      case "date_implausible":
        return `The printed date isn't a possible date for this receipt, so none was saved. Check the ${source}.`;
      case "low_confidence":
        return `Overall confidence is ${formatConfidence(receipt.confidence) ?? "low"}. Compare the merchant, date and total with the ${source}.`;
      default:
        return `Something on this receipt needs a check. Compare it with the ${source}.`;
    }
  });
  return [...new Set(lines)];
}
