// Scores the receipt segmenter against hand-labelled blocks and each fixture's item truth. Pure, so
// it is unit-tested.
import { RECEIPT_BLOCKS, type ItemRow, type ReceiptBlock } from "@receipt-ocr/vision";

export type TruthItem = { name: string; totalPrice: number };

export type FixtureScore = {
  lines: number;
  linesRight: number;
  /** Line index, the labelled block and the segmenter's block, for each wrong line. */
  wrong: { index: number; want: ReceiptBlock; got: ReceiptBlock }[];
  /** Per block: lines right, lines labelled the block, lines put in the block. */
  blocks: Record<ReceiptBlock, { right: number; truth: number; predicted: number }>;
  itemsPredicted: number;
  itemsTruth: number;
  /** Items matched on the line total alone. */
  priceMatched: number;
  /** Items matched on the line total and a name similarity of at least 0.7. */
  nameMatched: number;
};

const squash = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");

/** One minus the edit distance over the longer length, on lowercased letters and digits. */
export function similarity(a: string, b: string): number {
  const [x, y] = [squash(a), squash(b)];
  if (!x.length && !y.length) return 1;
  let previous = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const current = [i];
    for (let j = 1; j <= y.length; j++) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return 1 - previous[y.length]! / Math.max(x.length, y.length);
}

/** Greedy one-to-one matches, in predicted order. */
function matches<P, T>(predicted: readonly P[], truth: readonly T[], ok: (p: P, t: T) => boolean) {
  const used = new Set<number>();
  let n = 0;
  for (const p of predicted) {
    const j = truth.findIndex((t, k) => !used.has(k) && ok(p, t));
    if (j >= 0) {
      used.add(j);
      n += 1;
    }
  }
  return n;
}

const cents = (amount: string | null) =>
  amount === null ? null : Math.round(Number(amount) * 100);

/**
 * `want` and `got` give each line's labelled and predicted block. An item with no printed price
 * matches a free item (a truth price of 0) on name and price, but never on price alone.
 */
export function scoreFixture(
  want: readonly ReceiptBlock[],
  got: readonly ReceiptBlock[],
  items: readonly ItemRow[],
  truth: readonly TruthItem[],
): FixtureScore {
  const blocks = Object.fromEntries(
    RECEIPT_BLOCKS.map((b) => [b, { right: 0, truth: 0, predicted: 0 }]),
  ) as FixtureScore["blocks"];
  const wrong: FixtureScore["wrong"] = [];
  want.forEach((w, index) => {
    const g = got[index]!;
    blocks[w].truth += 1;
    blocks[g].predicted += 1;
    if (g === w) blocks[w].right += 1;
    else wrong.push({ index, want: w, got: g });
  });
  const truthCents = truth.map((t) => ({ ...t, cents: Math.round(t.totalPrice * 100) }));
  return {
    lines: want.length,
    linesRight: want.length - wrong.length,
    wrong,
    blocks,
    itemsPredicted: items.length,
    itemsTruth: truth.length,
    priceMatched: matches(items, truthCents, (p, t) => cents(p.amount) === t.cents),
    nameMatched: matches(
      items,
      truthCents,
      (p, t) => (cents(p.amount) ?? 0) === t.cents && similarity(p.name, t.name) >= 0.7,
    ),
  };
}

export type Summary = {
  fixtures: number;
  allRight: number;
  atMostOneWrong: number;
  lines: number;
  linesRight: number;
  blocks: FixtureScore["blocks"];
  priceF1: number;
  nameF1: number;
  priceMatched: number;
  nameMatched: number;
  itemsPredicted: number;
  itemsTruth: number;
};

const f1 = (matched: number, predicted: number, truth: number) =>
  predicted + truth === 0 ? 1 : (2 * matched) / (predicted + truth);

export function summarise(scores: readonly FixtureScore[]): Summary {
  const sum = (pick: (s: FixtureScore) => number) => scores.reduce((t, s) => t + pick(s), 0);
  const blocks = Object.fromEntries(
    RECEIPT_BLOCKS.map((b) => [
      b,
      {
        right: sum((s) => s.blocks[b].right),
        truth: sum((s) => s.blocks[b].truth),
        predicted: sum((s) => s.blocks[b].predicted),
      },
    ]),
  ) as Summary["blocks"];
  const [predicted, truth] = [sum((s) => s.itemsPredicted), sum((s) => s.itemsTruth)];
  const [priceMatched, nameMatched] = [sum((s) => s.priceMatched), sum((s) => s.nameMatched)];
  return {
    fixtures: scores.length,
    allRight: scores.filter((s) => s.wrong.length === 0).length,
    atMostOneWrong: scores.filter((s) => s.wrong.length <= 1).length,
    lines: sum((s) => s.lines),
    linesRight: sum((s) => s.linesRight),
    blocks,
    priceF1: f1(priceMatched, predicted, truth),
    nameF1: f1(nameMatched, predicted, truth),
    priceMatched,
    nameMatched,
    itemsPredicted: predicted,
    itemsTruth: truth,
  };
}
