import { CURRENCY_CODES, fromMilli } from "./amount";
import {
  groupRows,
  lineAmount,
  levelledRects,
  lineHeightOf,
  pageAngle,
  priceColumn,
  type LayoutLine,
  type Row,
} from "./rows";

export const RECEIPT_BLOCKS = ["header", "items", "totals", "footer"] as const;
export type ReceiptBlock = (typeof RECEIPT_BLOCKS)[number];

export type ItemRow = {
  /** The item's name without its quantity or price. Empty when the row prints only a price. */
  name: string;
  /** Lines holding the name, top to bottom. */
  nameLines: number[];
  /** The line printing the item's amount, or null for an item with no printed price. */
  priceLine: number | null;
  /** Line total after any line discount, as a plain decimal string (`12.50`), or null. */
  amount: string | null;
  /** Quantity, line-discount and restated-price lines that belong to the item. */
  detailLines: number[];
  /** The name or the amount was joined from another row (a wrapped name or product). */
  wrapped: boolean;
};

export type ReceiptSegments = Record<ReceiptBlock, number[]> & {
  /** Each input line's block, by line index. */
  blockOf: ReceiptBlock[];
  /** The items block read as item rows, top to bottom. */
  itemRows: ItemRow[];
};

export type SegmentOptions = {
  /** The receipt's currency is written with three decimals (KWD), so `6.450` is six and a half. */
  threeDecimal?: boolean;
};

// Discount words don't open the totals: a line discount sits among the items, and a bill discount
// comes after a subtotal that has already opened the block.
const TOTALS_WORD =
  /\b(?:sub\s*total|total|summe|suma|ukupno|jumlah|tax|vat|ptu|pdv|gst|ppn|service|tip|gratuity|round(?:ing)?|grand|amount\s*due|balance|taxable|change|cash)\b/i;
/** Every word a totals label may hold; any other word makes the row an item. */
const LABEL_WORDS = new Set(
  `sub subtotal total totals summe suma ukupno jumlah tax taxes vat ptu pdv gst ppn service charge
  charges tip tips gratuity round rounding off grand amount due balance taxable change cash net payable
  pay to incl excl inc included sales discount tendered paid card items item qty amt rs nrs rp kd rm tk zł
  ${CURRENCY_CODES.replaceAll("|", " ")}`
    .toLowerCase()
    .split(/\s+/),
);
const ITEM_COUNT = /\d\s*x?\s*items?\b/i;
const FINAL = /\b(?:grand(?:\s*total)?|total|suma\s+\w{3}|ukupno|amount\s*due|to\s*pay|balance)\b/i;
const NOT_FINAL = /\bsub[\s-]*total|total\s*qty|items?\b|\bsuma\s*ptu\b/i;
const HEADER =
  /\b(?:no\.?|nr|date|miti|pan|vat\s*no|invoice|bill|table|kot|phone|tel|time|cashier|kasjer|nip|receipt)\b|:/i;
const PAYMENT =
  /\b(?:cash|change|card|visa|master|debit|credit|tunai|kembali|tendered|paid|bca)\b/i;
/** `1X`, `@8000`: a quantity or unit-price row that belongs to the item next to it. */
const QUANTITY_ROW = /^\s*\d+\s*[xX]\b|@\s*\d/;
/** `2 x Rs 8,750.00 = Rs` with the line total wrapped onto the next row. */
const OPEN_PRODUCT = (text: string) => {
  const equals = text.search(/=[^\d=]*$/);
  return equals > 0 && /\d\s*[xX]/.test(text.slice(0, equals));
};
const WORD = /\p{L}{2,}/u;
const BARE_COUNT = /^\s*\d{1,3}\s*$/;

const PRODUCT = /(?:^|\s)\d+\s*[xX×](?=\s|[\d.,]+$)/;
/** A trailing number, or a price with a tax-class letter (`1,99C`); `2L` is part of the name. */
const NUMBER_WORD = /^-?[\d.,]*\d$|^-?\d+[.,]\d{2}[A-Z]$/;

/** A line's text without a `2 x 4.50` product, trailing numbers or a tax-class letter. */
function nameText(text: string): string {
  const product = PRODUCT.exec(text);
  const words = (product ? text.slice(0, product.index) : text).trim().split(/\s+/);
  while (words.length > 0 && NUMBER_WORD.test(words.at(-1)!)) words.pop();
  return words.join(" ");
}

/**
 * A totals label holds a totals word and nothing but label words (`Service Charge 10%`, `TOTAL Rs`,
 * `ITEMS TOTAL`), or counts items (`3.00xITEMs`). `Tip Top Bread` and `Cash Bag` are items.
 */
function isTotalsLabel(text: string): boolean {
  if (ITEM_COUNT.test(text)) return true;
  const words = text.split(/[^\p{L}]+/u).filter((w) => w.length >= 2);
  return (
    words.length > 0 &&
    TOTALS_WORD.test(words.join(" ")) &&
    words.every((w) => LABEL_WORDS.has(w.toLowerCase()))
  );
}

