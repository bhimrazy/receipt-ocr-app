import { bsToAd } from "@receipt-ocr/calendar";
import { amountsIn, isThreeDecimal } from "./amount";
import { datesIn } from "./date";

/**
 * Field guesses for the signed-out receipt-to-CSV page, from OCR lines. Pure and client-safe: no
 * imports beyond the two helpers beside it. Every guess is matched by a printed label (or, for the
 * merchant and a date, by position and shape), and a field is left out when the lines can't settle
 * it: a wrong amount in a box is worse than an empty box. No line text goes into an error.
 */

/** Structurally an `OcrLine` from `@receipt-ocr/ocr-local`, so this file doesn't depend on it. */
export type GuessLine = {
  text: string;
  conf: number;
  /** Corner points of the line, in page pixels. */
  box: readonly { x: number; y: number }[];
};

export type FieldGuess<T> = {
  value: T;
  /** The label's line (or, for merchant and date, the line read) in the input array. */
  lineIndex: number;
  /** 0 to 1: the weakest line read, lowered when the amounts don't add up or candidates disagree. */
  confidence: number;
  rule: "label" | "top" | "pattern";
};

export type DateGuess = FieldGuess<string> & {
  /** The other reading of a date whose day and month could swap, else null. */
  alternative: string | null;
};

export type CurrencyGuess = {
  /** ISO code when the lines name one (`USD`, `€`, `Rp`), else null. */
  code: string | null;
  /** The symbol or code as printed. */
  symbol: string;
};

export type Guesses = {
  merchant: FieldGuess<string> | null;
  date: DateGuess | null;
  /** Plain decimal string, `22800.00`. */
  total: FieldGuess<string> | null;
  tax: FieldGuess<string> | null;
  currency: CurrencyGuess | null;
};

type Rect = { left: number; right: number; top: number; bottom: number };

const rectOf = (line: GuessLine): Rect => {
  const xs = line.box.map((p) => p.x);
  const ys = line.box.map((p) => p.y);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
};

const onSameRow = (a: Rect, b: Rect) => {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlap >= 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top);
};

type Row = {
  index: number;
  /** The label line's text, then the boxes to its right on the same row, left to right. */
  text: string;
  /** Text after the label word in the label's own box, then the boxes to its right. */
  after: (matchEnd: number) => string;
  conf: number;
};

function rowOf(lines: readonly GuessLine[], rects: Rect[], index: number): Row {
  const label = lines[index]!;
  const mates = lines
    .map((line, i) => ({ line, i }))
    .filter(
      ({ i }) =>
        i !== index && onSameRow(rects[index]!, rects[i]!) && rects[i]!.left >= rects[index]!.left,
    )
    .sort((a, b) => rects[a.i]!.left - rects[b.i]!.left);
  const right = mates.map(({ line }) => line.text);
  return {
    index,
    text: [label.text, ...right].join(" "),
    after: (matchEnd) => [label.text.slice(matchEnd), ...right].join(" "),
    conf: Math.min(label.conf, ...mates.map(({ line }) => line.conf)),
  };
}

const SUBTOTAL = /\bsub[\s-]*total\b|\bzwischensumme\b/i;
const TOTAL_NOT =
  /\b(items?|qty|quantity|saving|savings|cash|change|tender(?:ed)?|paid|payment|card|visa|master(?:card)?|credit|debit|round(?:ing|ed)?|points?|discount|tip|gratuity|service|before|excl|exclusive|pre-?tax|without|number|count|invoice|auth)\b/i;
