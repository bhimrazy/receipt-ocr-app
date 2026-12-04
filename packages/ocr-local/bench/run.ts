// Runs the on-device OCR pipeline over bench fixtures in Bun, with ONNX Runtime Web's own WASM build
// (one thread), and scores it against the fixtures' ground truth and, optionally, reference output
// from the Python SumoOCR package.
//   bun packages/ocr-local/bench/run.ts [--ref ref.json] [--out lines.json] <image>...
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import * as ort from "onnxruntime-web";
import sharp from "sharp";
import { SUMOOCR_TINY } from "../src/models";
import { readPage, type Engine, type OcrLine } from "../src/pipeline";
import { CtcDecoder } from "../src/post/ctc";
import { keyTokenRecall, matchLines, nameWordRecall, type RefLine } from "./score";

const { values, positionals } = parseArgs({
  options: { ref: { type: "string" }, out: { type: "string" } },
  allowPositionals: true,
});

const modelDir = path.join(import.meta.dirname, "../../../apps/web/public", SUMOOCR_TINY.baseUrl);
const file = (name: string) => readFileSync(path.join(modelDir, name));

ort.env.wasm.numThreads = 1;
const options = { executionProviders: ["wasm"], graphOptimizationLevel: "all" } as const;
const det = await ort.InferenceSession.create(file(SUMOOCR_TINY.files.det.name), options);
const rec = await ort.InferenceSession.create(file(SUMOOCR_TINY.files.rec.name), options);
const classes = JSON.parse(file(SUMOOCR_TINY.files.classes.name).toString()) as string[];
const decoder = new CtcDecoder(classes, SUMOOCR_TINY.rec);

async function run(session: ort.InferenceSession, input: Float32Array, w: number, h: number) {
  const out = await session.run({
    [session.inputNames[0]!]: new ort.Tensor("float32", input, [1, 3, h, w]),
  });
  return out[session.outputNames[0]!]!;
}

const engine: Engine = {
  async detect(input, w, h) {
    return (await run(det, input, w, h)).data as Float32Array;
  },
  async recognise(input, w, h) {
    const y = await run(rec, input, w, h);
    return { probs: y.data as Float32Array, steps: y.dims[1]! };
  },
};

const ref = values.ref
  ? (JSON.parse(readFileSync(values.ref, "utf8")) as Record<string, { lines: RefLine[] }>)
  : null;

type Row = {
  image: string;
  ms: number;
  lines: number;
  recall?: ReturnType<typeof keyTokenRecall>;
  /** The same score for the Python reference's text, to tell port misses from model misses. */
  refRecall?: ReturnType<typeof keyTokenRecall>;
  names?: ReturnType<typeof nameWordRecall>;
  parity?: ReturnType<typeof matchLines>;
};
const rows: Row[] = [];
const dump: Record<string, OcrLine[]> = {};

for (const image of positionals) {
  const { data, info } = await sharp(image)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const page = {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length),
    width: info.width,
    height: info.height,
  };
  await readPage(page, SUMOOCR_TINY, decoder, engine); // warm-up, so `ms` is a warm read
  const result = await readPage(page, SUMOOCR_TINY, decoder, engine);
  const name = path.basename(image);
  dump[name] = result.lines;
  const row: Row = { image: name, ms: result.timings.totalMs, lines: result.lines.length };
  const truthPath = image.replace(/\.[a-z]+$/, ".json");
  if (existsSync(truthPath)) {
    const truth = JSON.parse(readFileSync(truthPath, "utf8"));
    const text = result.lines.map((l) => l.text);
    row.recall = keyTokenRecall(truth, text);
    row.names = nameWordRecall(truth, text);
    const refText = ref?.[name]?.lines.map((l) => l.text);
    if (refText) row.refRecall = keyTokenRecall(truth, refText);
  }
  if (ref?.[name]) row.parity = matchLines(ref[name].lines, result.lines);
  rows.push(row);
  console.error(`${name}: ${row.lines} lines, ${row.ms.toFixed(0)} ms`);
}

if (values.out) writeFileSync(values.out, JSON.stringify({ rows, lines: dump }, null, 1));
console.log(JSON.stringify(rows, null, 1));