/**
 * Splits a receipt's OCR lines into header, items, totals and footer, and reads the items block as
 * item rows. Pure geometry and wording over the line boxes: it levels the page, finds the
 * right-aligned price column, groups lines into rows and cuts the rows at four anchors (the first
 * item price, the first totals label or running-sum match, the final total, and the first row after
 * it with no amount). Every line lands in exactly one block.
 */
export function segmentReceipt(
  lines: readonly LayoutLine[],
  options: SegmentOptions = {},
): ReceiptSegments {
  const threeDecimal = options.threeDecimal ?? false;
  const rects = levelledRects(lines, pageAngle(lines));
  const lineHeight = lineHeightOf(rects);
  const prices = priceColumn(lines, rects, lineHeight, threeDecimal);
  const rows = groupRows(lines, rects, prices, lineHeight);

  const itemsStart = findItemsStart(rows);
  const totalsStart = findTotalsStart(rows, itemsStart);
  const footerStart = findFooterStart(rows, totalsStart);

  const blockOf: ReceiptBlock[] = new Array(lines.length);
  const segments: ReceiptSegments = {
    header: [],
    items: [],
    totals: [],
    footer: [],
    blockOf,
    itemRows: [],
  };
  rows.forEach((row, k) => {
    const block: ReceiptBlock =
      k < itemsStart ? "header" : k < totalsStart ? "items" : k < footerStart ? "totals" : "footer";
    for (const i of row.lines) blockOf[i] = block;
  });
  blockOf.forEach((block, i) => segments[block].push(i));
  segments.itemRows = readItems(
    lines,
    rows.slice(itemsStart, totalsStart),
    rects.map((r) => r.left),
    lineHeight,
    threeDecimal,
  );
  return segments;
}

/** A row that prints only an amount, no words. */
const isBare = (row: Row | undefined) => !!row && row.price !== null && !WORD.test(row.text);

/**
 * The first row with a price that is not a header field (a colon, No., Date) or a totals label,
 * moved up over quantity rows and a product whose total wrapped to the next row.
 */
function findItemsStart(rows: readonly Row[]): number {
  let start = rows.findIndex(
    (r) => r.price !== null && !HEADER.test(r.text) && !isTotalsLabel(r.text),
  );
  if (start < 0) return rows.length;
  for (;;) {
    const above = rows[start - 1];
    const twoUp = rows[start - 2];
    if (
      above &&
      !HEADER.test(above.text) &&
      (QUANTITY_ROW.test(above.text) || OPEN_PRODUCT(above.text))
    )
      start -= 1;
    else if (twoUp && above && !HEADER.test(twoUp.text) && OPEN_PRODUCT(twoUp.text)) start -= 2;
    else return start;
  }
}

/**
 * The first row after the items start with a totals label, or whose amount equals the running sum
 * of the item prices above it: a subtotal whose label the OCR can't read. A row with a name must
 * also have a totals label below it, so an item that happens to equal the sum stays an item.
 */
function findTotalsStart(rows: readonly Row[], start: number): number {
  let sum = 0;
  let lastNet: number | null = null;
  let afterDiscount = false;
  for (let k = start; k < rows.length; k++) {
    const row = rows[k]!;
    if (k > start && isTotalsLabel(row.text)) return k;
    const price = row.price?.milli ?? null;
    const labelBelow = !!rows[k + 1] && isTotalsLabel(rows[k + 1]!.text);
    const unnamed = !WORD.test(row.text);
    if (k > start + 1 && price === sum && sum > 0 && (unnamed || labelBelow)) return k;
    if (price === null) continue;
    // A bare amount right after a line discount restates the item's net price.
    if (afterDiscount && lastNet !== null && !WORD.test(row.text) && price === lastNet) {
      afterDiscount = false;
      continue;
    }
    afterDiscount = price < 0;
    lastNet = price < 0 && lastNet !== null ? lastNet + price : price;
    sum += price;
  }
  return rows.length;
}

/**
 * The final total is the last totals row with a final-total label and an amount on it or on a bare
 * amount row next to it, else the largest amount. The footer starts at the first row after it with
 * no amount, no payment word and no totals label.
 */
function findFooterStart(rows: readonly Row[], start: number): number {
  let final = -1;
  for (let k = start; k < rows.length; k++) {
    const row = rows[k]!;
    if (
      FINAL.test(row.text) &&
      !NOT_FINAL.test(row.text) &&
      (row.price !== null || isBare(rows[k - 1]) || isBare(rows[k + 1]))
    )
      final = k;
  }
  if (final < 0) {
    let largest = -Infinity;
    for (let k = start; k < rows.length; k++) {
      const price = rows[k]!.price?.milli;
      if (price !== undefined && price >= largest) [largest, final] = [price, k];
    }
  }
  if (final < 0) return rows.length;
  for (let k = final + 1; k < rows.length; k++) {
    const row = rows[k]!;
    // A label whose amount wrapped onto the next row.
    if (k === final + 1 && rows[final]!.price === null && isBare(row)) continue;
    if (row.price === null && !PAYMENT.test(row.text) && !isTotalsLabel(row.text)) return k;
  }
  return rows.length;
}

