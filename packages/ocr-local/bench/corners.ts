// Scores the classical receipt detector (`detectQuad`), the corner model (DocCornerNet LEAN) and
// the agreement gate (`gateDetections`) against hand-drawn paper corners, in Bun with ONNX Runtime
// Web's WASM build on one thread, as the camera's worker runs it. sharp stands in for the browser's
// resize: Lanczos to 224 x 224 for the model, and to the classical detector's pixel budget.
//
//   bun run bench:corners --set express  --dir <express-expense-sibgrapi/data>
//   bun run bench:corners --set roboflow --dir <roboflow-receipt-seg/v1>      (Express photos left out)
//   bun run bench:corners --set smartdoc --dir <smartdoc-frames>
//   bun run bench:corners --set labels   --dir <set root>                      (labels/*.json)
//   ... [--live] [--out results.json] [--sweep] [--margins] [--limit n]
//
// `--live` scores the camera instead of a still photo: both detectors work from one frame with a
// long edge of DETECT_EDGE, and the model's square is drawn from that frame.
//
// `--margins` reports what a crop margin of 0 to 3% saves and adds (`CROP_MARGIN` in the gate). The
// model and classical scores are always for the edges as found, the gate's for the crop with the margin.
//
// `labels`: one JSON per photo under <root>/labels with `file` (relative to <root>), `corners`
// ({ tl, tr, br, bl }, normalised, in the EXIF-upright frame) and optional `tags`. Private photos
// stay outside the repo; so does `--out`, which holds per-photo results.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  DETECT_EDGE,
  detectQuad,
  gateDetections,
  type Detection,
  type Point,
  type Quad,
} from "@receipt-ocr/vision";
import * as ort from "onnxruntime-web";
import sharp from "sharp";
import { cornerInput, DOC_CORNER_LEAN, readCorners } from "../src/corners/model";
import {
  agreementOf,
  marginSweep,
  overlap,
  polygonToQuad,
  summarise,
  sweep,
  type Scored,
} from "./corner-score";

const { values } = parseArgs({
  options: {
    set: { type: "string" },
    dir: { type: "string" },
    out: { type: "string" },
    sweep: { type: "boolean" },
    margins: { type: "boolean" },
    live: { type: "boolean" },
    limit: { type: "string" },
  },
});
if (!values.set || !values.dir) {
  console.error(
    "usage: --set express|roboflow|smartdoc|labels --dir <path> [--out file] [--sweep] [--margins]",
  );
  process.exit(2);
}
const dir = path.resolve(values.dir);

/** Truth is normalised; `pixels` truth is divided by the upright photo's size once it is read. */
type Item = { id: string; file: string; truth: Point[]; pixels?: boolean; tags: string[] };

function express(): Item[] {
  const rows = readFileSync(path.join(dir, "homography.csv"), "utf8").trim().split(/\r?\n/);
  return rows.slice(1).map((row) => {
    const [id, ...cells] = row.split(";");
    // CSV order: top-left, top-right, bottom-left, bottom-right.
    const [tl, tr, bl, br] = cells.map((c) => {
      const [x, y] = c.split(",").map(Number);
      return { x: x!, y: y! };
    });
    return {
      id: `${id}-receipt`,
      file: path.join(dir, `${id}-receipt.jpg`),
      truth: [tl!, tr!, br!, bl!],
      pixels: true,
      tags: [],
    };
  });
}

type Coco = {
  images: { id: number; file_name: string; width: number; height: number }[];
  annotations: { image_id: number; segmentation: number[][] }[];
};

