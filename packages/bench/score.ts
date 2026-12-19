// Field-level scoring of an extraction against ground truth. Pure, so it is unit-tested.
import type { ReceiptExtraction } from "@receipt-ocr/ai";
import { parseCategory } from "@receipt-ocr/ai/categories";
import { identifierKey, storedExtraction } from "@receipt-ocr/core/extraction-fields";

export type Item = { name: string; quantity?: number; unitPrice?: number; totalPrice?: number };
export type Receipt = {
  /** One name, or every acceptable spelling (e.g. the sign and the legal name). */
  merchant?: string | readonly string[] | null;
  receiptDate?: string | null;
  /** `gregory`, or `bikram-sambat` when a BS date is printed. */
  receiptDateCalendar?: string | null;
  /** One category, or every acceptable one for a receipt that honestly fits several. */
  category?: string | readonly string[] | null;
  currency?: string | null;
  /** Compared as printed identifiers: spacing, punctuation and Devanagari digits don't count. */
  invoiceNumber?: string | null;
  merchantTaxId?: string | null;
  subtotal?: number | null;
  discount?: number | null;
  serviceCharge?: number | null;
  tax?: number | null;
  tip?: number | null;
  total?: number | null;
  /** Every review reason the app stores for this receipt, in any order. */
  reviewReasons?: readonly string[];
  items?: readonly Item[];
};

export const EXACT_FIELDS = ["currency", "receiptDate", "receiptDateCalendar", "category"] as const;
export const IDENTIFIER_FIELDS = ["invoiceNumber", "merchantTaxId"] as const;
/** What a model returned: always a single category. */
export type Predicted = Omit<Receipt, "category" | "merchant"> & {
  category?: string | null;
  merchant?: string | null;
  /** The model's own AD reading, kept so a resolver change can be replayed from saved answers. Not scored. */
  modelReceiptDate?: string | null;
};
export const AMOUNT_FIELDS = [
  "total",
  "tax",
  "subtotal",
  "tip",
  "discount",
  "serviceCharge",
] as const;
const AMOUNT_TOLERANCE = 0.01;
const MERCHANT_THRESHOLD = 0.8;
const ITEM_NAME_THRESHOLD = 0.7;

// NFC first, then keep combining marks: Devanagari vowel signs and viramas are \p{M}, and
// dropping them turns "भाटभटेनी" into "भटभटन".
const normalize = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

function levenshtein(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        prev[j]! + 1,
        row[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = row;
  }
  return prev[b.length]!;
}

