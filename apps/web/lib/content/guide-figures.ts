/**
 * The numbers and labels the receipt OCR guide's figures draw. Each one is copied from the
 * guide's own text, code or tables, and `tests/lib/content/guide-figures.test.ts` holds them to it.
 */

/** The `eur-comma` receipt at each stage, from the worked example. */
export const receiptToRow = {
  photo: { src: "/guides/receipt-ocr/eur-comma.png", width: 420, height: 326 },
  /** OCR lines as `[start of line, end of line]`; the middle (quantity and unit price) is cut. */
  lines: [
    ["Bäckerei Sonnenschein", ""],
    ["04.11.2026", ""],
    ["Roggenbrot", "4,50 €"],
    ["Butterbrezel", "4,80 €"],
    ["Käsekuchen Stück", "7,80 €"],
    ["Kaffee groß", "6,40 €"],
    ["Subtotal", "23,50 €"],
    ["Tax", "1,65 €"],
    ["TOTAL", "25,15 €"],
  ],
  /** `interpreted`: the paper leaves it open and the tool settled it (date order, currency, decimal mark). */
  fields: [
    { key: "merchant", value: "Bäckerei Sonnenschein", interpreted: false },
    { key: "receiptDate", value: "2026-11-04", interpreted: true },
    { key: "currency", value: "EUR", interpreted: true },
    { key: "total", value: "25.15", interpreted: true },
  ],
  /** The four checks of step 5, short: each line, the lines' sum, plus tax, the date. */
  checks: ["4 x 1.20 = 4.80", "lines = 23.50", "+ 1.65 = 25.15", "date is real"],
  /** Two of the CSV row's columns. */
  row: { columns: ["receipt_date", "total"], values: ["2026-11-04", "25.15"] },
} as const;

/** The six steps; names match the guide's step list. */
export const pipelineStrip = {
  steps: ["Photo", "Prep", "Read", "Structure", "Check", "Export"],
  /** 1-based: the step that is OCR proper. */
  ocrStep: 3,
  /** 1-based: the first step after the text is read. */
  hardFrom: 4,
} as const;

/** Field accuracy compounding over a receipt: `perField ^ fields`, as the guide's table says. */
export const fieldVsReceipt = {
  perField: [0.99, 0.98, 0.95],
  highlight: 0.98,
  maxFields: 20,
  /** The field counts the guide's table lists. */
  marks: [5, 10, 20],
} as const;

/** Share of receipts with every field right, rounded as the guide's table rounds it. */
export const receiptAccuracy = (perField: number, fields: number) => perField ** fields * 100;
export const percent = (value: number, digits = 1) => `${value.toFixed(digits)}%`;

type BenchRow = {
  label: string;
  /** Percent of the 148 receipts fully correct: one value, or the range over eight models. */
  correct: readonly [number] | readonly [number, number];
  /** Receipts that were wrong and still passed the totals check. */
  passedWrong: readonly [number] | readonly [number, number];
};

/** receipt-bench, November 2026, in the guide table's row order. */
export const benchResults: readonly BenchRow[] = [
  { label: "Eight vision models", correct: [89.9, 96.6], passedWrong: [4, 13] },
  { label: "Textract, then a vision model fixes failures", correct: [81.1], passedWrong: [25] },
  { label: "AWS Textract only", correct: [66.9], passedWrong: [21] },
];

/** Mindee's example: the same measured score, on two sample sizes. */
export const sampleSize = {
  measured: 64,
  small: { receipts: 11, low: 33.9, high: 94.1 },
  large: { receipts: 1000, within: 3 },
} as const;

/** No arithmetic check can fail on these. */
export const NOT_ARITHMETIC = "Arithmetic cannot catch it";

/** What makes a receipt hard to read, top to bottom on the drawn receipt and in the order the guide's section gives them. */
export const failureMap = [
  {
    title: "Faded thermal paper",
    note: "If you cannot read the total, a tool that returns one has guessed.",
    check: null,
  },
  {
    title: "Day and month order",
    note: "03/08/2026 is March 8 or August 3. Both are real dates.",
    check: NOT_ARITHMETIC,
  },
  {
    title: "Folds and long receipts",
    note: "A crease can make a 3 pass for an 8. Two overlapping photos can count a line twice.",
    check: "Caught if the subtotal is in the photo",
  },
  {
    title: "Several totals",
    note: "Subtotal, total, cash, change and tip all look like the total.",
    check: "Caught if a subtotal is printed",
  },
  {
    title: "Decimal and grouping marks",
    note: "Rp 155.100 read as 155.1 is 1,000 times too small, and still adds up.",
    check: NOT_ARITHMETIC,
  },
] as const;

type CostRow = {
  label: string;
  /** Start of the matching row in the guide's cost table. */
  row: string;
  /** US dollars for 1,000 receipts: one list price, or a range. */
  price: readonly [number] | readonly [number, number];
};

/** List prices for 1,000 receipts, in the guide table's row order. */
export const costBars: readonly CostRow[] = [
  { label: "AWS Textract", row: "[AWS Textract]", price: [10] },
  { label: "Google Document AI", row: "[Google Document AI]", price: [100] },
  { label: "Veryfi Starter ($500 a month plan)", row: "[Veryfi]", price: [80] },
  { label: "Vision model, tokens only", row: "Vision model", price: [0.7, 30.6] },
  { label: "Open-source engine", row: "Open-source OCR engine", price: [0] },
];

/** "$10", "$0.70": cents only when the price has them, as the guide writes prices. */
export const dollars = (value: number) =>
  Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;

export const span = (values: readonly number[], format: (value: number) => string) =>
  values.map(format).join(" to ");