/** One copy per source photo (the first by name), Express photos left out; truth from the polygon. */
function roboflow(): Item[] {
  const bySource = new Map<string, Item>();
  for (const split of ["train", "valid", "test"]) {
    const coco = JSON.parse(
      readFileSync(path.join(dir, split, "_annotations.coco.json"), "utf8"),
    ) as Coco;
    const segs = new Map<number, number[][]>();
    for (const a of coco.annotations)
      segs.set(a.image_id, [...(segs.get(a.image_id) ?? []), ...a.segmentation]);
    for (const im of [...coco.images].sort((a, b) => a.file_name.localeCompare(b.file_name))) {
      const source = im.file_name.split("_jpg.rf.")[0]!;
      if (/^\d{4}-receipt/.test(source) || bySource.has(source)) continue;
      const seg = [...(segs.get(im.id) ?? [])].sort((a, b) => b.length - a.length)[0] ?? [];
      const poly: Point[] = [];
      for (let i = 0; i + 1 < seg.length; i += 2) {
        poly.push({ x: seg[i]! / im.width, y: seg[i + 1]! / im.height });
      }
      const quad = polygonToQuad(poly);
      // A polygon the quad fits badly (a torn or folded receipt) has no fair corner truth.
      if (!quad || overlap(poly, quad).iou < 0.85) continue;
      bySource.set(source, {
        id: im.file_name.replace(/\.jpg$/, ""),
        file: path.join(dir, split, im.file_name),
        truth: quad,
        tags: [],
      });
    }
  }
  return [...bySource.values()];
}

function smartdoc(): Item[] {
  const frames = JSON.parse(readFileSync(path.join(dir, "frames.json"), "utf8")) as {
    name: string;
    file: string;
    quad: Point[];
    docType: string;
  }[];
  return frames.map((f) => ({
    id: f.name,
    file: path.join(dir, f.file),
    truth: f.quad,
    tags: [f.docType],
  }));
}

type Label = {
  id?: string;
  file: string;
  tags?: string[];
  corners: Record<"tl" | "tr" | "br" | "bl", Point>;
};

function labels(): Item[] {
  const labelDir = path.join(dir, "labels");
  return readdirSync(labelDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(path.join(labelDir, f), "utf8")) as Label)
    .filter((l) => l.corners && l.file)
    .map((l) => ({
      id: l.id ?? path.basename(l.file),
      file: path.join(dir, l.file),
      truth: [l.corners.tl, l.corners.tr, l.corners.br, l.corners.bl],
      tags: l.tags ?? [],
    }));
}

const loaders: Record<string, () => Item[]> = { express, roboflow, smartdoc, labels };
const load = loaders[values.set];
if (!load) throw new Error(`unknown set ${values.set}`);
// Some sets list photos they do not ship (Express has a CSV row or two without an image).
let items = load().filter((item) => existsSync(item.file));
if (values.limit) items = items.slice(0, Number(values.limit));

ort.env.wasm.numThreads = 1;
const modelFile = path.join(
  import.meta.dirname,
  "../../../apps/web/public",
  DOC_CORNER_LEAN.baseUrl,
  DOC_CORNER_LEAN.file.name,
);
const session = await ort.InferenceSession.create(readFileSync(modelFile), {
  executionProviders: ["wasm"],
  graphOptimizationLevel: "all",
});
const SIZE = DOC_CORNER_LEAN.size;

/** The upright photo, or with `--live` the camera frame it would give. */
async function source(file: string) {
  const photo = sharp(file).rotate();
  if (!values.live) return photo;
  const { data, info } = await photo
    .resize(DETECT_EDGE, DETECT_EDGE, { fit: "inside", fastShrinkOnLoad: false })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
}

async function runModel(file: string) {
  const { data } = await (
    await source(file)
  )
    .resize(SIZE, SIZE, { fit: "fill", kernel: values.live ? "linear" : "lanczos3" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const rgba = new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
  const t = performance.now();
  const input = new ort.Tensor("float32", cornerInput(rgba, SIZE, SIZE), [1, SIZE, SIZE, 3]);
  const out = await session.run({ [session.inputNames[0]!]: input });
  const ms = performance.now() - t;
  const coords = out.coords!.data as Float32Array;
  const logit = (out.score_logit!.data as Float32Array)[0]!;
  return { ...readCorners(coords, logit), ms };
}

/** The upright photo within DETECT_EDGE squared pixels, as `detectOnBitmap` does; or the camera frame. */
async function runClassical(file: string) {
  const meta = await sharp(file).metadata();
  const swap = (meta.orientation ?? 1) >= 5;
  const width = swap ? meta.height! : meta.width!;
  const height = swap ? meta.width! : meta.height!;
  const scale = values.live
    ? DETECT_EDGE / Math.max(width, height)
    : Math.min(1, Math.sqrt((DETECT_EDGE * DETECT_EDGE) / (width * height)));
  const { data, info } = await sharp(file)
    .rotate()
    .resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      fit: "fill",
      fastShrinkOnLoad: false,
    })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length),
    width: info.width,
    height: info.height,
  };
  const t = performance.now();
  const detection: Detection = detectQuad(pixels);
  return { detection, ms: performance.now() - t, width, height };
}