/** 1 for identical (after normalising case and punctuation), 0 for nothing in common. */
// Nullable: a truth or model item can lack a name, and a crash here would turn a billed call into a failed row.
export function similarity(a: string | null | undefined, b: string | null | undefined) {
  const x = normalize(a ?? "");
  const y = normalize(b ?? "");
  if (!x && !y) return 1;
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

export function itemsF1(truth: readonly Item[], predicted: readonly Item[]) {
  const unused = new Set(predicted.keys());
  let hits = 0;
  for (const t of truth) {
    let best = -1;
    let bestScore = 0;
    for (const i of unused) {
      const p = predicted[i]!;
      const priceOk = Math.abs((p.totalPrice ?? NaN) - (t.totalPrice ?? NaN)) <= AMOUNT_TOLERANCE;
      const score = similarity(t.name, p.name);
      if (priceOk && score >= ITEM_NAME_THRESHOLD && score > bestScore) {
        best = i;
        bestScore = score;
      }
    }
    if (best >= 0) {
      unused.delete(best);
      hits++;
    }
  }
  const precision = predicted.length ? hits / predicted.length : truth.length ? 0 : 1;
  const recall = truth.length ? hits / truth.length : 1;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
}

/** The app's canonical category, so a legacy label ("Restaurant") compares as "Meals". */
const canonical = (value: string | null | undefined) =>
  value == null ? value : (parseCategory(value) ?? value);

function categoryMatches(truth: Receipt["category"], got: string | null | undefined) {
  const accepted = Array.isArray(truth) ? truth : [truth];
  return accepted.some((want) => canonical(want) === canonical(got));
}

const sameIdentifier = (want: string | null, got: string | null | undefined) =>
  want === null ? got == null : got != null && identifierKey(got) === identifierKey(want);

const sameSet = (want: readonly string[], got: readonly string[] | undefined) =>
  [...want].sort().join() === [...(got ?? [])].sort().join();

/** Per-field pass/fail (1 or 0); fields absent from the ground truth are skipped, a key of null is scored. */
export function scoreReceipt(truth: Receipt, predicted: Predicted) {
  const fields: Record<string, number> = {};
  for (const f of EXACT_FIELDS) {
    if (truth[f] === undefined) continue;
    const ok =
      f === "category"
        ? categoryMatches(truth.category, predicted.category)
        : truth[f] === (predicted[f] ?? null);
    fields[f] = ok ? 1 : 0;
  }
  for (const f of IDENTIFIER_FIELDS) {
    if (truth[f] === undefined) continue;
    fields[f] = sameIdentifier(truth[f], predicted[f]) ? 1 : 0;
  }
  for (const f of AMOUNT_FIELDS) {
    if (truth[f] === undefined) continue;
    const want = truth[f];
    // The app stores a discount unsigned, whichever sign the model gave it.
    const got =
      f === "discount" && typeof predicted[f] === "number" ? Math.abs(predicted[f]) : predicted[f];
    // Absent and zero are the same statement on a receipt ("no tip").
    const ok =
      want === null || want === 0
        ? got === null || got === undefined || got === 0
        : typeof got === "number" && Math.abs(got - want) <= AMOUNT_TOLERANCE;
    fields[f] = ok ? 1 : 0;
  }
  if (truth.merchant === null) {
    fields.merchant = predicted.merchant ? 0 : 1;
  } else if (truth.merchant !== undefined) {
    const accepted = Array.isArray(truth.merchant) ? truth.merchant : [truth.merchant];
    const best = Math.max(...accepted.map((name) => similarity(name, predicted.merchant ?? "")));
    fields.merchant = best >= MERCHANT_THRESHOLD ? 1 : 0;
  }
  if (truth.reviewReasons) {
    fields.reviewReasons = sameSet(truth.reviewReasons, predicted.reviewReasons) ? 1 : 0;
  }
  if (truth.items) fields.itemsF1 = itemsF1(truth.items, predicted.items ?? []);
  return fields;
}

/**
 * What the app stores for `extraction` on a receipt uploaded on `uploadDay`: the resolved date and its calendar,
 * the bill number after the PAN check, and the review reasons. Amounts and items stay the model's numbers.
 */
export function storedPrediction(extraction: ReceiptExtraction, uploadDay: string): Predicted {
  const stored = storedExtraction(extraction, uploadDay);
  return {
    ...extraction,
    receiptDate: stored.receiptDate,
    modelReceiptDate: extraction.receiptDate,
    receiptDateCalendar: stored.receiptDateCalendar,
    invoiceNumber: stored.invoiceNumber,
    merchantTaxId: stored.merchantTaxId,
    reviewReasons: stored.reviewReasons,
  };
}

export function percentile(values: number[], p: number) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

const SCALAR_FIELDS = [
  ...EXACT_FIELDS,
  ...IDENTIFIER_FIELDS,
  ...AMOUNT_FIELDS,
  "merchant",
] as const;

/** The fields the key scores, which a failed call is counted wrong on. */
export function keyedFields(truth: Receipt) {
  const keyed: string[] = SCALAR_FIELDS.filter((f) => truth[f] !== undefined);
  if (truth.reviewReasons) keyed.push("reviewReasons");
  if (truth.items) keyed.push("itemsF1");
  return keyed;
}

export type ValueFlags = { madeUp: boolean; dropped: boolean };

/**
 * Made up: the key has no value (null, or zero for an amount) and the model gave one. Dropped: the key has a
 * value and the model gave none. A wrong value on a keyed value is neither; it is only a miss.
 */
export function valueFlags(truth: Receipt, predicted: Predicted) {
  const flags: Record<string, ValueFlags> = {};
  for (const f of SCALAR_FIELDS) {
    const want = truth[f];
    if (want === undefined) continue;
    const got = predicted[f];
    const keyEmpty = want === null || want === 0 || (Array.isArray(want) && want.length === 0);
    const gotEmpty = got === null || got === undefined || got === 0 || got === "";
    flags[f] = { madeUp: keyEmpty && !gotEmpty, dropped: !keyEmpty && gotEmpty };
  }
  return flags;
}

/** One run as the summary reads it. `keyed` lists every field the key scores, also for a failed call. */
export type ScoredRun = {
  ok: boolean;
  keyed: readonly string[];
  scores: Record<string, number>;
  flags?: Record<string, ValueFlags>;
};

export type FieldSummary = {
  /** Runs keyed on this field, failed calls included. */
  n: number;
  /** Runs that returned a reply. */
  nOk: number;
  /** Mean over all runs: a failed call is 0 on every keyed field. */
  all: number;
  /** 95% Wilson interval of `all`. */
  low: number;
  high: number;
  /** Mean over successful runs only (what the benchmark used to headline). */
  ofOk: number;
  madeUp: number;
  dropped: number;
};

/** 95% Wilson score interval for `successes` of `n` (successes may be fractional for items F1). */
export function wilson(successes: number, n: number, z = 1.96) {
  if (n === 0) return { low: NaN, high: NaN };
  const p = successes / n;
  const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

export function summarizeFields(runs: readonly ScoredRun[]) {
  const names = [...new Set(runs.flatMap((r) => r.keyed))];
  const out: Record<string, FieldSummary> = {};
  for (const f of names) {
    const keyedRuns = runs.filter((r) => r.keyed.includes(f));
    const okRuns = keyedRuns.filter((r) => r.ok);
    const sum = (rs: readonly ScoredRun[]) => rs.reduce((t, r) => t + (r.scores[f] ?? 0), 0);
    const hits = sum(okRuns);
    out[f] = {
      n: keyedRuns.length,
      nOk: okRuns.length,
      all: hits / keyedRuns.length,
      ...wilson(hits, keyedRuns.length),
      ofOk: okRuns.length ? hits / okRuns.length : NaN,
      madeUp: okRuns.filter((r) => r.flags?.[f]?.madeUp).length,
      dropped: okRuns.filter((r) => r.flags?.[f]?.dropped).length,
    };
  }
  return out;
}

export type RepeatedRun = {
  fixture: string;
  ok: boolean;
  keyed: readonly string[];
  got?: Predicted;
};

// Only what the scorer reads: per-item confidence and name spacing or case are not a change.
const valueOf = (got: Predicted, field: string) => {
  if (field === "itemsF1") {
    return JSON.stringify(
      (got.items ?? []).map((i) => [
        normalize(i.name),
        i.quantity ?? null,
        i.unitPrice ?? null,
        i.totalPrice ?? null,
      ]),
    );
  }
  const v = got[field as keyof Predicted] ?? null;
  // The scorer reads an absent amount and zero as the same statement ("no discount").
  if (v === 0 && (AMOUNT_FIELDS as readonly string[]).includes(field)) return "null";
  return JSON.stringify(typeof v === "string" ? normalize(v) : v);
};

/**
 * Per field, the share of fixtures whose repeated calls all gave the same value (items compared as a whole list).
 * A failed call disagrees, so a fixture with any failure counts against every field it keys.
 */
export function agreement(runs: readonly RepeatedRun[]) {
  const byFixture = new Map<string, RepeatedRun[]>();
  for (const r of runs) byFixture.set(r.fixture, [...(byFixture.get(r.fixture) ?? []), r]);
  const tally: Record<string, { n: number; same: number }> = {};
  for (const group of byFixture.values()) {
    if (group.length < 2) continue;
    for (const f of new Set(group.flatMap((r) => r.keyed))) {
      const t = (tally[f] ??= { n: 0, same: 0 });
      t.n++;
      const values = group.map((r) => (r.ok && r.got ? valueOf(r.got, f) : null));
      if (values.every((v) => v !== null && v === values[0])) t.same++;
    }
  }
  return Object.fromEntries(
    Object.entries(tally).map(([f, t]) => [f, { n: t.n, share: t.same / t.n }]),
  );
}
