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
  value: string;
  negative: boolean;
  /** As printed, and the text between this token and the previous one. */
  raw: string;
  gap: string;
};

/** `22, 800` is 22,800 and `583.` `968` is 583.968: a separator, a space, then exactly three digits. */
const closeSplit = (text: string) => text.replace(/(\d)([.,])\s+(?=\d{3}(?!\d))/g, "$1$2");

/** Every amount in `text`, in reading order. Percentages are not amounts. */
export function amountsIn(text: string, threeDecimal = false): AmountToken[] {
  const clean = closeSplit(text.replace(/\d+(?:[.,]\d+)?\s*%/g, " "));
  const out: AmountToken[] = [];
  let previousEnd = 0;
  for (const match of clean.matchAll(/(?<![\w.,])\d[\d.,]*\d(?!\w)|(?<![\w.,])\d(?![\w.,])/g)) {
    const value = normaliseAmount(match[0], threeDecimal);
    if (value === null) continue;
    const before = clean.slice(0, match.index);
    out.push({
      value,
      negative: /[-−(]\s*[^\d\s]{0,3}\s*$/.test(before),
      raw: match[0],
      gap: clean.slice(previousEnd, match.index),
    });
    previousEnd = match.index + match[0].length;
  }
  return out;
}