const TAX_WORD = /\b(?:tax|vat|(?:c|s|i|ut)?gst|hst|pst|iva|mwst|ppn|pb1|ptu)\b/i;
const TAX_LABEL_NOT =
  /\b(?:tax|vat|gst)\s*(?:invoice|id|no|number|reg\w*|#)|\binvoice\b|\bpan\b|\bincl\w*|\bexcl\w*|\bnumber\b|\b(?:tax|vat|gst)\s*(?:and|&)\s*tip/i;

/** Lower is stronger. `total` is the most common; `amount due` can also be what is left after a deposit. */
const TOTAL_LABELS: { pattern: RegExp; priority: number }[] = [
  { pattern: /\bgrand\s*total\b/i, priority: 0 },
  {
    pattern:
      /\btotal\b|\bsumme\b|\bgesamt(?:betrag)?\b|\bukupno\b|\btotale\b|\btotaal\b|\btoplam\b|\bsuma\b/i,
    priority: 1,
  },
  {
    pattern: /\bnet\s*(?:total|payable|amount)\b|\bamount\s*payable\b|\btotal\s*due\b/i,
    priority: 2,
  },
  { pattern: /\bamount\s*due\b|\bbalance\s*due\b/i, priority: 3 },
];

const ADJUSTMENT = /\b(?:services?|serv\.?|tip|gratuity|discount|disc|promo|round\w*|surcharge)\b/i;

const cents = (value: string) => Math.round(Number(value) * 1000);

type Amount = { value: string; negative: boolean };

/** The amount a row prints: the rightmost, or null when there is none (or, with `only`, more than one). */
function rowAmount(row: Row, matchEnd: number, threeDecimal: boolean, only = false): Amount | null {
  const amounts = amountsIn(row.after(matchEnd), threeDecimal);
  if (amounts.length === 0 || (only && amounts.length > 1)) return null;
  const last = amounts[amounts.length - 1]!;
  const before = amounts[amounts.length - 2];
  // `69 50` is one amount with a lost separator, or a quantity and a price: either way, not a guess.
  if (before && /^\d+$/.test(before.raw) && /^\d+$/.test(last.raw) && /^\s+$/.test(last.gap)) {
    return null;
  }
  return last;
}

const CURRENCIES: { pattern: RegExp; code: string | null; symbol?: string }[] = [
  {
    pattern:
      /\b(USD|EUR|GBP|NPR|INR|IDR|KWD|JPY|CAD|AUD|CHF|SGD|MYR|THB|PHP|PLN|HKD|CNY|AED|SAR|BHD|OMR|JOD|TND|PKR|LKR|BDT)\b/g,
    code: null,
  },
  { pattern: /€/g, code: "EUR" },
  { pattern: /£/g, code: "GBP" },
  { pattern: /\bRp\b\.?/g, code: "IDR", symbol: "Rp" },
  { pattern: /\bKD\b/g, code: "KWD", symbol: "KD" },
  { pattern: /zł/g, code: "PLN", symbol: "zł" },
  { pattern: /\bRs\b\.?|रू/g, code: null },
  { pattern: /\$/g, code: null },
];

/** The currency printed most often. A bare `$` or `Rs` has no code: it could be several. */
export function guessCurrency(lines: readonly GuessLine[]): CurrencyGuess | null {
  const seen = new Map<string, { guess: CurrencyGuess; count: number }>();
  for (const line of lines) {
    for (const { pattern, code, symbol } of CURRENCIES) {
      for (const match of line.text.matchAll(pattern)) {
        const printed = symbol ?? match[0].replace(/\.$/, "");
        const guess = {
          code: code ?? (/^[A-Z]{3}$/.test(printed) ? printed : null),
          symbol: printed,
        };
        const entry = seen.get(printed) ?? { guess, count: 0 };
        entry.count += 1;
        seen.set(printed, entry);
      }
    }
  }
  const best = [...seen.values()].sort((a, b) => b.count - a.count)[0];
  return best?.guess ?? null;
}

type Candidate = { index: number; value: string; priority: number; conf: number; label: string };

function distinct(candidates: Candidate[]) {
  return [...new Set(candidates.map((c) => c.value))];
}

/** Whether `total` is the subtotal plus tax and any service, tip, discount or rounding line, in either sign. */
function adds(total: string, subtotal: string, taxes: number, adjustments: number[]): boolean {
  let sums = [cents(subtotal) + taxes];
  for (const adjustment of adjustments.slice(0, 6)) {
    sums = sums.flatMap((s) => [s, s + adjustment, s - adjustment]);
  }
  return sums.some((s) => Math.abs(s - cents(total)) <= 11);
}

type Options = { today?: Date };

export function guessFields(lines: readonly GuessLine[], options: Options = {}): Guesses {
  const today = options.today ?? new Date();
  const rects = lines.map(rectOf);
  const currency = guessCurrency(lines);
  const threeDecimal = isThreeDecimal(currency?.code);
  const rows = lines.map((_, i) => rowOf(lines, rects, i));

  const subtotals: number[] = [];
  const adjustments: number[] = [];
  const subtotalStrings: string[] = [];
  const totals: Candidate[] = [];
  const taxes: Candidate[] = [];

  for (const row of rows) {
    const text = lines[row.index]!.text;
    const sub = SUBTOTAL.exec(text);
    if (sub) {
      const amount = rowAmount(row, sub.index + sub[0].length, threeDecimal);
      if (amount && !amount.negative) {
        subtotals.push(cents(amount.value));
        subtotalStrings.push(amount.value);
      }
      continue;
    }
    const adjust = ADJUSTMENT.exec(text);
    if (adjust && !TAX_WORD.test(text)) {
      const amount = rowAmount(row, adjust.index + adjust[0].length, threeDecimal, true);
      if (amount) adjustments.push(cents(amount.value));
    }

    const label = TOTAL_LABELS.find(({ pattern }) => pattern.test(text));
    const taxOnly = /\b(?:tax|vat|gst)\s*total\b|\btotal\s*(?:tax|vat|gst)\b/i.test(text);
    const taxed = TAX_WORD.test(text) && !/\b(?:incl\w*|inkl\w*)/i.test(text);
    if (label && !TOTAL_NOT.test(text) && !taxed) {
      const match = label.pattern.exec(text)!;
      const amount = rowAmount(row, match.index + match[0].length, threeDecimal);
      if (amount && !amount.negative && cents(amount.value) > 0) {
        totals.push({
          index: row.index,
          value: amount.value,
          priority: label.priority,
          conf: row.conf,
          label: text,
        });
      }
    }

    const taxMatch = TAX_WORD.exec(text);
    if (taxMatch && !TAX_LABEL_NOT.test(text) && (taxOnly || !/\btotal\b/i.test(text))) {
      const amount = rowAmount(row, taxMatch.index + taxMatch[0].length, threeDecimal, true);
      if (amount && !amount.negative) {
        taxes.push({
          index: row.index,
          value: amount.value,
          priority: 0,
          conf: row.conf,
          label: text.replace(/[\d.,\s]+$/, "").toLowerCase(),
        });
      }
    }
  }

  const subtotalSet = [...new Set(subtotalStrings)];
  const checks = (total: string, tax: number) =>
    subtotalSet.some((subtotal) => adds(total, subtotal, tax, adjustments));
  const hasSubtotal = subtotalSet.length > 0;

  // Tax: a repeated line is one tax; several different lines are summed only if the sum checks out.
  const uniqueTaxes = taxes.filter(
    (t, i) => taxes.findIndex((o) => o.label === t.label && o.value === t.value) === i,
  );
  const totalTax = uniqueTaxes.find((t) => /total|suma|summe|gesamt|ukupno/i.test(t.label));
  const taxPool = totalTax ? [totalTax] : uniqueTaxes;

  // Total: the strongest label wins; equal-strength lines with different amounts are told apart by
  // the subtotal check, and left empty if that can't settle it.
  let total: FieldGuess<string> | null = null;
  const best = Math.min(...totals.map((c) => c.priority));
  const strongest = totals.filter((c) => c.priority === best);
  const taxHypotheses = (): number[] => {
    if (taxPool.length === 0) return [0];
    const sum = taxPool.reduce((s, t) => s + cents(t.value), 0);
    return [...new Set([...taxPool.map((t) => cents(t.value)), sum])];
  };
  if (strongest.length > 0) {
    const values = distinct(strongest);
    const verified = values.filter((v) => taxHypotheses().some((t) => checks(v, t)));
    const pick = values.length === 1 ? values[0]! : verified.length === 1 ? verified[0]! : null;
    if (pick !== null) {
      const sources = strongest.filter((c) => c.value === pick);
      const source = sources[sources.length - 1]!;
      const ok = hasSubtotal && verified.includes(pick);
      total = {
        value: pick,
        lineIndex: source.index,
        confidence: round(source.conf * (ok ? 1 : hasSubtotal ? 0.6 : 0.85)),
        rule: "label",
      };
    }
  }

  let tax: FieldGuess<string> | null = null;
  if (taxPool.length > 0) {
    const hypotheses: { value: string; source: Candidate }[] = taxPool.map((t) => ({
      value: t.value,
      source: t,
    }));
    if (taxPool.length > 1) {
      const sum = taxPool.reduce((s, t) => s + cents(t.value), 0);
      hypotheses.push({
        value: (sum / 1000).toFixed(2),
        source: taxPool[0]!,
      });
    }
    const usable =
      taxPool.length === 1
        ? hypotheses
        : total && hasSubtotal
          ? hypotheses.filter((h) => checks(total.value, cents(h.value)))
          : [];
    const values = [...new Set(usable.map((h) => h.value))];
    if (values.length === 1) {
      const chosen = usable[0]!;
      const verified = !!total && hasSubtotal && checks(total.value, cents(chosen.value));
      tax = {
        value: chosen.value,
        lineIndex: chosen.source.index,
        confidence: round(chosen.source.conf * (verified || !total || !hasSubtotal ? 1 : 0.6)),
        rule: "label",
      };
    }
  }

  return {
    merchant: guessMerchant(lines, rects),
    date: guessDate(lines, rects, rows, today, currency),
    total,
    tax,
    currency,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

const NOT_MERCHANT =
  /receipt|invoice|\bbill\b|\btax\b|\bvat\b|welcome|thank|\border\b|\btable\b|cashier|\btel\b|phone|\bfax\b|www\.|https?:|@|\.com\b|\bpan\b|customer copy|\bcopy\b/i;

function guessMerchant(lines: readonly GuessLine[], rects: Rect[]): FieldGuess<string> | null {
  if (lines.length === 0) return null;
  const top = Math.min(...rects.map((r) => r.top));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  const limit = top + (bottom - top) * 0.3;
  for (let i = 0; i < lines.length; i++) {
    if (rects[i]!.top > limit) break;
    const text = lines[i]!.text.trim();
    const letters = (text.match(/\p{L}/gu) ?? []).length;
    const digits = (text.match(/\d/g) ?? []).length;
    const printed = text.replace(/\s/g, "").length;
    if (text.length < 3 || letters < 3 || letters / printed < 0.7 || digits > 2) continue;
    if (NOT_MERCHANT.test(text) || /,/.test(text) || /:\s*$/.test(text)) continue;
    // A name with a price beside it is an item: the photo starts below the header.
    const priced = lines.some(
      (l, j) => j !== i && onSameRow(rects[i]!, rects[j]!) && /\d/.test(l.text),
    );
    if (priced) continue;
    return { value: text, lineIndex: i, confidence: round(lines[i]!.conf), rule: "top" };
  }
  return null;
}

const DATE_LABEL = /\bdate\b|\bdated\b|\bdatum\b|\bfecha\b|\btanggal\b|\btgl\b/i;
// Bikram Sambat is printed after "Miti" or in Devanagari; never read as Gregorian.
const BS_LABEL = /\bmiti\b|मिति|वि\.?\s*सं|\bb\.?s\.?\b|bikram|\bsamvat\b/i;

function guessDate(
  lines: readonly GuessLine[],
  rects: Rect[],
  rows: Row[],
  today: Date,
  currency: CurrencyGuess | null,
): DateGuess | null {
  const monthFirst =
    currency?.code === "USD" || (currency?.code == null && currency?.symbol === "$");
  const found: { index: number; labelled: boolean; date: ReturnType<typeof datesIn>[number] }[] =
    [];
  const bsDates: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const row = rows[i]!;
    const rowText = row.text;
    const leftOf = lines
      .map((l, j) => ({ l, j }))
      .filter(
        ({ j }) => j !== i && onSameRow(rects[i]!, rects[j]!) && rects[j]!.right <= rects[i]!.left,
      );
    const context = [...leftOf.map(({ l }) => l.text), rowText].join(" ");
    if (BS_LABEL.test(context)) {
      bsDates.push(...bsToGregorian(lines[i]!.text));
      continue;
    }
    // Read each box alone: a row's text would also pick up the date of a box to its right.
    for (const date of datesIn(lines[i]!.text, today, monthFirst)) {
      if (date.shortYear && !DATE_LABEL.test(context)) continue;
      found.push({ index: i, labelled: DATE_LABEL.test(context), date });
    }
  }
  const labelled = found.filter((f) => f.labelled);
  const pool = labelled.length > 0 ? labelled : found;
  const first = pool[0];
  if (!first) return null;
  let { iso, alternative } = first.date;
  // A Miti date settles a day-month swap, and a printed disagreement leaves the field empty:
  // we can't tell which of the two the bill means.
  if (bsDates.length > 0) {
    if (!bsDates.includes(iso)) {
      if (alternative && bsDates.includes(alternative)) iso = alternative;
      else return null;
    }
    alternative = null;
  }
  const isoValues = new Set(pool.map((f) => f.date.iso));
  return {
    value: iso,
    lineIndex: first.index,
    confidence: round(lines[first.index]!.conf * (isoValues.size > 1 ? 0.6 : 1)),
    rule: first.labelled ? "label" : "pattern",
    alternative,
  };
}

/** Bikram Sambat dates in `text` (`2083/07/09` or `09/07/2083`) as Gregorian ISO days. */
function bsToGregorian(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g)) {
    const iso = bsToAd({ year: +m[1]!, month: +m[2]!, day: +m[3]! });
    if (iso) out.push(iso);
  }
  for (const m of text.matchAll(/(?<![\d.])(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?!\d)/g)) {
    const iso = bsToAd({ year: +m[3]!, month: +m[2]!, day: +m[1]! });
    if (iso) out.push(iso);
  }
  return out;
}
