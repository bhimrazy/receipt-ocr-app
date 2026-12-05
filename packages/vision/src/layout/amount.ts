/** Currencies written with three decimals, so `6.450` is six and a half and not 6,450. */
const THREE_DECIMAL = new Set(["KWD", "BHD", "OMR", "JOD", "TND"]);

export const isThreeDecimal = (code: string | null | undefined) =>
  code != null && THREE_DECIMAL.has(code);

const WESTERN = /^\d{1,3}(?:G\d{3})+$/;
const LAKH = /^\d{1,2}(?:G\d{2})*G\d{3}$/;

/** `1,234`, `1.234.567` or lakh `1,40,850` grouped with `sep`, as plain digits, or null. */
function ungroup(whole: string, sep: string): string | null {
  const marked = whole.split(sep).join("G");
  if (!marked.includes("G")) return /^\d+$/.test(marked) ? marked : null;
  return WESTERN.test(marked) || LAKH.test(marked) ? marked.replaceAll("G", "") : null;
}

const fixed = (whole: string, fraction: string) =>
  `${whole.replace(/^0+(?=\d)/, "")}.${fraction.padEnd(2, "0")}`;

/**
 * A printed amount as a plain decimal string (`22800.00`), or null when its separators can't be told
 * apart. The last separator is the decimal point when 1 or 2 digits follow it (3 for a three-decimal
 * currency); otherwise separators are grouping, in thousands or Indian lakhs. A lone separator
 * before exactly three digits is grouping (`1.234` is 1234), unless the currency has three
 * decimals or the whole part is `0`.
 */
export function normaliseAmount(raw: string, threeDecimal = false): string | null {
  const token = raw.replace(/\s+/g, "");
  if (!/^\d[\d.,]*$/.test(token)) return null;
  const last = Math.max(token.lastIndexOf("."), token.lastIndexOf(","));
  if (last < 0) return fixed(token, "");
  const sep = token[last]!;
  const other = sep === "." ? "," : ".";
  const head = token.slice(0, last);
  const tail = token.slice(last + 1);
  if (!/^\d{1,3}$/.test(tail)) return null;
  const decimal = tail.length < 3 || threeDecimal || head === "0";
  if (decimal) {
    if (head.includes(sep)) return null;
    const whole = ungroup(head, other);
    return whole === null ? null : fixed(whole, tail);
  }
  if (head.includes(other)) return null;
  const whole = ungroup(token, sep);
  return whole === null ? null : fixed(whole, "");
}

export type AmountToken = {
  /** Plain decimal string, or null for a number whose separators can't be read. */
  value: string | null;
  negative: boolean;
  /** As printed. */
  raw: string;
};

/**
 * `22, 800` is 22,800 and `583.` `968` is 583.968: a separator, a space, then exactly three digits
 * that end the number. `5, 100 200` and `1, 250.50` are not split amounts.
 */
const closeSplit = (text: string) =>
  text.replace(/(\d)([.,])\s+(?=\d{3}(?!\d)(?!\s+\d)(?![.,]\d))/g, "$1$2");

const DATE_LIKE = /\d{1,4}[-/.]\d{1,2}[-/.]\d{2,4}/g;
const TIME_LIKE = /\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?/gi;
/** ISO codes the page recognises as a printed currency. */
export const CURRENCY_CODES =
  "USD|EUR|GBP|NPR|INR|IDR|KWD|JPY|CAD|AUD|CHF|SGD|MYR|THB|PHP|PLN|HKD|CNY|AED|SAR|BHD|OMR|JOD|TND|PKR|LKR|BDT";
const CURRENCY_PREFIX = new RegExp(
  `(?<![A-Za-z])(?:${CURRENCY_CODES}|NRs|Rs|Rp|RM|KD|Tk)\\.?(?=\\d)`,
  "g",
);
const PERCENT = /\d+(?:[.,]\d+)?\s*%/g;

/**
 * Every number in `text`, in reading order. Percentages, dates and times are not amounts. A number
 * that can't be read stays in the list with a null value, so a row holding one is never settled by
 * the amount beside it.
 */
export function amountsIn(text: string, threeDecimal = false): AmountToken[] {
  const clean = closeSplit(
    text
      .replace(CURRENCY_PREFIX, " ")
      .replace(PERCENT, " ")
      .replace(DATE_LIKE, " ")
      .replace(TIME_LIKE, " "),
  );
  const out: AmountToken[] = [];
  for (const match of clean.matchAll(/(?<![\w.,])\d[\d.,]*\d(?!\w)|(?<![\w.,])\d(?!\w)/g)) {
    const before = clean.slice(0, match.index);
    out.push({
      value: normaliseAmount(match[0], threeDecimal),
      negative: /[-−(]\s*[^\d\s]{0,3}\s*$/.test(before),
      raw: match[0],
    });
  }
  return out;
}

/** A plain decimal string in thousandths, so sums of amounts stay exact. */
export const toMilli = (value: string) => Math.round(Number(value) * 1000);

/** Thousandths as a plain decimal string: two decimals, or three when the third is not zero. */
export const fromMilli = (n: number) => {
  const text = (n / 1000).toFixed(3);
  return text.endsWith("0") ? text.slice(0, -1) : text;
};
