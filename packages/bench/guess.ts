// Scores the receipt-to-csv field guesses on recorded OCR lines (`ocr-lines/*.json`, made with
// `packages/ocr-local/bench/run.ts --out` on the on-device OCR branch) against each fixture's
// ground truth. No model runs here. Three sets: the fixtures the rules were built on, those same
// recordings with their coordinates rotated by a few degrees (not photos re-read by OCR), and
// hand-made regression cases from the reviews (`guess-cases.ts`). The rules were fixed against the
// regression cases, so none of the three is a holdout.
//   bun packages/bench/guess.ts [--verbose]
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { guessFields, type GuessLine, type Guesses } from "../../apps/web/lib/receipt-to-csv/guess";
import { ADVERSARIAL, layout, rotate, TILTS } from "./guess-cases";
import {
  GUESS_FIELDS,
  scoreOne,
  tally,
  type GuessField,
  type GuessTruth,
  type Verdict,
} from "./guess-score";

const here = import.meta.dirname;
/** Pinned, so a date near today scores the same on any day. */
const TODAY = new Date("2026-12-04T10:00:00Z");

const { values } = parseArgs({ options: { verbose: { type: "boolean" } } });

function truthOf(image: string, dirs: string[]): GuessTruth | null {
  for (const dir of dirs) {
    const file = path.join(here, dir, image.replace(/\.[a-z]+$/i, ".json"));
    if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as GuessTruth;
  }
  return null;
}

const recorded = (file: string, dirs: string[]) =>
  Object.entries(
    JSON.parse(readFileSync(path.join(here, "ocr-lines", file), "utf8")) as Record<
      string,
      GuessLine[]
    >,
  ).flatMap(([image, lines]) => {
    const truth = truthOf(image, dirs);
    return truth ? [{ name: image, lines, truth }] : [];
  });

const synthetic = recorded("synthetic.json", ["fixtures"]);
const SETS = [
  {
    title: "fixtures the rules were tuned on (14 synthetic, 9 real)",
    receipts: [
      ...synthetic,
      ...recorded("real.json", ["fixtures-real/commons", "fixtures-real/cord"]),
    ],
  },
  {
    title: `synthetic fixtures, coordinates rotated ${TILTS.map((d) => `${d > 0 ? "+" : ""}${d}`).join(", ")} degrees`,
    receipts: TILTS.flatMap((deg) =>
      synthetic.map((r) => ({ ...r, name: `${r.name} @${deg}`, lines: rotate(r.lines, deg) })),
    ),
  },
  {
    title: "hand-made regression cases from the reviews (the rules were fixed against these)",
    receipts: ADVERSARIAL.map((c) => ({ name: c.name, lines: layout(c.rows), truth: c.truth })),
  },
];

const shown = (field: GuessField, guesses: Guesses) => {
  const guess = guesses[field];
  return JSON.stringify((guess && "value" in guess ? guess.value : guess?.code) ?? null);
};

for (const set of SETS) {
  const rows = Object.fromEntries(GUESS_FIELDS.map((f) => [f, [] as Verdict[]]));
  const notes: string[] = [];
  for (const { name, lines, truth } of set.receipts) {
    const guesses = guessFields(lines, { today: TODAY });
    for (const field of GUESS_FIELDS) {
      const verdict = scoreOne(field, guesses, truth);
      rows[field]!.push(verdict);
      if (verdict === "wrong" || (values.verbose && verdict === "empty")) {
        notes.push(`${verdict.padEnd(6)} ${name} ${field}: ${shown(field, guesses)}`);
      }
    }
  }
  console.log(`\n${set.title}\nfield      value  abstained  wrong  missed  not scored`);
  for (const field of GUESS_FIELDS) {
    const t = tally(rows[field]!);
    const cells = [t.correct, t.abstained, t.wrong, t.empty, t.skipped].map((n) =>
      String(n).padStart(6),
    );
    console.log(`${field.padEnd(10)} ${cells.join("  ")}`);
  }
  if (notes.length) console.log(`\n${notes.join("\n")}`);
}
