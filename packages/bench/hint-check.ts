// How well the on-device OCR reads each fixture's bill number, before spending calls on
// `bench:ocr --ocr-hint`: if it reads them worse than the vision model already does, the hint is
// more likely to mislead than to help. Free and offline.
//   bun hint-check.ts --fixtures dir[,dir] [--prep app,crop-hand+app] [--labels hand-labels.json] [--out report.md]
// --out writes per-fixture rows with what the OCR read; keep it in a private folder for real receipts.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { identifierAccuracy, localReader } from "./ocr-hint";
import { handLabels, parsePrep, prepare, prepLabel, type HandLabel } from "./prep";

const { values } = parseArgs({
  options: {
    fixtures: { type: "string", default: path.join(import.meta.dirname, "fixtures") },
    prep: { type: "string", default: "app" },
    out: { type: "string" },
    labels: { type: "string" },
  },
});

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

type Truth = { invoiceNumber?: string | null; _meta?: HandLabel };
const labelOf = handLabels(values.labels);
const fixtures = values.fixtures.split(",").flatMap((dir) =>
  readdirSync(dir)
    .filter((file) => MIME[path.extname(file).toLowerCase()])
    .map((file) => ({ dir, file, id: path.basename(file, path.extname(file)) }))
    .filter(({ dir, id }) => existsSync(path.join(dir, `${id}.json`))),
);
const read = await localReader();
const specs = values.prep.split(",").map(parsePrep);

const pct = (n: number) => `${(n * 100).toFixed(0)}%`;
const summary: string[] = [
  "| prep | bill numbers | exact | mean character accuracy | median | under 80% |",
  "|---|---|---|---|---|---|",
];
const rows: string[] = [
  "| fixture | prep | bill number | accuracy | best line |",
  "|---|---|---|---|---|",
];
for (const spec of specs) {
  const label = prepLabel(spec);
  const scores: number[] = [];
  for (const { dir, file, id } of fixtures.sort((a, b) => a.id.localeCompare(b.id))) {
    const truth = JSON.parse(readFileSync(path.join(dir, `${id}.json`), "utf8")) as Truth;
    if (!truth.invoiceNumber) continue;
    const bytes = new Uint8Array(readFileSync(path.join(dir, file)));
    const sent = await prepare(
      bytes,
      MIME[path.extname(file).toLowerCase()]!,
      spec,
      labelOf(id, truth._meta),
    );
    const lines = await read(sent.data);
    const { accuracy, line } = identifierAccuracy(truth.invoiceNumber, lines);
    scores.push(accuracy);
    rows.push(
      `| ${id} | ${label} | \`${truth.invoiceNumber}\` | ${pct(accuracy)} | \`${lines[line] ?? ""}\` |`,
    );
  }
  const sorted = [...scores].sort((a, b) => a - b);
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  summary.push(
    `| ${label} | ${scores.length} | ${pct(scores.filter((s) => s === 1).length / scores.length)} | ${pct(mean)} | ${pct(sorted[Math.floor(sorted.length / 2)]!)} | ${scores.filter((s) => s < 0.8).length} |`,
  );
}

console.log(summary.join("\n"));
if (values.out) {
  writeFileSync(values.out, `${summary.join("\n")}\n\n${rows.join("\n")}\n`);
  console.log(`wrote ${values.out}`);
}
