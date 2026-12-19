import { bsToAd } from "@receipt-ocr/calendar";
import {
  amountsIn,
  CURRENCY_CODES,
  fromMilli,
  isThreeDecimal,
  segmentReceipt,
  toMilli,
  type ReceiptSegments,
} from "@receipt-ocr/vision";
import { datesIn } from "./date";

/**
 * Field guesses for the signed-out receipt-to-CSV page, from OCR lines. Pure and client-safe: no
 * imports beyond pure packages and the helpers beside it. Every guess is matched by a printed label
 * (or, for the merchant and a date, by position and shape), and a field is left empty when the
 * lines can't settle it: a wrong amount in a box is worse than an empty box. No line text goes into
 * an error.
 */

/** Structurally an `OcrLine` from `@receipt-ocr/ocr-local`, so this file doesn't depend on it. */
export type GuessLine = {
  text: string;
  conf: number;
  /** Corner points of the line, top-left first, in page pixels. */
  box: readonly { x: number; y: number }[];
};

export type FieldGuess<T> = {
  value: T;
  /** The label's line (or, for merchant and date, the line read) in the input array. */
  lineIndex: number;
  /** For a total or tax printed in a separate box beside its label: that box's line. */
  amountLineIndex?: number;
  /** 0 to 1: the weakest line read, lowered when the amounts don't add up or the reading is a guess. */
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

const MAX_TILT = (20 * Math.PI) / 180;
const MAX_SPREAD = (2.5 * Math.PI) / 180;

type Tilt = { angle: number; width: number; cy: number; wide: boolean };

/** The top edge's angle, width and vertical centre of each line that has a four-corner box. */
function tilts(lines: readonly GuessLine[]): { all: Tilt[]; wide: Tilt[] } {
  const all = lines
    .filter((l) => l.box.length >= 4)
    .flatMap((l) => {
      const [a, b, , d] = l.box as [GuessLine["box"][number], ...GuessLine["box"]];
      const width = Math.hypot(b!.x - a.x, b!.y - a.y);
      const height = Math.hypot(d!.x - a.x, d!.y - a.y);
      if (width <= height) return [];
      const wide = width >= 3 * height;
      return [{ angle: Math.atan2(b!.y - a.y, b!.x - a.x), width, cy: (a.y + d!.y) / 2, wide }];
    });
  return { all, wide: all.filter((t) => t.wide) };
}

const median = (values: number[]) => values.sort((x, y) => x - y)[Math.floor(values.length / 2)]!;

/** The angle at quantile `q`, each line counted by its width so a long line outvotes a short word. */
function weightedQuantile(items: Tilt[], q: number): number {
  const sorted = [...items].sort((x, y) => x.angle - y.angle);
  const target = sorted.reduce((s, t) => s + t.width, 0) * q;
  let seen = 0;
  for (const t of sorted) {
    seen += t.width;
    if (seen >= target) return t.angle;
  }
  return 0;
}

/**
 * The page's tilt: the median top-edge angle of its wide lines, or, with fewer than three, the
 * width-weighted median of all its boxes. Null when no angle can be read or it is past the cap: a
 * page that tilted can't be read row by row, and assuming it level would pair the wrong amounts.
 */
function pageAngle(lines: readonly GuessLine[]): number | null {
  if (lines.length === 0) return 0;
  const { all, wide } = tilts(lines);
  if (all.length === 0) return null;
  // Lines that disagree by more than the spread a straight page allows (a skewed header on a level
  // body, a keystone) leave no single angle to level the rows by.
  const pool = wide.length >= 3 ? wide : all;
  if (weightedQuantile(pool, 0.75) - weightedQuantile(pool, 0.25) > MAX_SPREAD) return null;
  const angle = weightedQuantile(pool, 0.5);
  // The wide lines and the short words (the labels and amounts) must agree too.
  if (Math.abs(median(all.map((t) => t.angle)) - angle) > MAX_SPREAD) return null;
  return Math.abs(angle) <= MAX_TILT ? angle : null;
}

/** The tilt near one line, from its three nearest wide lines, so a keystoned photo levels locally. */
function angleNear(lines: readonly GuessLine[], index: number, fallback: number): number {
  const { all, wide } = tilts(lines);
  const pool = wide.length >= 3 ? wide : all;
  const box = lines[index]!.box;
  if (pool.length === 0 || box.length < 4) return fallback;
  const cy = (box[0]!.y + box[3]!.y) / 2;
  const nearest = [...pool].sort((x, y) => Math.abs(x.cy - cy) - Math.abs(y.cy - cy)).slice(0, 3);
  const local = median(nearest.map((t) => t.angle));
  return Math.abs(local) <= MAX_TILT ? local : fallback;
}

/** Each line's box in a frame turned by `angle`, so a tilted photo's rows are still level. */
function uprightRects(lines: readonly GuessLine[], angle: number): Rect[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return lines.map((line) => {
    const xs = line.box.map((p) => p.x * cos + p.y * sin);
    const ys = line.box.map((p) => -p.x * sin + p.y * cos);
    return {
      left: Math.min(...xs),
      right: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
    };
  });
}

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
  /** The boxes to the label's right, left to right, with their line index. */
  mates: { index: number; text: string }[];
  /** Text after the label word in the label's own box only. */
  own: (matchEnd: number) => string;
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
    mates: mates.map(({ line, i }) => ({ index: i, text: line.text })),
    own: (matchEnd) => label.text.slice(matchEnd),
    conf: Math.min(label.conf, ...mates.map(({ line }) => line.conf)),
  };
}

