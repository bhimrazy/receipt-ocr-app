// Hand labels for the receipt segmenter: three cuts per fixture on a line's centre y, in the recorded
// coordinates of `ocr-lines/*.json`. A line above `items` is header, then items up to `totals`, totals
// up to `footer`, and footer below. Made by reading each fixture image beside its recorded lines.
// Conventions: column headings and bill fields are header; quantity, unit-price and line-discount
// rows are items; item counts (`3.00xITEMs`, `TOTAL ITEMS`) are totals; payment and change rows
// directly under the total are totals; register ids, card-slip text and thanks are footer.
// The segmenter was tuned on these same fixtures, so they are not a holdout.
import type { ReceiptBlock } from "@receipt-ocr/vision";

export type Cuts = { items: number; totals: number; footer: number };

export const SEGMENT_LABELS: Record<string, Cuts> = {
  "eur-comma.png": { items: 100, totals: 200, footer: 280 },
  "idr-dot.png": { items: 100, totals: 200, footer: 280 },
  "kwd-three-decimals.png": { items: 100, totals: 200, footer: 280 },
  "long-groceries.png": { items: 100, totals: 765, footer: 845 },
  "npr-ad-miti-agree.png": { items: 160, totals: 220, footer: 300 },
  "npr-ad-miti-conflict.png": { items: 160, totals: 220, footer: 300 },
  "npr-ad-only.png": { items: 160, totals: 220, footer: 300 },
  "npr-ambiguous-date.png": { items: 125, totals: 183, footer: 265 },
  "npr-bs-only.png": { items: 160, totals: 220, footer: 300 },
  "npr-lakh.png": { items: 100, totals: 220, footer: 300 },
  "npr-pan-bill.png": { items: 215, totals: 295, footer: 375 },
  "npr-rounded-total.png": { items: 160, totals: 220, footer: 340 },
  "npr-service-charge.png": { items: 160, totals: 220, footer: 320 },
  "usd-tip.png": { items: 100, totals: 200, footer: 300 },
  // Polish fiscal receipt: the Rabat row and the price after it are items; the VAT summary and
  // SUMA PLN are totals; the register line, hash, card slip and thanks are footer.
  "biedronka-wroclaw-2020.jpg": { items: 930, totals: 1330, footer: 1700 },
  // The Latin OCR reads none of the Chinese item names, only the price column.
  "hk-seafood-bill-2026.jpg": { items: 650, totals: 965, footer: 1700 },
  // Column headings (Naziv, Cijena, Kol., Iznos) are header; GOTOVINSKO (cash) is totals.
  "maslina-split-2011.jpg": { items: 250, totals: 420, footer: 525 },
  "yinyang-kathmandu-2015.jpg": { items: 820, totals: 880, footer: 1400 },
  // CORD crops start at the first item: the dataset removed the store details.
  "cord-000000.webp": { items: 0, totals: 960, footer: Infinity },
  "cord-000003.webp": { items: 0, totals: 915, footer: Infinity },
  "cord-000033.webp": { items: 0, totals: 570, footer: Infinity },
  "cord-000036.webp": { items: 0, totals: 790, footer: Infinity },
  "cord-000750.webp": { items: 0, totals: 905, footer: Infinity },
};

export const blockAt = (cuts: Cuts, y: number): ReceiptBlock =>
  y < cuts.items ? "header" : y < cuts.totals ? "items" : y < cuts.footer ? "totals" : "footer";
