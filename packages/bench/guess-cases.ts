// Receipts written after the reviews of the field guess: the synthetic fixtures' recorded lines with
// their coordinates rotated (not tilted photos re-read by OCR) and hand-made traps. The traps are
// regression cases: each failure a review found was fixed and kept here, so they are not a holdout.
import type { GuessLine } from "../../apps/web/lib/receipt-to-csv/guess";
import type { GuessTruth } from "./guess-score";

type Cell = string | [string, string];

/** A page of one or two boxes per row (label left, amount 400 px right), tilted by `deg` degrees. */
export function layout(rows: Cell[], deg = 0): GuessLine[] {
  const tan = Math.tan((deg * Math.PI) / 180);
  let y = 0;
  return rows.flatMap((row) => {
    y += 30;
    const box = (text: string, x: number): GuessLine => {
      const w = text.length * 10;
      const [y0, y1] = [y + x * tan, y + (x + w) * tan];
      return {
        text,
        conf: 0.95,
        box: [
          { x, y: y0 },
          { x: x + w, y: y1 },
          { x: x + w, y: y1 + 20 },
          { x, y: y0 + 20 },
        ],
      };
    };
    return typeof row === "string" ? [box(row, 10)] : [box(row[0], 10), box(row[1], 400)];
  });
}

/** The same lines turned by `deg` degrees about the page origin, as a tilted photo would record them. */
export function rotate(lines: readonly GuessLine[], deg: number): GuessLine[] {
  const [cos, sin] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return lines.map((l) => ({
    ...l,
    box: l.box.map((p) => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos })),
  }));
}

export const TILTS = [-5, -3, 3, 5];

export type Case = { name: string; rows: Cell[]; truth: GuessTruth };

const shop = "ACME STORE";
const items: Cell[] = [1, 2, 3, 4, 5, 6].map((i): Cell => [`Item ${i}`, "1.00"]);

export const ADVERSARIAL: Case[] = [
  { name: "total, fragment 12. 50", rows: [shop, "TOTAL 12. 50"], truth: { total: null } },
  { name: "total, spaced 1 234,56", rows: [shop, "TOTAL 1 234,56"], truth: { total: null } },
  { name: "total, time on the row", rows: [shop, "TOTAL 45.00 14:22"], truth: { total: 45 } },
  {
    name: "total, date box to the right",
    rows: [shop, ["TOTAL 45.00", "04/12/2026"]],
    truth: { total: 45 },
  },
  { name: "total, trailing x 2", rows: [shop, "TOTAL 45.00 x 2"], truth: { total: null } },
  {
    name: "gross amount only",
    rows: [shop, ["Net Amount", "100.00"], ["VAT", "20.00"], ["Gross Amount", "120.00"]],
    truth: { total: 120, tax: 20 },
  },
  {
    name: "total below amount payable",
    rows: [shop, ["Total", "100.00"], ["Service Charge", "10.00"], ["Amount Payable", "110.00"]],
    truth: { total: 110 },
  },
  {
    name: "total below amount due with tip",
    rows: [shop, ["Total", "100.00"], ["Tip", "15.00"], ["Amount Due", "115.00"]],
    truth: { total: 115 },
  },
  {
    name: "total pieces",
    rows: [shop, ["Total Pcs", "5"], ["Amount", "45.00"]],
    truth: { total: 45 },
  },
  {
    name: "total weight",
    rows: [shop, ["Total Weight", "1.25"], ["To Pay", "45.00"]],
    truth: { total: 45 },
  },
  {
    name: "amount before tax",
    rows: [shop, ["Amount before tax", "100.00"], ["TOTAL", "113.00"]],
    truth: { total: 113, tax: null },
  },
  {
    name: "non-taxable line",
    rows: [shop, ["Non Tax", "20.00"], ["TOTAL", "113.00"]],
    truth: { total: 113, tax: null },
  },
  {
    name: "VATable sales and VAT amount",
    rows: [shop, ["VATable Sales", "100.00"], ["VAT Amount", "12.00"], ["TOTAL", "112.00"]],
    truth: { total: 112, tax: 12 },
  },
  {
    name: "VAT exempt sales",
    rows: [shop, ["VAT Exempt Sales", "0.00"], ["VAT 12%", "12.00"], ["TOTAL", "112.00"]],
    truth: { total: 112, tax: 12 },
  },
  {
    name: "date and Miti on one row",
    rows: [shop, ["Date: 04/12/2026", "Miti: 2083/08/18"], ["TOTAL", "5.00"]],
    truth: { receiptDate: "2026-12-04", total: 5 },
  },
  { name: "yy/mm/dd date", rows: [shop, "Date: 26/05/06"], truth: { noDate: true } },
  { name: "month word inside a word", rows: [shop, "Decaf 12 2024"], truth: { noDate: true } },
  { name: "date later this year", rows: [shop, "Date: 2026-12-20"], truth: { noDate: true } },
  {
    name: "merchant after cash sale",
    rows: ["CASH SALE", "BIG CAFE", ...items, ["TOTAL", "5.00"]],
    truth: { merchant: "BIG CAFE", total: 5 },
  },
  {
    name: "total with tip printed larger",
    rows: [shop, ["Subtotal", "95.00"], ["TOTAL", "100.00"], ["Total with Tip", "115.00"]],
    truth: { total: null },
  },
  {
    name: "balance due after a deposit",
    rows: [shop, ["Subtotal", "95.00"], ["TOTAL", "100.00"], ["Balance Due", "40.00"]],
    truth: { total: 100 },
  },
  {
    name: "currency prefix glued to the total",
    rows: [shop, ["TOTAL", "Rs.1,500.00"]],
    truth: { total: 1500 },
  },
  {
    name: "weight line beside a thousands total",
    rows: [shop, ["Rice 0.500 kg", "250"], ["TOTAL", "Rs 1,250"]],
    truth: { total: 1250 },
  },
  {
    name: "three-decimal total, no currency code",
    rows: [shop, ["Tea", "0.750"], ["Cake", "2.500"], ["Rice", "3.200"], ["TOTAL", "6.450"]],
    truth: { total: 6.45 },
  },
];
