// Measures `detectUpright` on turned twins of bench images, in Bun on ONNX Runtime Web's WASM build
// (one thread). Each image is read upright (EXIF applied), optionally made more photo-like, then
// turned 0, 90, 180 and 270 degrees clockwise; the right answer is the turn back. `photo` adds a
// few degrees of skew, a table border, blur and JPEG. `--rule name=value` overrides one of
// `UPRIGHT_RULES`; `--trace` prints every line read; `--dump dir` writes the pages.
//   bun packages/ocr-local/bench/upright.ts [--variant clean|photo|both] [--side 1024]
//     [--rule minConf=0.7]... [--verbose] [--trace] [--only 90] [--dump dir] [--json out.json] <image>...
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import * as ort from "onnxruntime-web";
import sharp from "sharp";
import { SUMOOCR_TINY } from "../src/models";
import type { Engine } from "../src/pipeline";
import { CtcDecoder } from "../src/post/ctc";
import { detectUpright, UPRIGHT_RULES, type Turn, type UprightResult } from "../src/upright";

const { values, positionals } = parseArgs({
  options: {
    variant: { type: "string", default: "both" },
    json: { type: "string" },
    verbose: { type: "boolean" },
    trace: { type: "boolean" },
    only: { type: "string" },
    dump: { type: "string" },
    side: { type: "string", default: "1024" },
    rule: { type: "string", multiple: true },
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

const rules = { ...UPRIGHT_RULES } as Record<string, number>;
for (const r of values.rule ?? []) {
  const [k, v] = r.split("=");
  if (!(k! in rules)) throw new Error(`unknown rule ${k}`);
  rules[k!] = Number(v);
}
const calls = { detect: 0, recognise: 0 };
async function run(session: ort.InferenceSession, input: Float32Array, w: number, h: number) {
  const out = await session.run({
    [session.inputNames[0]!]: new ort.Tensor("float32", input, [1, 3, h, w]),
  });
  return out[session.outputNames[0]!]!;
}
const engine: Engine = {
  async detect(input, w, h) {
    calls.detect++;
    return (await run(det, input, w, h)).data as Float32Array;
  },
  async recognise(input, w, h) {
    calls.recognise++;
    const y = await run(rec, input, w, h);
    return { probs: y.data as Float32Array, steps: y.dims[1]! };
  },
};

/** Long side of the page handed to `detectUpright`: the review sheet sends its 1024 px check copy. */
const PAGE_SIDE = Number(values.side);
const TURNS: Turn[] = [0, 90, 180, 270];

/** A deterministic small number from a name, for per-image skew. */
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

async function page(image: string, variant: "clean" | "photo", turn: Turn) {
  let img = sharp(image).rotate().flatten({ background: "#ffffff" });
  if (variant === "photo") {
    // A hand-held shot: a few degrees off square, on a grey table, slightly soft, JPEG.
    const h = hash(path.basename(image));
    const skew = ((h % 2 ? 1 : -1) * (3 + (h % 6))) as number;
    const buf = await img
      .rotate(skew, { background: "#7a7368" })
      .extend({ top: 40, bottom: 40, left: 40, right: 40, background: "#7a7368" })
      .blur(0.6)
      .jpeg({ quality: 70 })
      .toBuffer();
    img = sharp(buf);
  }
  const turned = await img.rotate(turn, { background: "#ffffff" }).png().toBuffer();
  const meta = await sharp(turned).metadata();
  const scale = Math.min(1, PAGE_SIDE / Math.max(meta.width!, meta.height!));
  const { data, info } = await sharp(turned)
    .resize(Math.round(meta.width! * scale), Math.round(meta.height! * scale), { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length),
    width: info.width,
    height: info.height,
  };
}

type Row = { image: string; variant: string; turned: Turn; want: Turn } & UprightResult;
const rows: Row[] = [];
const variants =
  values.variant === "both" ? (["clean", "photo"] as const) : [values.variant as "clean" | "photo"];

for (const image of positionals) {
  for (const variant of variants) {
    for (const turned of TURNS) {
      if (values.only && String(turned) !== values.only) continue;
      const px = await page(image, variant, turned);
      if (values.dump)
        await sharp(px.data, { raw: { width: px.width, height: px.height, channels: 4 } })
          .png()
          .toFile(path.join(values.dump, `${path.basename(image)}-${variant}-${turned}.png`));
      const result = await detectUpright(
        px,
        SUMOOCR_TINY,
        decoder,
        engine,
        rules as typeof UPRIGHT_RULES,
        values.trace ? (e) => console.error(JSON.stringify(e)) : undefined,
      );
      const want = ((360 - turned) % 360) as Turn;
      rows.push({ image: path.basename(image), variant, turned, want, ...result });
      if (values.verbose) {
        console.error(
          `${path.basename(image)} ${variant} ${turned}: ${result.sure ? result.turn : "unsure"} (want ${want}) ${result.sure ? "" : result.reason} votes ${result.votes.forward}/${result.votes.flipped} read ${result.read} ${result.ms.toFixed(0)} ms`,
        );
      }
    }
  }
}

const pct = (n: number, of: number) => (of ? `${((100 * n) / of).toFixed(0)}%` : "-");
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
};
console.log(
  "| variant | turned | n | right | unchanged | wrong | upright after | ms p50 | ms p90 |",
);
console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const variant of variants) {
  for (const turned of TURNS) {
    const set = rows.filter((r) => r.variant === variant && r.turned === turned);
    const right = set.filter((r) => r.sure && r.turn === r.want).length;
    const wrong = set.filter((r) => r.sure && r.turn !== r.want).length;
    const unchanged = set.filter((r) => !r.sure).length;
    // Upright after: turned right, or left alone when it was upright already.
    const upright = set.filter((r) => r.turn === r.want).length;
    const ms = set.map((r) => r.ms);
    console.log(
      `| ${variant} | ${turned} | ${set.length} | ${pct(right, set.length)} | ${pct(unchanged, set.length)} | ${pct(wrong, set.length)} | ${pct(upright, set.length)} | ${quantile(ms, 0.5).toFixed(0)} | ${quantile(ms, 0.9).toFixed(0)} |`,
    );
  }
}
console.log(
  `model calls: ${calls.detect} detect, ${calls.recognise} recognise over ${rows.length} pages`,
);
if (values.json) writeFileSync(values.json, JSON.stringify(rows, null, 1));