// Warm both, so the first photo's timing is not the compile.
await runModel(items[0]!.file);
await runClassical(items[0]!.file);

const rows: Scored[] = [];
for (const item of items) {
  const classical = await runClassical(item.file);
  const model = await runModel(item.file);
  const truth = item.pixels
    ? item.truth.map((p) => ({ x: p.x / classical.width, y: p.y / classical.height }))
    : item.truth;
  const gated = gateDetections(classical.detection, model);
  rows.push({
    id: item.id,
    tags: item.tags,
    truth: truth as Quad,
    classical: { ...classical, ...overlap(truth, classical.detection.quad) },
    model: { quad: model.quad, score: model.score, ms: model.ms, ...overlap(truth, model.quad) },
    gate: { quad: gated.quad, level: gated.level, ...overlap(truth, gated.quad) },
    agreement: agreementOf(model.quad, classical.detection),
  });
}

const pct = (k: number, n: number) => (n ? `${k} (${Math.round((100 * k) / n)}%)` : "0");
const f3 = (x: number) => (Number.isNaN(x) ? "-" : x.toFixed(3));
function report(name: string, part: Scored[]) {
  const s = summarise(part);
  console.log(
    `\n${name}: ${s.n} photos\n` +
      `  mean IoU        classical ${f3(s.meanIou.classical)}   model ${f3(s.meanIou.model)}\n` +
      `  IoU >= 0.9      classical ${pct(s.precise.classical, s.n)}   model ${pct(s.precise.model, s.n)}\n` +
      `  IoU < 0.7       classical ${s.harmful.classical}   model ${s.harmful.model}\n` +
      `  classical apply ${pct(s.classicalApply.n, s.n)}, precise ${s.classicalApply.precise}, harmful ${s.classicalApply.harmful}\n` +
      `  gate apply      ${pct(s.gateApply.n, s.n)}, precise ${pct(s.gateApply.precise, s.gateApply.n)}, ` +
      `harmful ${s.gateApply.harmful}, keeps < 97% of paper ${s.gateApply.lowContain}, lowest IoU ${f3(s.gateApply.lowestIou)}`,
  );
}

report(values.set, rows);
const tags = [...new Set(rows.flatMap((r) => r.tags))].sort();
for (const tag of tags)
  report(
    `  tag ${tag}`,
    rows.filter((r) => r.tags.includes(tag)),
  );

const ms = (xs: number[]) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  return `mean ${(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1)} ms, p50 ${at(0.5).toFixed(1)}, p90 ${at(0.9).toFixed(1)}`;
};
console.log(`\ntiming (this machine, one WASM thread):`);
console.log(`  model inference  ${ms(rows.map((r) => r.model.ms))}`);
console.log(`  classical        ${ms(rows.map((r) => r.classical.ms))}`);

if (values.sweep) {
  console.log("\nagreement threshold sweep (pass / precise / harmful):");
  for (const r of sweep(rows, [0.8, 0.85, 0.88, 0.9, 0.92, 0.94, 0.95])) {
    console.log(`  ${r.t.toFixed(2)}  ${pct(r.pass, rows.length)} / ${r.precise} / ${r.harmful}`);
  }
}
if (values.margins) {
  console.log(
    "\nmargin: photos that lose any / over 1% / over 3% of the paper, background in the crop",
  );
  for (const by of ["model", "classical"] as const) {
    for (const r of marginSweep(rows, [0, 0.01, 0.015, 0.02, 0.03], by)) {
      console.log(
        `  ${by} ${(100 * r.margin).toFixed(1)}%  ${r.losesAny} / ${r.loses1} / ${r.loses3} of ${r.n}, ${(100 * r.background).toFixed(1)}%`,
      );
    }
  }
}
if (values.out) writeFileSync(values.out, JSON.stringify(rows));
