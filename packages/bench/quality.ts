/**
 * Scores the on-device photo check (`checkPhoto`) against labelled photos, and reports false
 * warnings and catch rates per issue at the given thresholds.
 *
 *   bun run bench:quality                                  synthetic sweep (no real photos)
 *   bun run bench:quality --dir <photos> --labels <csv>    labelled photos, kept outside the repo
 *   ... --min-sharpness 0.08 --max-dark-p95 90 --max-glare 0.05   try other thresholds
 *
 * Labels: one row per photo, `id,labels,notes`, where `id` is the file's name without its
 * extension and `labels` joins `ok`, `faded`, `blurry`, `dark`, `overexposed`, `glare` and
 * `no_outline` with `+` (for example `ok+faded` or `blurry+dark`). Label by "would a person
 * retake this?", not by the metric. Real receipts are private: never commit a set or its
 * per-photo output.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import sharp from "sharp";
import {
  checkPhoto,
  detectQuad,
  PHOTO_CHECK_VERSION,
  PHOTO_ISSUES,
  PHOTO_THRESHOLDS,
  type PhotoCheck,
  type PhotoIssue,
  type PhotoThresholds,
} from "@receipt-ocr/vision";
import { issueRates, pickThreshold, roc, type Labelled } from "../vision/bench/quality-metrics";
import { qualityScene, type Damage } from "../vision/bench/quality-scenes";

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const num = (name: string, fallback: number) => {
  const v = flag(name);
  return v === undefined ? fallback : Number(v);
};

const thresholds: PhotoThresholds = {
  minSharpness: num("min-sharpness", PHOTO_THRESHOLDS.minSharpness),
  maxDarkP95: num("max-dark-p95", PHOTO_THRESHOLDS.maxDarkP95),
  maxClipped: num("max-clipped", PHOTO_THRESHOLDS.maxClipped),
  minContrast: num("min-contrast", PHOTO_THRESHOLDS.minContrast),
  minInked: num("min-inked", PHOTO_THRESHOLDS.minInked),
  maxGlareShare: num("max-glare", PHOTO_THRESHOLDS.maxGlareShare),
};

type Sample = Labelled & { check: PhotoCheck };

function synthetic(): Sample[] {
  const fine: Damage[] = [
    {},
    { table: [210, 205, 195] },
    { size: 0.5 },
    { gain: 0.8 },
    { gain: 1.1 },
    { ink: 0.5 },
  ];
  const bad: [PhotoIssue, Damage][] = [
    ["blurry", { defocus: 2 }],
    ["blurry", { defocus: 4 }],
    ["blurry", { motion: 6 }],
    ["dark", { gain: 0.3 }],
    ["dark", { gain: 0.25 }],
    ["glare", { glare: { sigma: 40, strength: 1 } }],
    ["glare", { glare: { sigma: 50, strength: 1 } }],
  ];
  const out: Sample[] = [];
  for (let seed = 1; seed <= 5; seed++) {
    const add = (id: string, labels: PhotoIssue[], faded: boolean, damage: Damage) => {
      const scene = qualityScene(damage, seed);
      const check = checkPhoto(scene.pixels, scene.truth.quad, "apply", { thresholds });
      out.push({ id: `${id}-${seed}`, labels, faded, issues: check.issues, check });
    };
    fine.forEach((d, i) => add(`fine${i}`, [], d.ink !== undefined, d));
    bad.forEach(([label, d], i) => add(`${label}${i}`, [label], false, d));
  }
  return out;
}

async function labelled(dir: string, csv: string): Promise<Sample[]> {
  const rows = new Map<string, string>();
  for (const line of readFileSync(csv, "utf8").split("\n").slice(1)) {
    const [id, labels] = line.split(",");
    if (id && labels) rows.set(id.trim(), labels.trim());
  }
  const out: Sample[] = [];
  for (const file of readdirSync(dir)) {
    const id = basename(file, extname(file));
    const labels = rows.get(id);
    if (!labels) continue;
    const { data, info } = await sharp(join(dir, file))
      .rotate()
      .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const pixels = { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
    const found = detectQuad(pixels);
    const parts = labels.split("+");
    const check = checkPhoto(pixels, found.quad, found.level, { thresholds });
    out.push({
      id,
      labels: PHOTO_ISSUES.filter((issue) => parts.includes(issue)),
      faded: parts.includes("faded"),
      issues: check.issues,
      check,
    });
  }
  return out;
}

const pct = (v: number | null) => (v === null ? "   n/a" : `${(v * 100).toFixed(1).padStart(5)}%`);

function report(samples: Sample[]) {
  console.log(`photo check ${PHOTO_CHECK_VERSION}, ${samples.length} photos`);
  console.log("thresholds", JSON.stringify(thresholds));
  const ok = samples.filter((s) => s.labels.length === 0);
  console.log(
    `fine photos: ${ok.length} (${ok.filter((s) => s.faded).length} faded); need 30 and 10 to trust the rates`,
  );
  console.log("\nissue         photos  catch    fine  false-warn  faded  faded-false-warn");
  for (const issue of PHOTO_ISSUES) {
    const r = issueRates(samples, issue);
    console.log(
      `${issue.padEnd(13)} ${String(r.positives).padStart(6)} ${pct(r.catchRate)} ${String(r.okPhotos).padStart(7)} ${pct(r.falseWarning)}   ${String(r.fadedPhotos).padStart(5)}  ${pct(r.fadedFalseWarning)}`,
    );
  }

  const metrics: [PhotoIssue, string, (s: Sample) => number, "below" | "above"][] = [
    ["blurry", "sharpness (normalised)", (s) => s.check.sharpness.normalised, "below"],
    ["dark", "p95 luma", (s) => s.check.exposure.p95, "below"],
    ["glare", "largest glare blob", (s) => s.check.glare.largest, "above"],
  ];
  for (const [issue, name, value, dir] of metrics) {
    const values = samples.map(value);
    const bad = samples.map((s) => s.labels.includes(issue));
    const points = roc(values, bad, dir);
    if (points.length === 0) {
      console.log(`\n${name}: needs both ${issue} and fine photos`);
      continue;
    }
    console.log(`\n${name}: threshold, catch, false-warning`);
    const step = Math.max(1, Math.floor(points.length / 12));
    for (const p of points.filter((_, i) => i % step === 0)) {
      console.log(
        `  ${p.threshold.toPrecision(4).padStart(10)}  ${pct(p.catchRate)}  ${pct(p.falseWarning)}`,
      );
    }
    const pick = pickThreshold(
      values,
      bad,
      samples.map((s) => s.faded),
      dir,
    );
    console.log(
      pick
        ? `  most sensitive cut within 5% (faded 10%) false warnings: ${pick.threshold.toPrecision(4)} (catch ${pct(pick.catchRate)})`
        : "  no cut keeps false warnings in bounds with 50% catch: do not ship this warning",
    );
  }
}

const dir = flag("dir");
const csv = flag("labels");
if (dir || csv) {
  if (!dir || !csv || !existsSync(resolve(dir)) || !existsSync(resolve(csv))) {
    console.error("Pass both --dir <photos> and --labels <csv>, and make sure they exist.");
    process.exit(1);
  }
  report(await labelled(resolve(dir), resolve(csv)));
} else {
  console.log("synthetic sweep only: these checks are not a calibration on real photos\n");
  report(synthetic());
}
