/**
 * Why a completed receipt needs a person to look at it, as stored in `receipts.review_reasons`. "Needs review" is
 * `status = 'completed' AND review_reasons <> '{}' AND reviewed_at IS NULL`. Client-safe: no server imports.
 */

import type { DateReason } from "@receipt-ocr/calendar";

export const REVIEW_REASONS = [
  "no_merchant",
  "no_date",
  "no_total",
  // A total read as 0: kept, since some receipts really are zero, but a model may also write 0 for a total it
  // couldn't read.
  "zero_total",
  "no_currency",
  "totals_mismatch",
  // The item list repeats the same lines many times in a row, as a model stuck in a loop writes it
  // (`repeatedItemRun`). Set when the receipt is read or its items are edited; the recheck job keeps it.
  "repeated_items",
  "date_ambiguous",
  "date_conflict",
  "date_implausible",
  // Set only by migration 0003 on receipts below 0.9 confidence; edits keep it and the recheck job drops it.
  "low_confidence",
  // Another receipt added earlier in the workspace looks like the same bill (`duplicates.ts`).
  "possible_duplicate",
] as const;

export type ReviewReason = (typeof REVIEW_REASONS)[number];

export const POSSIBLE_DUPLICATE = "possible_duplicate" satisfies ReviewReason;

const REPEATED_ITEMS = "repeated_items" satisfies ReviewReason;

export const TOTALS_MISMATCH = "totals_mismatch" satisfies ReviewReason;

/**
 * From this many back-to-back repeats of one block, `repeated_items` is set. A shop that prints one line per
 * item scanned can list a few identical lines (or a bottle and its deposit, six times); a model in a loop
 * writes dozens or hundreds.
 */
export const REPEATED_ITEMS_LIMIT = 12;

/** Loops of up to this many distinct lines (A B C A B C ...) count as one run. */
const MAX_REPEAT_PERIOD = 4;

/** Lines that differ only in case, spacing or punctuation are the same line; vowel signs (`\p{M}`) still count. */
const lineKey = (item: { name: string; totalPrice: Amount }) =>
  `${item.name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "")}|${cents(item.totalPrice) ?? ""}`;

/**
 * How many times the most repeated block of 1 to `MAX_REPEAT_PERIOD` lines appears back to back, when it
 * appears at least twice, compared by name and line total; 0 when there is none.
 */
export function repeatedItemRun(items: readonly { name: string; totalPrice: Amount }[]): number {
  const keys = items.map(lineKey);
  let most = 0;
  for (let period = 1; period <= MAX_REPEAT_PERIOD; period++) {
    let matched = 0;
    for (let i = period; i < keys.length; i++) {
      matched = keys[i] === keys[i - period] ? matched + 1 : 0;
      if (matched >= period) most = Math.max(most, Math.floor((matched + period) / period));
    }
  }
  return most;
}

export const repeatedReasons = (
  items: readonly { name: string; totalPrice: Amount }[],
): ReviewReason[] => (repeatedItemRun(items) >= REPEATED_ITEMS_LIMIT ? [REPEATED_ITEMS] : []);

const DATE_REASONS: readonly string[] = ["date_ambiguous", "date_conflict", "date_implausible"];

export const isDateReason = (reason: string): reason is DateReason => DATE_REASONS.includes(reason);

type Amount = string | null | undefined;

/** The stored fields the checks read; amounts as `numeric` strings. */
export type CheckedFields = {
  merchant: string | null;
  receiptDate: string | null;
  currency: string | null;
  subtotal: Amount;
  tax: Amount;
  tip: Amount;
  discount: Amount;
  serviceCharge: Amount;
  total: Amount;
  items: readonly { totalPrice: Amount }[];
};

/** Whole cents, so sums compare exactly instead of within a float tolerance. */
function cents(value: Amount): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** Whether two sums in cents agree. A whole-number target may be rounded to the unit (NPR bills round to the rupee). */
const agrees = (sum: number, target: number) =>
  Math.abs(sum - target) <= (target % 100 === 0 ? 99 : 0);

