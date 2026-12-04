// Scores the receipt-to-csv field guesses on recorded OCR lines (`ocr-lines/*.json`, made with
// `packages/ocr-local/bench/run.ts --out` on the on-device OCR branch) against each fixture's
// ground truth. No model runs here.
//   bun packages/bench/guess.ts [--verbose]
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { guessFields, type GuessLine } from "../../apps/web/lib/receipt-to-csv/guess";
import { GUESS_FIELDS, scoreOne, tally, type GuessTruth, type Verdict } from "./guess-score";

const here = import.meta.dirname;
const SETS = [
  { lines: "ocr-lines/synthetic.json", dirs: ["fixtures"] },
  { lines: "ocr-lines/real.json", dirs: ["fixtures-real/commons", "fixtures-real/cord"] },
];

const { values } = parseArgs({ options: { verbose: { type: "boolean" } } });

function truthOf(image: string, dirs: string[]): GuessTruth | null {
  for (const dir of dirs) {
    const file = path.join(here, dir, image.replace(/\.[a-z]+$/i, ".json"));
    if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as GuessTruth;
  }
  return null;
}

const rows = Object.fromEntries(GUESS_FIELDS.map((f) => [f, [] as Verdict[]]));
const notes: string[] = [];
for (const set of SETS) {
  const recorded = JSON.parse(readFileSync(path.join(here, set.lines), "utf8")) as Record<
    string,
    GuessLine[]
  >;
  for (const [image, lines] of Object.entries(recorded)) {
    const truth = truthOf(image, set.dirs);
    if (!truth) continue;
    const guesses = guessFields(lines);
    for (const field of GUESS_FIELDS) {
      const verdict = scoreOne(field, guesses, truth);
      rows[field]!.push(verdict);
      if (verdict === "wrong" || (values.verbose && verdict === "empty")) {
        const guess = guesses[field];
        const shown = guess && "value" in guess ? guess.value : guess?.code;
        notes.push(`${verdict.padEnd(6)} ${image} ${field}: ${JSON.stringify(shown ?? null)}`);
      }
    }
  }
}

console.log("field      correct  wrong  empty  not scored");
for (const field of GUESS_FIELDS) {
  const t = tally(rows[field]!);
  const cells = [t.correct, t.wrong, t.empty, t.skipped].map((n) => String(n).padStart(6));
  console.log(`${field.padEnd(10)} ${cells.join("  ")}`);
}
if (notes.length) console.log(`\n${notes.join("\n")}`);