type Draft = {
  names: string[];
  nameLines: number[];
  priceLine: number | null;
  milli: number | null;
  detailLines: number[];
  wrapped: boolean;
};

/** An all-caps line with no digits under a mixed-case name: likely a section heading (`DRINKS`). */
const isHeading = (text: string, above: string) =>
  /^[^\p{Ll}\d]+$/u.test(text) && /\p{Ll}/u.test(above) && text.length <= 24;

/**
 * One item per price row. A negative amount (a line discount) folds into the item above, and a bare
 * amount equal to that net price restates it. A product whose total wrapped takes the next row's
 * amount. On a receipt with a quantity column, a row with no price and no quantity continues the
 * name above (a wrapped name), unless it looks like its own item: an amount on the row or a bare one
 * below it, a section heading, or a `Free ...` item. Otherwise a row with no price is an item with
 * no printed price.
 */
function readItems(
  lines: readonly LayoutLine[],
  rows: readonly Row[],
  lefts: readonly number[],
  lineHeight: number,
  threeDecimal: boolean,
): ItemRow[] {
  const items: Draft[] = [];
  const hasCount = (row: Row) =>
    row.lines.some((i) => i !== row.priceLine && BARE_COUNT.test(lines[i]!.text));
  const priced = rows.filter((r) => r.price !== null);
  const countColumn = priced.filter(hasCount).length >= Math.max(2, priced.length / 2);

  const nameParts = (row: Row) => {
    const names: string[] = [];
    const nameLines: number[] = [];
    const detailLines: number[] = [];
    for (const i of row.lines) {
      const name = nameText(lines[i]!.text);
      const isName = i === row.priceLine ? WORD.test(name) : /\p{L}/u.test(name);
      if (isName) {
        names.push(name);
        nameLines.push(i);
      } else if (i !== row.priceLine) detailLines.push(i);
    }
    return { names, nameLines, detailLines };
  };

  let discounted = false;
  for (let k = 0; k < rows.length; k++) {
    const row = rows[k]!;
    const prev = items.at(-1);
    const price = row.price?.milli ?? null;
    if (QUANTITY_ROW.test(row.text) && !WORD.test(row.text.replace(/\b\d*[xX]\b/g, ""))) continue;
    if (price !== null && price < 0 && prev) {
      if (prev.milli !== null) prev.milli += price;
      prev.detailLines.push(...row.lines);
      discounted = true;
      continue;
    }
    if (discounted && prev && isBare(row) && price === prev.milli) {
      prev.detailLines.push(...row.lines);
      discounted = false;
      continue;
    }
    discounted = false;
    if (price === null && OPEN_PRODUCT(row.text) && k + 1 < rows.length) {
      const next = rows[k + 1]!;
      const [first, second] = [nameParts(row), nameParts(next)];
      const amountLine =
        next.priceLine ??
        [...next.lines].reverse().find((i) => lineAmount(lines[i]!.text, threeDecimal)) ??
        null;
      items.push({
        names: [...first.names, ...second.names],
        nameLines: [...first.nameLines, ...second.nameLines],
        priceLine: amountLine,
        milli:
          amountLine === null ? null : lineAmount(lines[amountLine]!.text, threeDecimal)!.milli,
        detailLines: [...first.detailLines, ...second.detailLines],
        wrapped: true,
      });
      k += 1;
      continue;
    }
    if (price === null && /%\s*$|^\s*disc/i.test(row.text)) continue;
    const parts = nameParts(row);
    const prevLeft = prev?.nameLines[0] === undefined ? null : lefts[prev.nameLines[0]]!;
    if (
      price === null &&
      countColumn &&
      prevLeft !== null &&
      !hasCount(row) &&
      parts.detailLines.length === 0 &&
      Math.abs(row.left - prevLeft) <= lineHeight &&
      !row.lines.some((i) => lineAmount(lines[i]!.text, threeDecimal)) &&
      !isBare(rows[k + 1]) &&
      !isHeading(parts.names.join(" "), prev!.names.join(" ")) &&
      !/^free\b/i.test(parts.names.join(" "))
    ) {
      prev!.names.push(...parts.names);
      prev!.nameLines.push(...parts.nameLines);
      prev!.wrapped = true;
      continue;
    }
    items.push({ ...parts, priceLine: row.priceLine, milli: price, wrapped: false });
  }
  return items.map((d) => ({
    name: d.names.filter(Boolean).join(" "),
    nameLines: d.nameLines,
    priceLine: d.priceLine,
    amount: d.milli === null ? null : fromMilli(d.milli),
    detailLines: d.detailLines,
    wrapped: d.wrapped,
  }));
}