export type TotalsPart = {
  field: "subtotal" | "items" | "discount" | "serviceCharge" | "tax" | "tip";
  /** Signed as it is added: a discount is negative. */
  amount: number;
};

export type TotalsGap = {
  /**
   * What `sum` adds, in order: the subtotal or the line items, then the rest. Without a subtotal or a priced line it
   * has neither.
   */
  parts: TotalsPart[];
  sum: number;
  total: number;
  /** Which side of every sum the total could match it is on; null when it falls between two of them. */
  direction: "higher" | "lower" | null;
  /** Lines without an amount, which `sum` can't include; 0 when the subtotal is used. */
  unpricedItems: number;
};

/**
 * The closest sum of the parts to the total, when none matches it to the cent; null when one does or there is nothing
 * to compare. The base is the subtotal or the item sum; then `− discount + service charge + tax + tip`. Tax and tip
 * may be left out (prices that include tax, a tip not in the total), and so may the discount, because a discount line
 * in the items already reduces their sum. This raises `totals_mismatch`, so numbers shown from it always agree with
 * the flag.
 */
export function totalsGap(fields: CheckedFields): TotalsGap | null {
  const total = cents(fields.total);
  if (total === null) return null;
  const prices = fields.items.map((item) => cents(item.totalPrice));
  const priced = prices.filter((price) => price !== null);
  const unpriced = prices.length - priced.length;
  const itemsSum = priced.reduce((sum, price) => sum + price, 0);
  const subtotal = cents(fields.subtotal);
  const bases: TotalsPart[][] = [];
  if (subtotal !== null) bases.push([{ field: "subtotal", amount: subtotal }]);
  if (prices.length > 0)
    bases.push(priced.length > 0 ? [{ field: "items", amount: itemsSum }] : []);
  if (bases.length === 0) return null;
  const part = (field: TotalsPart["field"], amount: number): TotalsPart[] =>
    amount === 0 ? [] : [{ field, amount }];
  const discount = part("discount", -(cents(fields.discount) ?? 0));
  const service = part("serviceCharge", cents(fields.serviceCharge) ?? 0);
  const tax = part("tax", cents(fields.tax) ?? 0);
  const tip = part("tip", cents(fields.tip) ?? 0);
  // The fullest first, so a tie shows the sum that leaves the least out.
  const sums = bases.flatMap((base) =>
    [discount, []].flatMap((off) =>
      [[...tax, ...tip], tip, []].map((added) => {
        const parts = [...base, ...off, ...service, ...added];
        return { parts, sum: parts.reduce((sum, { amount }) => sum + amount, 0) };
      }),
    ),
  );
  if (sums.some(({ sum }) => agrees(sum, total))) return null;
  // Lines without a price make the item sum too low to compare by, when there is a subtotal to use instead.
  const comparable =
    subtotal !== null && unpriced > 0
      ? sums.filter(({ parts }) => parts[0]?.field === "subtotal")
      : sums;
  const closest = comparable.reduce((best, next) =>
    Math.abs(next.sum - total) < Math.abs(best.sum - total) ? next : best,
  );
  return {
    parts: closest.parts.map(({ field, amount }) => ({ field, amount: amount / 100 })),
    sum: closest.sum / 100,
    total: total / 100,
    direction: comparable.every(({ sum }) => sum < total)
      ? "higher"
      : comparable.every(({ sum }) => sum > total)
        ? "lower"
        : null,
    unpricedItems: subtotal === null ? unpriced : 0,
  };
}

export type LinesCheck = {
  /** What the lines with an amount add up to. */
  sum: number;
  /** Lines without one, which `sum` can't include. */
  unpriced: number;
  /** Whether the lines add up to the subtotal, or to the total some way `totalsGap` allows; null with neither. */
  match: boolean | null;
  /**
   * What the lines miss, and by how much (positive when they are more). Null when they match, and when the total also
   * holds tax, a tip, a service charge or a discount without a subtotal: then no single difference is true.
   */
  off: { field: "subtotal" | "total"; amount: number; by: number } | null;
};

