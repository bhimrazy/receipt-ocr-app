// Runs the on-device OCR pipeline over bench fixtures in Bun, with ONNX Runtime Web's own WASM build
// (one thread), and scores it against the fixtures' ground truth and, optionally, reference output
// from the Python SumoOCR package.
// Pages are first reduced with `inputSize` as the worker does (sharp's Lanczos stands in for the
// browser canvas). `--stack` reads the images as one long receipt, stacked top to bottom, with and
// without tiling; `--sweep` repeats the tiled read with 0 to 57 blank rows on top, so the tile
// edges fall at 20 different places in the text.
//   bun packages/ocr-local/bench/run.ts [--ref ref.json] [--out lines.json] [--stack [--sweep]] <image>...
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import * as ort from "onnxruntime-web";
import sharp from "sharp";
import { SUMOOCR_TINY } from "../src/models";
import { inputSize, readPage, type Engine, type OcrLine } from "../src/pipeline";
import { CtcDecoder } from "../src/post/ctc";
import { keyTokenRecall, matchLines, nameWordRecall, type RefLine } from "./score";

const { values, positionals } = parseArgs({
  options: {
    ref: { type: "string" },
    out: { type: "string" },
    stack: { type: "boolean" },
    sweep: { type: "boolean" },
  },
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

/** RGBA pixels of an image, upright and reduced as the worker reduces it, and the scale applied. */
async function load(image: string, width?: number) {
  const meta = await sharp(image).rotate().metadata();
  const w = meta.autoOrient.width;
  const h = meta.autoOrient.height;
  const size = width ? { width, height: Math.round((h * width) / w) } : inputSize(w, h);
  const { data, info } = await sharp(image)
    .rotate()
    .resize(size.width, size.height, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const page = {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length),
    width: info.width,
    height: info.height,
  };
  return { page, scale: w / info.width };
}

const truthOf = (image: string) => {
  const truthPath = image.replace(/\.[a-z]+$/, ".json");
  return existsSync(truthPath) ? JSON.parse(readFileSync(truthPath, "utf8")) : null;
};

/** The stacked page with `offset` white rows on top, reduced with `inputSize` like any page. */
async function stackedPage(
  parts: { data: Uint8ClampedArray; width: number; height: number }[],
  offset: number,
) {
  const width = parts[0]!.width;
  const height = offset + parts.reduce((sum, p) => sum + p.height, 0);
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  let y = offset;
  for (const p of parts) {
    data.set(p.data, y * width * 4);
    y += p.height;
  }
  const size = inputSize(width, height);
  if (size.width === width && size.height === height) return { data, width, height };
  const out = await sharp(data, { raw: { width, height, channels: 4 } })
    .resize(size.width, size.height, { fit: "fill" })
    .raw()
    .toBuffer();
  return { data: new Uint8ClampedArray(out.buffer, out.byteOffset, out.length), ...size };
}

/** Pairs of lines whose boxes mostly overlap: a line read twice. */
function doubled(lines: OcrLine[]): number {
  const b = lines.map((l) => ({
    x0: Math.min(...l.box.map((p) => p.x)),
    x1: Math.max(...l.box.map((p) => p.x)),
    y0: Math.min(...l.box.map((p) => p.y)),
    y1: Math.max(...l.box.map((p) => p.y)),
  }));
  const area = (r: (typeof b)[number]) => (r.x1 - r.x0) * (r.y1 - r.y0);
  let pairs = 0;
  for (let i = 0; i < b.length; i++) {
    for (let j = i + 1; j < b.length; j++) {
      const w = Math.min(b[i]!.x1, b[j]!.x1) - Math.max(b[i]!.x0, b[j]!.x0);
      const h = Math.min(b[i]!.y1, b[j]!.y1) - Math.max(b[i]!.y0, b[j]!.y0);
      if (w > 0 && h > 0 && (w * h) / Math.min(area(b[i]!), area(b[j]!)) >= 0.5) pairs++;
    }
  }
  return pairs;
}

if (values.stack) {
  // Every image at the narrowest one's width, one under another.
  const widths = await Promise.all(
    positionals.map(async (i) => (await sharp(i).rotate().metadata()).autoOrient.width),
  );
  const width = Math.min(...widths);
  const parts = await Promise.all(positionals.map(async (i) => (await load(i, width)).page));
  const truths = positionals.map(truthOf).filter(Boolean);
  const offsets = values.sweep ? Array.from({ length: 20 }, (_, i) => i * 3) : [0];
  const runs: {
    offset: number;
    tile: boolean;
    page: string;
    lines: number;
    doubled: number;
    found: number;
    of: number;
    ms: number;
  }[] = [];
  for (const offset of offsets) {
    const page = await stackedPage(parts, offset);
    for (const tile of offset === 0 ? [false, true] : [true]) {
      await readPage(page, SUMOOCR_TINY, decoder, engine, { tile });
      const result = await readPage(page, SUMOOCR_TINY, decoder, engine, { tile });
      const text = result.lines.map((l) => l.text);
      let found = 0;
      let of = 0;
      for (const truth of truths) {
        const r = keyTokenRecall(truth, text).overall;
        found += r.found;
        of += r.of;
      }
      const run = {
        offset,
        tile,
        page: `${page.width} x ${page.height}`,
        lines: result.lines.length,
        doubled: doubled(result.lines),
        found,
        of,
        ms: Math.round(result.timings.totalMs),
      };
      runs.push(run);
      console.log(JSON.stringify({ ...run, detector: result.detector.length }));
    }
  }
  const tiled = runs.filter((r) => r.tile);
  const range = (k: "lines" | "doubled" | "found") =>
    `${Math.min(...tiled.map((r) => r[k]))} to ${Math.max(...tiled.map((r) => r[k]))}`;
  console.log(
    `tiled over ${tiled.length} offsets: lines ${range("lines")}, doubled ${range("doubled")}, key tokens ${range("found")} of ${tiled[0]!.of}`,
  );
  process.exit(0);
}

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
  const { page, scale } = await load(image);
  await readPage(page, SUMOOCR_TINY, decoder, engine); // warm-up, so `ms` is a warm read
  const result = await readPage(page, SUMOOCR_TINY, decoder, engine);
  const name = path.basename(image);
  dump[name] = result.lines;
  const row: Row = { image: name, ms: result.timings.totalMs, lines: result.lines.length };
  const truth = truthOf(image);
  if (truth) {
    const text = result.lines.map((l) => l.text);
    row.recall = keyTokenRecall(truth, text);
    row.names = nameWordRecall(truth, text);
    const refText = ref?.[name]?.lines.map((l) => l.text);
    if (refText) row.refRecall = keyTokenRecall(truth, refText);
  }
  // The reference read the full-size image, so boxes go back to its pixels before matching.
  const full = result.lines.map((l) => ({
    text: l.text,
    box: l.box.map((p) => ({ x: p.x * scale, y: p.y * scale })) as OcrLine["box"],
  }));
  if (ref?.[name]) row.parity = matchLines(ref[name].lines, full);
  rows.push(row);
  console.error(`${name}: ${row.lines} lines, ${row.ms.toFixed(0)} ms`);
}

if (values.out) writeFileSync(values.out, JSON.stringify({ rows, lines: dump }, null, 1));
console.log(JSON.stringify(rows, null, 1));
