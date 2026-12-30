import { reviewReasons } from "@receipt-ocr/core/review-reasons";
import { formatMoney } from "@/lib/format";
import { checksFor, shortReason } from "@/lib/receipt-checks";

// Invented merchants only: the home page never names a real business.

type Line = { name: string; quantity: number; unitPrice: number };

const toCents = (value: number) => Math.round(value * 100);
const lineCents = (line: Line) => line.quantity * toCents(line.unitPrice);
const fixed = (cents: number) => (cents / 100).toFixed(2);

/**
 * The hero example: the same synthetic receipt as `SAMPLE` on /receipt-to-csv, so the photo and the
 * fields beside it agree. The total is worked out from the parts, in cents.
 */
const heroLines: Line[] = [
  { name: "Mushroom Risotto", quantity: 1, unitPrice: 22 },
  { name: "Grilled Salmon", quantity: 1, unitPrice: 29.5 },
  { name: "House Salad", quantity: 2, unitPrice: 9 },
  { name: "Sparkling Water", quantity: 2, unitPrice: 4.25 },
];
const heroTax = toCents(6.82);
const heroTip = toCents(15.6);
const heroTotal = heroLines.reduce((sum, line) => sum + lineCents(line), 0) + heroTax + heroTip;
const usd = (cents: number) => formatMoney(cents / 100, "USD")!;

export const heroReceipt = {
  // The receipt-to-CSV sample as lossless WebP, a third of the PNG's size.
  photo: { src: "/landing/hero-receipt.webp", width: 420, height: 345 },
  merchant: "Blue Door Bistro",
  date: "2026-10-21",
  currency: "USD",
  tax: usd(heroTax),
  tip: usd(heroTip),
  total: usd(heroTotal),
  lines: heroLines.map((line) => ({
    name: line.name,
    quantity: line.quantity,
    price: usd(lineCents(line)),
  })),
};

/** Columns of the Receipts CSV export (`lib/csv.ts`), a few of them, under their real names. */
export const heroCsvColumns = ["merchant", "receipt_date", "currency", "tax", "total"] as const;

/** Rows of the hero's CSV: the receipt above, then one in rupees so the currency column means something. */
export const heroCsvRows: string[][] = [
  [heroReceipt.merchant, heroReceipt.date, "USD", fixed(heroTax), fixed(heroTotal)],
  ["Juniper Tea House", "2026-10-19", "NPR", "52.00", "452.00"],
];

/**
 * The proof example: a receipt whose printed total disagrees with its lines. Its review reasons and
 * the note under it come from the app's own checks, so the copy matches what a user would see.
 */
const checkedLines: Line[] = [
  { name: "Flat white", quantity: 2, unitPrice: 4.5 },
  { name: "Croissant", quantity: 3, unitPrice: 3.2 },
  { name: "Orange juice", quantity: 1, unitPrice: 5 },
];
const checkedFields = {
  merchant: "Corner Cafe",
  receiptDate: "2026-10-24",
  currency: "USD",
  subtotal: null,
  tax: null,
  tip: null,
  discount: null,
  serviceCharge: null,
  total: "26.30",
  items: checkedLines.map((line) => ({ totalPrice: fixed(lineCents(line)) })),
};
const checkedReasons = reviewReasons(checkedFields);

export const checkedReceipt = {
  merchant: checkedFields.merchant,
  lines: checkedLines.map((line) => ({
    name: line.name,
    quantity: line.quantity,
    unitPrice: line.unitPrice.toFixed(2),
    price: fixed(lineCents(line)),
  })),
  total: checkedFields.total,
  reasons: checkedReasons,
  headline: shortReason(checkedReasons),
  checks: checksFor(
    {
      ...checkedFields,
      confidence: "0.97",
      imageObjectKey: "corner-cafe.jpg",
      reviewReasons: checkedReasons,
      // The checks read only each item's totalPrice, as content-example.tsx relies on too.
    } as Parameters<typeof checksFor>[0],
    (value) => formatMoney(value, checkedFields.currency),
  ),
};