/**
 * Whether the lines alone add up. `totalsGap` can't say: it passes as soon as the subtotal matches the total, however
 * wrong the lines are. Without lines there is nothing to be wrong, so they match.
 */
export function linesCheck(fields: CheckedFields): LinesCheck {
  const prices = fields.items.map((item) => cents(item.totalPrice));
  const priced = prices.filter((price) => price !== null);
  const sum = priced.reduce((total, price) => total + price, 0);
  const subtotal = cents(fields.subtotal);
  const total = cents(fields.total);
  const counted = { sum: sum / 100, unpriced: prices.length - priced.length };
  const base = subtotal ?? total;
  if (base === null) return { ...counted, match: null, off: null };
  const match =
    prices.length === 0 ||
    (subtotal !== null && agrees(sum, subtotal)) ||
    (total !== null && totalsGap({ ...fields, subtotal: null }) === null);
  const extras = [fields.discount, fields.serviceCharge, fields.tax, fields.tip].some((value) =>
    Boolean(cents(value)),
  );
  if (match || (subtotal === null && extras)) return { ...counted, match, off: null };
  const field = subtotal === null ? "total" : "subtotal";
  return { ...counted, match, off: { field, amount: base / 100, by: (sum - base) / 100 } };
}

/** Whether the lines miss the subtotal, for telemetry. Undefined when it can't be said: no subtotal or lines, or one unpriced. */
export function linesMismatch(fields: CheckedFields): boolean | undefined {
  const { match, unpriced } = linesCheck(fields);
  if (cents(fields.subtotal) === null || fields.items.length === 0 || unpriced > 0)
    return undefined;
  return match === false;
}

/** The sum in `totalsGap`: the closest the parts come to the total when they don't match it, else null. */
export const totalsMismatch = (fields: CheckedFields): number | null =>
  totalsGap(fields)?.sum ?? null;

const minorDigits = new Map<string, number>();

/** How many decimals the currency prints; 2 for none or an unknown one. */
export function minorUnitDigits(currency: string | null | undefined): number {
  if (!currency) return 2;
  let digits = minorDigits.get(currency);
  if (digits === undefined) {
    try {
      digits =
        new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions()
          .maximumFractionDigits ?? 2;
    } catch {
      digits = 2;
    }
    minorDigits.set(currency, digits);
  }
  return digits;
}

function amount(value: Amount): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Whether a line's own numbers disagree: its total is missing, or quantity × unit price differs from the total by
 * more than rounding. The allowance is half the currency's minor unit, scaled up for quantities above 1 because a
 * printed unit price is itself rounded. Amounts are stored with two decimals, so a currency with three (KWD) gets the
 * allowance of one with two. A line without a unit price can't be checked beyond having a total.
 * Never reads the model's confidence, and never compares lines with the subtotal (`totals_mismatch` does).
 * A quantity that uses its third decimal may have been rounded to it, so that rounding is allowed for too.
 */
export function lineNeedsCheck(
  item: { quantity: number; unitPrice: Amount; totalPrice: Amount },
  currency: string | null | undefined,
): boolean {
  const total = amount(item.totalPrice);
  if (total === null) return true;
  const unit = amount(item.unitPrice);
  if (unit === null) return false;
  const { quantity } = item;
  const minor = 10 ** -Math.min(2, minorUnitDigits(currency));
  const quantityRounding = Math.round(quantity * 1000) % 10 === 0 ? 0 : 0.0005 * Math.abs(unit);
  const allowance = 0.5 * Math.max(1, quantity) * minor + quantityRounding;
  return Math.abs(quantity * unit - total) > allowance + 1e-9;
}

/** Items with `needsCheck` set. */
export function withLineChecks<
  T extends { quantity: number; unitPrice: Amount; totalPrice: Amount },
>(items: readonly T[], currency: string | null | undefined): (T & { needsCheck: boolean })[] {
  return items.map((item) => ({ ...item, needsCheck: lineNeedsCheck(item, currency) }));
}