const SUBTOTAL = /\bsub[\s-]*total\b|\bzwischensumme\b/i;
const TOTAL_NOT =
  /\b(items?|qty|quantity|pcs|pieces|units?|weight|nights?|guests?|lines|articles?|litres?|liters?|gallons?|miles|year|ytd|saved|saving|savings|cash|change|tender(?:ed)?|paid|payment|card|visa|master(?:card)?|credit|debit|round(?:ing|ed)?|points?|discount|tip|gratuity|service|before|excl|exclusive|pre-?tax|without|number|count|invoice|auth)\b/i;
const TAX_WORD = /\b(?:tax|vat|(?:c|s|i|ut)?gst|hst|pst|iva|mwst|ppn|pb1|ptu)\b/i;
const TAX_LABEL_NOT =
  /\b(?:tax|vat|gst)\s*(?:invoice|id|no|number|reg\w*|#|sales)\b|\binvoice\b|\bpan\b|\bincl\w*|\bexcl\w*|\bnumber\b|\b(?:tax|vat|gst)\s*(?:and|&)\s*tip|\b(?:exempt|free|before|non|refund\w*|zero)\b/i;

/**
 * Lower is stronger; the most specific pattern is listed first because `total due` and `net total`
 * also contain `total`. `amount due` can also be what is left after a deposit.
 */
const TOTAL_LABELS: { pattern: RegExp; priority: number }[] = [
  { pattern: /\bgrand\s*total\b/i, priority: 0 },
  { pattern: /\btotal\s*due\b|\bnet\s*(?:total|payable)\b|\bamount\s*payable\b/i, priority: 2 },
  { pattern: /\bamount\s*due\b|\bbalance\s*due\b|\bgross\s*(?:amount|total)\b/i, priority: 3 },
  {
    pattern:
      /\btotal\b|\bsumme\b|\bgesamt(?:betrag)?\b|\bukupno\b|\btotale\b|\btotaal\b|\btoplam\b|\bsuma\b/i,
    priority: 1,
  },
];

/**
 * Any row that could print the final amount, wider than `TOTAL_NOT` lets through as a total: a
 * total with service or tip, a payable, a gross, a balance. Only used to doubt a smaller pick.
 */
const FINAL_AMOUNT = /\btotal\b|\bto\s*pay\b|\bpayable\b|\bgross\b|\bbalance\b|\bamount\s*due\b/i;
const FINAL_NOT =
  /\b(?:cash|tender(?:ed)?|paid|change|card|visa|master(?:card)?|credit|debit|saved|saving|savings|discount|points?|items?|qty|quantity|pcs|pieces|units?|weight|nights?|guests?|lines|articles?|litres?|liters?|gallons?|miles|loyalty|previous|round\w*|year|ytd|deposit|excl\w*|before|pre-?tax|without|number|count)\b/i;

const ADJUSTMENT = /\b(?:services?|serv\.?|tip|gratuity|discount|disc|promo|round\w*|surcharge)\b/i;

type Amount = {
  value: string;
  negative: boolean;
  ambiguous: boolean;
  integer: boolean;
  /** The line the amount is printed on: the label's own, or a box to its right. */
  lineIndex: number;
};

/** One separator and exactly three digits: `6.450` is 6,450 or six and a half. */
const LONE_THOUSANDS = /^\d{1,3}[.,]\d{3}$/;

/**
 * The one amount a row prints after the label, or null when it prints none, more than one (a
 * quantity, a date's year, a fragment), or one whose separators can't be read.
 */
function rowAmount(row: Row, matchEnd: number, threeDecimal: boolean): Amount | null {
  const amounts = amountsIn(row.after(matchEnd), threeDecimal);
  const only = amounts[0];
  if (amounts.length !== 1 || !only || only.value === null) return null;
  return {
    value: only.value,
    negative: only.negative,
    ambiguous:
      !threeDecimal &&
      LONE_THOUSANDS.test(only.raw) &&
      !only.raw.startsWith("0") &&
      !/\/\s*[-–]/.test(row.after(matchEnd)),
    integer: /^\d+$/.test(only.raw),
    lineIndex:
      amountsIn(row.own(matchEnd), threeDecimal).length > 0
        ? row.index
        : (row.mates.find((mate) => amountsIn(mate.text, threeDecimal).length > 0)?.index ??
          row.index),
  };
}

const CURRENCIES: { pattern: RegExp; code: string | null; symbol?: string }[] = [
  {
    pattern: new RegExp(`(?<![A-Za-z])(${CURRENCY_CODES})(?![A-Za-z])`, "g"),
    code: null,
  },
  { pattern: /€/g, code: "EUR" },
  { pattern: /£/g, code: "GBP" },
  { pattern: /(?<![A-Za-z])Rp(?![A-Za-z])\.?/g, code: "IDR", symbol: "Rp" },
  { pattern: /(?<![A-Za-z])KD(?![A-Za-z])/g, code: "KWD", symbol: "KD" },
  { pattern: /zł/g, code: "PLN", symbol: "zł" },
  { pattern: /(?<![A-Za-z])Rs(?![A-Za-z])\.?|रू/g, code: null },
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

/** `0.750` that no unit or multiplier follows: a weight (`0.500 kg`) or a rate is not a price. */
const ZERO_THREE =
  /(?<![\w.,])0[.,]\d{3}(?![\d.,])(?!\s*(?:(?:kg|kgs|g|gm|gms|l|lt|ltr|ltrs|ml|lb|lbs|oz|x|pcs|nos|units?|each|ea)\b|[@/×]))/gi;

/**
 * How the receipt prints its amounts: with two decimals, three decimals under one (`0.750`), or
 * with grouped thousands of two groups or more (`1.234.567`; one group, `6.450`, is the question).
 */
function amountStyle(lines: readonly GuessLine[]) {
  let twoDecimals = 0;
  let grouped = 0;
  let zeroThree = 0;
  let commaThousands = 0;
  for (const { text } of lines) {
    for (const token of amountsIn(text)) {
      if (/^\d+[.,]\d{2}$/.test(token.raw)) twoDecimals += 1;
      else if (/^[1-9]\d{0,2}(?:[.,]\d{3}){2,}$/.test(token.raw)) grouped += 1;
    }
  }
  for (const { text } of lines) commaThousands += /\d,\d{3}(?!\d)/.test(text) ? 1 : 0;
  for (const { text } of lines) zeroThree += [...text.matchAll(ZERO_THREE)].length;
  return { twoDecimals, grouped, zeroThree, commaThousands };
}

type Candidate = {
  index: number;
  amountIndex: number;
  value: string;
  priority: number;
  conf: number;
  label: string;
  ambiguous: boolean;
};

/** Whether `total` is the subtotal plus tax and any service, tip, discount or rounding line, in either sign. */
function adds(total: string, subtotal: string, taxes: number, adjustments: number[]): boolean {
  let sums = [toMilli(subtotal) + taxes];
  for (const adjustment of adjustments.slice(0, 6)) {
    sums = sums.flatMap((s) => [s, s + adjustment, s - adjustment]);
  }
  return sums.some((s) => Math.abs(s - toMilli(total)) <= 11);
}

const amountLine = (c: Candidate) =>
  c.amountIndex === c.index ? {} : { amountLineIndex: c.amountIndex };

/**
 * Whether the item rows clearly contradict the total: two or more items, each printing its own
 * amount on its own row, whose sum is not the total (alone or as a subtotal with a tax reading and
 * the adjustments) nor any amount printed in the totals block. Items that do add up never raise the
 * total's confidence: a total printed before the tip, or a pre-tax "Total", adds up too. False when
 * the items can't be trusted: a wrapped row, an item with no amount, an amount whose thousands
 * separator could be a decimal point, or a total outside the totals block.
 */
function itemsContradict(
  segments: ReceiptSegments,
  lines: readonly GuessLine[],
  source: Candidate,
  total: string,
  taxHypotheses: readonly number[],
  adjustments: number[],
  threeDecimal: boolean,
  thousandsDoubt: boolean,
): boolean {
  const items = segments.itemRows;
  if (items.length < 2 || thousandsDoubt || threeDecimal) return false;
  if (segments.blockOf[source.amountIndex] !== "totals") return false;
  if (items.some((item) => item.wrapped || item.amount === null)) return false;
  const sum = items.reduce((s, item) => s + toMilli(item.amount!), 0);
  if (sum <= 0) return false;
  const asSubtotal = fromMilli(sum);
  if ([0, ...taxHypotheses].some((tax) => adds(total, asSubtotal, tax, adjustments))) return false;
  const printed = segments.totals.flatMap((i) =>
    amountsIn(lines[i]!.text).flatMap((t) => (t.value === null ? [] : [toMilli(t.value)])),
  );
  return !printed.includes(sum);
}

type Options = { today?: Date };

export function guessFields(lines: readonly GuessLine[], options: Options = {}): Guesses {
  const today = options.today ?? new Date();
  const angle = pageAngle(lines);
  const rects = uprightRects(lines, angle ?? 0);
  const currency = guessCurrency(lines);
  const style = amountStyle(lines);
  // A `0.750` is a three-decimal amount only on a receipt with no currency symbol and no
  // two-decimal or comma-grouped amounts: otherwise it is a weight, a rate or a quantity.
  const threeDecimal =
    isThreeDecimal(currency?.code) ||
    (currency === null &&
      style.zeroThree > 0 &&
      style.twoDecimals === 0 &&
      style.commaThousands === 0);
  // A row is paired with the page's angle and with the angle near its label. A page with no amount
  // on the page-angle row takes the local pairing (a keystone); two different amounts mean the
  // page can't be read there, so the row is dropped.
  const rows = lines.map((_, i): Row | null => {
    const base = rowOf(lines, rects, i);
    const local = angle === null ? 0 : angleNear(lines, i, angle);
    if (local === angle) return base;
    const near = rowOf(lines, uprightRects(lines, local), i);
    const [a, b] = [base, near].map((r) =>
      amountsIn(r.after(lines[i]!.text.length))
        .map((t) => t.raw)
        .join("|"),
    );
    if (a === "") return near;
    return a === b ? base : null;
  });
  // `6.450` with no currency code is a doubt unless the other amounts agree it is thousands: some
  // print two decimals, or several print grouped thousands.
  const readsAsThousands = style.twoDecimals >= 1 || style.grouped >= 3;
  // Any `6.450` on the page: the item sum could be off by a factor of a thousand.
  const thousandsDoubt = lines.some(({ text }) =>
    amountsIn(text).some((t) => LONE_THOUSANDS.test(t.raw) && !t.raw.startsWith("0")),
  );
  // A bare `59500` on a receipt that prints `595.00` is a lost decimal point, not an amount.
  const lostDecimal = (amount: Amount) => amount.integer && style.twoDecimals >= 1;
  const segments = segmentReceipt(lines, { threeDecimal });

  const adjustments: number[] = [];
  const subtotals: string[] = [];
  const totals: Candidate[] = [];
  const taxes: Candidate[] = [];
  const finals: number[] = [];

  for (const row of rows) {
    if (!row) continue;
    const text = lines[row.index]!.text;
    const sub = SUBTOTAL.exec(text);
    if (sub) {
      const amount = rowAmount(row, sub.index + sub[0].length, threeDecimal);
      if (amount && !amount.negative) subtotals.push(amount.value);
      continue;
    }
    const adjust = ADJUSTMENT.exec(text);
    if (adjust && !TAX_WORD.test(text)) {
      const amount = rowAmount(row, adjust.index + adjust[0].length, threeDecimal);
      if (amount) adjustments.push(toMilli(amount.value));
    }

    const label = TOTAL_LABELS.find(({ pattern }) => pattern.test(text));
    const taxOnly = /\b(?:tax|vat|gst)\s*total\b|\btotal\s*(?:tax|vat|gst)\b/i.test(text);
    const taxed = TAX_WORD.test(text) && !/\b(?:incl\w*|inkl\w*)/i.test(text);
    if (FINAL_AMOUNT.test(text) && !FINAL_NOT.test(text) && !taxed) {
      const match = FINAL_AMOUNT.exec(text)!;
      const amount = rowAmount(row, match.index + match[0].length, threeDecimal);
      if (amount && !amount.negative) finals.push(toMilli(amount.value));
    }
    if (label && !TOTAL_NOT.test(text) && !taxed) {
      const match = label.pattern.exec(text)!;
      const amount = rowAmount(row, match.index + match[0].length, threeDecimal);
      if (amount && !amount.negative && toMilli(amount.value) > 0 && !lostDecimal(amount)) {
        totals.push({
          index: row.index,
          amountIndex: amount.lineIndex,
          value: amount.value,
          priority: label.priority,
          conf: row.conf,
          label: text,
          ambiguous: amount.ambiguous,
        });
      }
    }

    const taxMatch = TAX_WORD.exec(text);
    if (taxMatch && !TAX_LABEL_NOT.test(text) && (taxOnly || !/\btotal\b/i.test(text))) {
      const amount = rowAmount(row, taxMatch.index + taxMatch[0].length, threeDecimal);
      if (amount && !amount.negative && !lostDecimal(amount)) {
        taxes.push({
          index: row.index,
          amountIndex: amount.lineIndex,
          value: amount.value,
          priority: 0,
          conf: row.conf,
          label: text.replace(/[\d.,\s]+$/, "").toLowerCase(),
          ambiguous: amount.ambiguous,
        });
      }
    }
  }

  if (angle === null) {
    totals.length = 0;
    taxes.length = 0;
  }

  const subtotalSet = [...new Set(subtotals)];
  const checks = (total: string, tax: number) =>
    subtotalSet.some((subtotal) => adds(total, subtotal, tax, adjustments));
  const hasSubtotal = subtotalSet.length > 0;
  const doubt = (c: Candidate) => (c.ambiguous && !currency?.code && !readsAsThousands ? 0.6 : 1);

  // Tax: a repeated line is one tax; several different lines are summed only if the sum checks out.
  const uniqueTaxes = taxes.filter(
    (t, i) => taxes.findIndex((o) => o.label === t.label && o.value === t.value) === i,
  );
  const totalTax = uniqueTaxes.find((t) => /total|suma|summe|gesamt|ukupno/i.test(t.label));
  const taxPool = totalTax ? [totalTax] : uniqueTaxes;
  const taxSum = taxPool.reduce((s, t) => s + toMilli(t.value), 0);

  // Total: the strongest label wins; equal-strength lines with different amounts are told apart by
  // the subtotal check, and left empty if that can't settle it. A weaker label (amount due, gross
  // amount) printing more than the pick means the pick may be a part, so it is left empty unless
  // the subtotal check backs it.
  let total: FieldGuess<string> | null = null;
  const best = Math.min(...totals.map((c) => c.priority));
  const strongest = totals.filter((c) => c.priority === best);
  const taxHypotheses =
    taxPool.length === 0 ? [0] : [...new Set([...taxPool.map((t) => toMilli(t.value)), taxSum])];
  if (strongest.length > 0) {
    const values = [...new Set(strongest.map((c) => c.value))];
    const verified = values.filter((v) => taxHypotheses.some((t) => checks(v, t)));
    const pick = values.length === 1 ? values[0]! : verified.length === 1 ? verified[0]! : null;
    const ok = pick !== null && hasSubtotal && verified.includes(pick);
    const outgrown =
      pick !== null &&
      !ok &&
      (finals.some((f) => f > toMilli(pick)) ||
        totals.some((c) => c.priority > best && toMilli(c.value) > toMilli(pick)));
    if (pick !== null && !outgrown) {
      const sources = strongest.filter((c) => c.value === pick);
      const source = sources[sources.length - 1]!;
      const weak = best >= 3 ? 0.6 : 1;
      // Items that contradict only lower a total no printed subtotal backs: when two printed
      // amounts agree, the item rows are the likelier misread.
      const contradicted =
        !ok &&
        itemsContradict(
          segments,
          lines,
          source,
          pick,
          taxHypotheses,
          adjustments,
          threeDecimal,
          thousandsDoubt,
        );
      const backing = ok ? 1 : hasSubtotal || contradicted ? 0.6 : 0.85;
      total = {
        value: pick,
        lineIndex: source.index,
        ...amountLine(source),
        confidence: round(source.conf * backing * doubt(source) * weak),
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
    if (taxPool.length > 1) hypotheses.push({ value: fromMilli(taxSum), source: taxPool[0]! });
    const usable =
      taxPool.length === 1
        ? hypotheses
        : total && hasSubtotal
          ? hypotheses.filter((h) => checks(total.value, toMilli(h.value)))
          : [];
    const values = [...new Set(usable.map((h) => h.value))];
    if (values.length === 1) {
      const chosen = usable[0]!;
      const verified = !!total && hasSubtotal && checks(total.value, toMilli(chosen.value));
      tax = {
        value: chosen.value,
        lineIndex: chosen.source.index,
        // A summed tax has no single line that prints it.
        ...(chosen.value === chosen.source.value ? amountLine(chosen.source) : {}),
        confidence: round(
          chosen.source.conf *
            (verified || !total || !hasSubtotal ? 1 : 0.6) *
            doubt(chosen.source),
        ),
        rule: "label",
      };
    }
  }

  return {
    merchant: guessMerchant(lines, rects, segments),
    date: guessDate(lines, rects, today, currency),
    total,
    tax,
    currency,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

const NOT_MERCHANT =
  /receipt|invoice|\bbill\b|\btax\b|\bvat\b|welcome|thank|\border\b|\btable\b|cashier|\btel\b|phone|\bfax\b|www\.|https?:|@|\.com\b|\bpan\b|customer copy|\bcopy\b|\bcash\b|\bsale\b|\bserver\b|\boriginal\b|\bduplicate\b|\bestimate\b|\bmemo\b|\bguest\b/i;

/** The top line is a position guess, not a label match, so it never reads as sure. */
const MERCHANT_MAX_CONFIDENCE = 0.7;

/**
 * Whether line `i` sits below a priced item row, on a receipt whose item rows look like items: two
 * or more priced, one printing decimals or grouped thousands. Whole numbers alone (`Check 5258`,
 * `Reg 3` on a receipt with no items) are too little to say the header is missing.
 */
function belowPricedItem(
  segments: ReceiptSegments,
  lines: readonly GuessLine[],
  rects: Rect[],
  i: number,
): boolean {
  const priced = segments.itemRows.flatMap(({ priceLine }) =>
    priceLine === null ? [] : [priceLine],
  );
  const middle = (rects[i]!.top + rects[i]!.bottom) / 2;
  return (
    priced.length >= 2 &&
    priced.some((p) => /\d[.,]\d{1,3}(?!\d)/.test(lines[p]!.text)) &&
    priced.some((p) => rects[p]!.bottom <= middle)
  );
}

function guessMerchant(
  lines: readonly GuessLine[],
  rects: Rect[],
  segments: ReceiptSegments,
): FieldGuess<string> | null {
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
    // A name-like line among the items, below a priced item, is an item (a free one, a wrapped
    // name): the photo starts below the header, and a later line would only be further from one.
    if (segments.blockOf[i] !== "header" && belowPricedItem(segments, lines, rects, i)) return null;
    return {
      value: text,
      lineIndex: i,
      confidence: round(Math.min(MERCHANT_MAX_CONFIDENCE, lines[i]!.conf)),
      rule: "top",
    };
  }
  return null;
}

const DATE_LABEL = /\bdate\b|\bdated\b|\bdatum\b|\bfecha\b|\btanggal\b|\btgl\b/i;
// Bikram Sambat is printed after "Miti" or in Devanagari; never read as Gregorian.
const BS_LABEL = /\bmiti\b|मिति|वि\.?\s*सं|\bb\.?s\.?\b|bikram|\bsamvat\b/i;

function guessDate(
  lines: readonly GuessLine[],
  rects: Rect[],
  today: Date,
  currency: CurrencyGuess | null,
): DateGuess | null {
  // Only a USD code says month first. A bare `$` could be Australian, Canadian or Singaporean, and
  // those print the day first; with no hint either, day first is the common order.
  const monthFirst = currency?.code === "USD";
  const found: { index: number; labelled: boolean; date: ReturnType<typeof datesIn>[number] }[] =
    [];
  const bsDates: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    // The box's own text and the label box just left of it: `Date:` or `Miti:` in its own box labels
    // the one beside it, but a box that holds a date is never a label for the next one.
    const left = lines
      .map((l, j) => ({ l, j }))
      .filter(
        ({ j }) => j !== i && onSameRow(rects[i]!, rects[j]!) && rects[j]!.right <= rects[i]!.left,
      )
      .sort((a, b) => rects[b.j]!.right - rects[a.j]!.right)[0];
    const label = left && !/\d/.test(left.l.text) ? left.l.text : "";
    const context = `${label} ${lines[i]!.text}`;
    if (BS_LABEL.test(context)) {
      bsDates.push(...bsToGregorian(lines[i]!.text));
      continue;
    }
    for (const date of datesIn(lines[i]!.text, today, monthFirst)) {
      const labelled = DATE_LABEL.test(context);
      if (date.shortYear && !labelled) continue;
      found.push({ index: i, labelled, date });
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
  const doubt = (isoValues.size > 1 ? 0.6 : 1) * (alternative ? 0.6 : 1);
  return {
    value: iso,
    lineIndex: first.index,
    confidence: round(lines[first.index]!.conf * doubt),
    rule: first.labelled ? "label" : "pattern",
    alternative,
  };
}

/**
 * Bikram Sambat dates in `text` (`2083/07/09`, `09/07/2083` or `083-07-09`, a year written without its
 * leading 2) as Gregorian ISO days.
 */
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
  for (const m of text.matchAll(/(?<![\d.])0(\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g)) {
    const iso = bsToAd({ year: 2000 + +m[1]!, month: +m[2]!, day: +m[3]! });
    if (iso) out.push(iso);
  }
  return out;
}
