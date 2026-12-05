// Scores `segmentReceipt` (packages/vision) on the recorded OCR lines in `ocr-lines/` against the
// hand-labelled blocks in `segment-labels.ts` and each fixture's item list. Two sets: the 23 fixtures
// the segmenter was tuned on, and the synthetic ones with their coordinates rotated (the same OCR
// output with turned boxes, so it tests the geometry, not the OCR). Neither is a holdout.
//   bun packages/bench/segment.ts [--verbose]
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { isThreeDecimal, segmentReceipt, type ReceiptBlock } from "@receipt-ocr/vision";
import { guessCurrency, type GuessLine } from "../../apps/web/lib/receipt-to-csv/guess";
import { rotate, TILTS } from "./guess-cases";
import { blockAt, SEGMENT_LABELS } from "./segment-labels";
import { scoreFixture, summarise, type FixtureScore, type TruthItem } from "./segment-score";

const here = import.meta.dirname;
const { values } = parseArgs({ options: { verbose: { type: "boolean" } } });

function truthItems(image: string): TruthItem[] {
  for (const dir of ["fixtures", "fixtures-real/commons", "fixtures-real/cord"]) {
    const file = path.join(here, dir, image.replace(/\.[a-z]+$/i, ".json"));
    if (existsSync(file))
      return (JSON.parse(readFileSync(file, "utf8")).items ?? []) as TruthItem[];
  }
  throw new Error(`no truth file for ${image}`);
}

const recorded = (file: string) =>
  Object.entries(
    JSON.parse(readFileSync(path.join(here, "ocr-lines", file), "utf8")) as Record<
      string,
      GuessLine[]
    >,
  );

type Run = { name: string; lines: GuessLine[]; want: ReceiptBlock[]; truth: TruthItem[] };

function run(name: string, original: GuessLine[], lines: GuessLine[]): Run {
  const cuts = SEGMENT_LABELS[name];
  if (!cuts) throw new Error(`no segment label for ${name}`);
  // Labels are cuts on the recorded centre y, so a rotated copy is scored on its original lines.
  const want = original.map((l) =>
    blockAt(cuts, l.box.reduce((s, p) => s + p.y, 0) / l.box.length),
  );
  return { name, lines, want, truth: truthItems(name) };
}

const synthetic = recorded("synthetic.json");
const SETS = [
  {
    title: "fixtures the segmenter was tuned on (14 synthetic, 9 real)",
    runs: [...synthetic, ...recorded("real.json")].map(([name, lines]) => run(name, lines, lines)),
  },
  {
    title: `synthetic fixtures, coordinates rotated ${TILTS.map((d) => `${d > 0 ? "+" : ""}${d}`).join(", ")} degrees`,
    runs: TILTS.flatMap((deg) =>
      synthetic.map(([name, lines]) => ({
        ...run(name, lines, rotate(lines, deg)),
        name: `${name} @${deg}`,
      })),
    ),
  },
];

const pct = (n: number, d: number) => `${n} of ${d} (${((100 * n) / Math.max(1, d)).toFixed(1)}%)`;

for (const set of SETS) {
  const scores: FixtureScore[] = [];
  const out = [
    `\n${set.title}`,
    "fixture                          lines    items  truth  price  name+price",
  ];
  for (const { name, lines, want, truth } of set.runs) {
    const threeDecimal = isThreeDecimal(guessCurrency(lines)?.code);
    const segments = segmentReceipt(lines, { threeDecimal });
    const score = scoreFixture(want, segments.blockOf, segments.itemRows, truth);
    scores.push(score);
    out.push(
      `${name.padEnd(32)} ${`${score.linesRight}/${score.lines}`.padStart(6)} ${String(score.itemsPredicted).padStart(8)} ${String(score.itemsTruth).padStart(6)} ${String(score.priceMatched).padStart(6)} ${String(score.nameMatched).padStart(11)}`,
    );
    if (values.verbose) {
      for (const w of score.wrong)
        out.push(
          `    line ${w.index} ${w.want} -> ${w.got}: ${JSON.stringify(lines[w.index]!.text)}`,
        );
      out.push(
        `    items: ${segments.itemRows.map((i) => `${i.name || "(no name)"} = ${i.amount}`).join("; ")}`,
      );
    }
  }
  const s = summarise(scores);
  out.push(
    "",
    `fixtures with every line right: ${s.allRight} of ${s.fixtures}; at most one line wrong: ${s.atMostOneWrong}`,
    `lines right: ${pct(s.linesRight, s.lines)}`,
  );
  for (const [block, b] of Object.entries(s.blocks)) {
    out.push(
      `  ${block.padEnd(7)} precision ${(b.right / Math.max(1, b.predicted)).toFixed(3)}  recall ${(b.right / Math.max(1, b.truth)).toFixed(3)}  (${b.truth} lines)`,
    );
  }
  out.push(
    `items: ${s.itemsPredicted} found, ${s.itemsTruth} true; price F1 ${s.priceF1.toFixed(3)} (${s.priceMatched} matched); name + price F1 ${s.nameF1.toFixed(3)} (${s.nameMatched} matched)`,
  );
  console.log(out.join("\n"));
}