/**
 * Every reason a completed receipt needs review, in `REVIEW_REASONS` order. `readReasons` are found when the
 * reply is read: the date resolver's, which need the printed text, and `repeated_items`. The rest are computed
 * from the fields. Edits go through `editedReasons`.
 */
export function reviewReasons(
  fields: CheckedFields,
  readReasons: readonly ReviewReason[] = [],
): ReviewReason[] {
  const found = new Set<ReviewReason>(readReasons);
  if (!fields.merchant?.trim()) found.add("no_merchant");
  if (!fields.receiptDate && !found.has("date_implausible")) found.add("no_date");
  const total = cents(fields.total);
  if (total === null) found.add("no_total");
  if (total === 0) found.add("zero_total");
  if (!fields.currency) found.add("no_currency");
  if (totalsMismatch(fields) !== null) found.add("totals_mismatch");
  return REVIEW_REASONS.filter((reason) => found.has(reason));
}

type EditableField = keyof CheckedFields | "receiptDateCalendar";

const AMOUNTS: EditableField[] = ["subtotal", "tax", "tip", "discount", "serviceCharge", "total"];

/** The fields each check reads. A reason whose fields an edit didn't change is kept as it was. */
const DEPENDS_ON: Partial<Record<ReviewReason, readonly EditableField[]>> = {
  no_merchant: ["merchant"],
  no_date: ["receiptDate"],
  no_total: ["total"],
  zero_total: ["total"],
  no_currency: ["currency"],
  totals_mismatch: [...AMOUNTS, "items"],
  repeated_items: ["items"],
};

const inOrder = (reasons: Iterable<string>) => {
  const all = new Set(reasons);
  const known = REVIEW_REASONS.filter((reason) => all.has(reason));
  return [
    ...known,
    ...[...all].filter((reason) => !(REVIEW_REASONS as readonly string[]).includes(reason)),
  ];
};

/**
 * The reasons after an edit. Only checks that read a changed field are recomputed; the rest, `low_confidence`
 * and codes this version doesn't know included, are kept. A changed date or calendar was set by a person, so the
 * resolver's date reasons go.
 */
export function editedReasons(
  previous: readonly string[],
  fields: CheckedFields & { items: readonly { name: string; totalPrice: Amount }[] },
  changed: ReadonlySet<string>,
): string[] {
  const dateSet = changed.has("receiptDate") || changed.has("receiptDateCalendar");
  const now = new Set<string>(reviewReasons(fields, repeatedReasons(fields.items)));
  const keep = (reason: string) => {
    if (isDateReason(reason)) return !dateSet;
    const fieldsRead = DEPENDS_ON[reason as ReviewReason];
    return fieldsRead ? !fieldsRead.some((field) => changed.has(field)) : true;
  };
  const kept = previous.filter(keep);
  const added = [...now].filter((reason) => {
    const fieldsRead = DEPENDS_ON[reason as ReviewReason];
    return fieldsRead?.some((field) => changed.has(field)) ?? false;
  });
  return inOrder([...kept, ...added]);
}

/**
 * The reasons the recheck job stores for a completed receipt, from its stored fields (edits
 * included). `dateReasons` are the resolver's for the stored date, or null when a person set the
 * date, which keeps the date reasons it has. `low_confidence` goes; codes this version doesn't know
 * stay.
 */
export function recheckedReasons(
  previous: readonly string[],
  fields: CheckedFields,
  dateReasons: readonly DateReason[] | null,
  duplicate: boolean,
): string[] {
  const dates = dateReasons ?? previous.filter(isDateReason);
  const known = REVIEW_REASONS as readonly string[];
  // Already worked out from these items, by the read or by the last edit of them.
  const repeated: ReviewReason[] = previous.includes(REPEATED_ITEMS) ? [REPEATED_ITEMS] : [];
  return inOrder([
    ...reviewReasons(fields, [...dates, ...repeated]),
    ...(duplicate ? [POSSIBLE_DUPLICATE] : []),
    ...previous.filter((reason) => !known.includes(reason)),
  ]);
}
