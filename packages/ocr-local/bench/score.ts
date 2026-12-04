import type { Quad } from "@receipt-ocr/vision";

/** A line from the Python reference: box as `[x, y]` pairs. */
export type RefLine = { text: string; conf: number; box: number[][] };

type Truth = {
  merchant?: string | string[] | null;
  receiptDate?: string | null;
  tax?: number | null;
  total?: number | null;
  items?: { name: string; totalPrice: number | null; unitPrice?: number | null }[];
  _meta?: { printedDates?: { text: string }[] };
};

const digits = (s: string) => s.replace(/\D/g, "");
const unpad = (s: string) => s.replace(/^0+(?=\d)/, "");

/** The recogniser often reads "22,800" as "22, 800": a space after a separator joins the number. */
const joinSplitNumbers = (line: string) => line.replace(/([.,])\s+(?=\d)/g, "$1");

/** Each whitespace token's digits, for matching dates whatever their separators. */
function digitTokens(lines: string[]): Set<string> {
  const out = new Set<string>();
  for (const line of lines) {
    for (const token of joinSplitNumbers(line).split(/\s+/)) {
      const d = digits(token);
      if (d) out.add(unpad(d));
    }
  }
  return out;
}

/**
 * The numbers in the OCR text with their separators, such as "22.80" or "1,250". Digits joined to
 * other digits by "-", "/" or ":" are a date, time or code ("2020-01-09", "13:18"), not an amount.
 */
function numberTokens(lines: string[]): string[] {
  const number = /(?<!\d[-/:.,]?)\d(?:[\d.,]*\d)?(?![-/:.,]?\d)/g;
  return lines.flatMap((line) => joinSplitNumbers(line).match(number) ?? []);
}

/**
 * Whether a printed number can be the amount `n`: its digits match one of `n`'s forms with 0 to
 * 3 decimals and its separators fit that form. With decimals, the last group has exactly that
 * many digits; groups before it (or every group of a whole number) are thousands of 3 digits,
 * or Indian lakh groups (1,59,160). So "5" or "228" never matches 5.50 or 22.80, and "2,28"
 * never matches 228.
 */
export function printsAmount(token: string, n: number): boolean {
  const groups = token.split(/[.,]/);
  const thousands = (gs: string[]) =>
    gs.slice(1).every((g, i, rest) => g.length === 3 || (g.length === 2 && i < rest.length - 1));
  return [0, 1, 2, 3].some((dp) => {
    if (Number(n.toFixed(dp)) !== n) return false;
    if (unpad(digits(token)) !== unpad(digits(n.toFixed(dp)))) return false;
    if (dp === 0) return thousands(groups);
    return groups.length > 1 && groups.at(-1)!.length === dp && thousands(groups.slice(0, -1));
  });
}

/** A date's digits as it may be printed: day, month and year in the common orders. */
function dateForms(iso: string): string[] {
  const [y, m, d] = iso.split("-") as [string, string, string];
  const yy = y.slice(2);
  return [d + m + y, m + d + y, y + m + d, d + m + yy, m + d + yy].map((s) =>
    s.replace(/^0+(?=\d)/, ""),
  );
}

type Tally = { found: number; of: number };

/**
 * Key-token recall: the share of ground-truth values (total, tax, dates, item prices) whose
 * digits appear as one token of the OCR text. Zero amounts are skipped (too easy to match).
 */
export function keyTokenRecall(truth: Truth, lines: string[]) {
  const tokens = digitTokens(lines);
  const numbers = numberTokens(lines);
  const tally = <T>(values: T[], hit: (v: T) => boolean): Tally => ({
    found: values.filter(hit).length,
    of: values.length,
  });
  const amounts = (ns: (number | null | undefined)[]) =>
    tally(
      ns.filter((n): n is number => !!n),
      (n) => numbers.some((t) => printsAmount(t, n)),
    );
  const printed = truth._meta?.printedDates?.map((d) => [unpad(digits(d.text))]);
  const dates = printed ?? (truth.receiptDate ? [dateForms(truth.receiptDate)] : []);
  const total = amounts([truth.total]);
  const tax = amounts([truth.tax]);
  const date = tally(dates, (forms) => forms.some((f) => tokens.has(f)));
  const price = amounts((truth.items ?? []).map((i) => i.totalPrice));
  return {
    total,
    tax,
    date,
    price,
    overall: {
      found: total.found + tax.found + date.found + price.found,
      of: total.of + tax.of + date.of + price.of,
    },
  };
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1);

/** Share of the words in the merchant and item names that the OCR text contains. */
export function nameWordRecall(truth: Truth, lines: string[]): Tally {
  const seen = new Set(lines.flatMap(words));
  const merchant = Array.isArray(truth.merchant) ? truth.merchant[0] : truth.merchant;
  const wanted = [merchant ?? "", ...(truth.items ?? []).map((i) => i.name)].flatMap(words);
  return { found: wanted.filter((w) => seen.has(w)).length, of: wanted.length };
}

export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length]!;
}

type Box = { x0: number; y0: number; x1: number; y1: number };
const bounds = (pts: { x: number; y: number }[]): Box => ({
  x0: Math.min(...pts.map((p) => p.x)),
  y0: Math.min(...pts.map((p) => p.y)),
  x1: Math.max(...pts.map((p) => p.x)),
  y1: Math.max(...pts.map((p) => p.y)),
});
function iou(a: Box, b: Box): number {
  const w = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const h = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const inter = w * h;
  const area = (r: Box) => (r.x1 - r.x0) * (r.y1 - r.y0);
  return inter / (area(a) + area(b) - inter || 1);
}

/**
 * Parity with the reference: each reference line is matched to the unused line of ours with the
 * highest box IoU (0.5 or more). CER is our text against the reference text over matched lines.
 */
export function matchLines(ref: RefLine[], ours: { text: string; box: Quad }[]) {
  const used = new Set<number>();
  let matched = 0;
  let edits = 0;
  let chars = 0;
  let exact = 0;
  const ourBoxes = ours.map((l) => bounds(l.box));
  for (const r of ref) {
    const rb = bounds(r.box.map(([x, y]) => ({ x: x!, y: y! })));
    let best = -1;
    let bestIou = 0.5;
    ourBoxes.forEach((b, i) => {
      const v = iou(rb, b);
      if (!used.has(i) && v >= bestIou) {
        best = i;
        bestIou = v;
      }
    });
    if (best < 0) continue;
    used.add(best);
    matched++;
    edits += editDistance(ours[best]!.text, r.text);
    chars += r.text.length;
    if (ours[best]!.text === r.text) exact++;
  }
  return { refLines: ref.length, ourLines: ours.length, matched, exact, edits, chars };
}
