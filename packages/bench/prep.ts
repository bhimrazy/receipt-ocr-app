// Image preparation for the OCR benchmark: what gets sent to the model, in memory only.
// Sources are read, never written.
import { readFileSync } from "node:fs";
import sharp, { type Sharp } from "sharp";
import {
  detectQuad,
  DETECT_EDGE,
  straightenedSize,
  warpQuad,
  type Detection,
  type Pixels,
  type Point,
  type Quad,
} from "@receipt-ocr/vision";
import { encodeLadder, ENCODING, type Encoder } from "../../apps/web/lib/upload-encoding";
import { planOption } from "../../apps/web/lib/upload-prep";

/**
 * A spec is optional image steps, then a sizing mode, joined with `+` in that order, e.g.
 * `crop-hand+enhance+app`.
 *
 * Sizing:
 * - `none`: the file as is (re-encoded as JPEG quality 85 at full size when a step changed it).
 * - `app`: the app's own upload at its default option, Standard (pixel budget, short-edge floor,
 *   model long-edge cap, quality ladder), with sharp standing in for the browser canvas.
 * - `long:<px>`: longest edge at most px.
 * - `short:<px>[/<maxLong>]`: shortest edge down to px, longest edge capped (default 6000, kept from
 *   earlier runs so their labels still compare).
 * The resizing modes never upscale and re-encode as JPEG quality 85, as the app does.
 *
 * Steps:
 * - `crop-hand`: straighten to the hand-placed corners from the fixture's truth (`_meta.corners`),
 *   each side pushed out by `HAND_MARGIN` to absorb placement error.
 * - `crop-detect`: straighten to the `detectQuad` outline, without the app's crop margin, when its
 *   level is at least `suggest` (the app itself crops only on `apply`); otherwise the photo goes
 *   uncropped.
 * - `upright`: turn the photo by quarter turns so the text reads upright, from the hand label
 *   (`_meta.rotation`, the clockwise turn needed). After `crop-hand` it does nothing: the hand
 *   corners start at the text's top left, so the straightened receipt is already upright.
 * - `enhance` / `enhance-strong`: a document look at the final size (see `ENHANCE`).
 * The intended order for a small upload is crop, straighten, upright, enhance, then a small
 * resize, e.g. `crop-hand+upright+enhance+long:1200`: a cropped receipt fills the frame, so it
 * needs fewer pixels for the same text size.
 */
export type PrepSpec = (
  | { kind: "none" }
  | { kind: "app" }
  | { kind: "long"; px: number }
  | { kind: "short"; px: number; maxLong: number }
) & { crop?: "hand" | "detect"; upright?: true; enhance?: Enhance };

type Enhance = "mild" | "strong";

/** Normalised (0..1) receipt corners; `tl` is the top-left of the text. */
export type Corners = Record<"tl" | "tr" | "br" | "bl", Point>;

/** Hand labels from a fixture's truth `_meta`, for the label-driven steps. */
export type HandLabel = {
  corners?: Corners;
  /** Clockwise quarter turn (0, 90, 180 or 270) that makes the photo's text upright. */
  rotation?: number;
};

/**
 * Hand labels per fixture id: from `file` (JSON `{ "<id>": { corners, rotation } }`) when given, so
 * labels can live apart from the fixtures, else from each truth's `_meta`.
 */
export function handLabels(file: string | undefined) {
  const table = file ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, HandLabel>) : null;
  return (id: string, meta: HandLabel | undefined): HandLabel =>
    table ? (table[id] ?? {}) : { corners: meta?.corners, rotation: meta?.rotation };
}

/** What each step did to one image, kept in the raw results. */
export type PrepSteps = {
  crop?: {
    by: "hand" | "detect";
    /** False when the photo went uncropped: no hand corners, or no outline to suggest. */
    applied: boolean;
    detection?: { level: Detection["level"]; confidence: number };
  };
  /** `corners`: already upright from the hand crop. Degrees turned, or null with no label. */
  upright?: { by: "corners" } | { by: "label"; degrees: number | null };
  enhance?: Enhance;
};

export type Prepared = {
  data: Uint8Array;
  mediaType: string;
  /** Pixel size sent; null for a PDF or a file sent untouched whose size wasn't read. */
  width: number | null;
  height: number | null;
  /** False when the spec didn't apply (PDFs are always sent as is, as in the app). */
  applied: boolean;
  steps: PrepSteps;
};

const JPEG_QUALITY = 85;
const MAX_LONG_EDGE = 6000;
const RESIZABLE = new Set(["image/jpeg", "image/png", "image/webp"]);
/** Each side of a hand crop moves out by this share of the photo's long edge. */
export const HAND_MARGIN = 0.005;
/** The app's full render budgets (apps/web/lib/capture/render.ts): source pixels read, straightened output. */
const SOURCE_BUDGET = 16_000_000;
const OUTPUT_BUDGET = 6_000_000;

/**
 * Applied after resizing, so the sharpen acts on the pixels the model sees.
 * - mild: greyscale (thermal fade is a luma problem; colour adds nothing), CLAHE on tiles of
 *   1/8 of the long edge at sharp's default slope cap of 3, which lifts faded strokes locally
 *   without the blown-out shadows of a global stretch, then a light unsharp mask.
 * - strong: a full-range stretch first and a higher slope cap, for print faded almost into the paper.
 */
const ENHANCE: Record<Enhance, { normalise: boolean; maxSlope: number; sigma: number }> = {
  mild: { normalise: false, maxSlope: 3, sigma: 1 },
  strong: { normalise: true, maxSlope: 5, sigma: 1.2 },
};

const px = (value: string, spec: string) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 100 || n > 10_000) {
    throw new Error(`--prep ${spec}: pixel size must be a whole number from 100 to 10000`);
  }
  return n;
};

function parseSizing(part: string, spec: string) {
  if (part === "none" || part === "app") return { kind: part } as const;
  const [kind, rest = ""] = part.split(":");
  if (kind === "long") return { kind, px: px(rest, spec) } as const;
  if (kind === "short") {
    const [short = "", maxLong] = rest.split("/");
    const cap = maxLong ? px(maxLong, spec) : MAX_LONG_EDGE;
    return { kind, px: px(short, spec), maxLong: cap } as const;
  }
  return null;
}

const STEPS: Record<string, { stage: number; set: Partial<PrepSpec> }> = {
  "crop-hand": { stage: 1, set: { crop: "hand" } },
  "crop-detect": { stage: 1, set: { crop: "detect" } },
  upright: { stage: 2, set: { upright: true } },
  enhance: { stage: 3, set: { enhance: "mild" } },
  "enhance-strong": { stage: 3, set: { enhance: "strong" } },
};

export function parsePrep(spec: string): PrepSpec {
  const parts = spec.split("+");
  const sizing = parseSizing(parts.at(-1)!, spec);
  const out: PrepSpec = { ...(sizing ?? { kind: "none" }) };
  // Each step at most once, crop before the look; sizing (optional after a step) comes last.
  let stage = 0;
  for (const part of sizing ? parts.slice(0, -1) : parts) {
    const step = STEPS[part];
    if (!step || step.stage <= stage) {
      throw new Error(
        `unknown --prep "${spec}" ([crop-hand|crop-detect+][upright+][enhance|enhance-strong+]none|app|long:<px>|short:<px>[/<maxLong>])`,
      );
    }
    Object.assign(out, step.set);
    stage = step.stage;
  }
  return out;
}

const sizingLabel = (spec: PrepSpec) =>
  spec.kind === "long"
    ? `long:${spec.px}`
    : spec.kind === "short"
      ? `short:${spec.px}${spec.maxLong === MAX_LONG_EDGE ? "" : `/${spec.maxLong}`}`
      : spec.kind;

export const prepLabel = (spec: PrepSpec) =>
  [
    spec.crop && `crop-${spec.crop}`,
    spec.upright && "upright",
    spec.enhance && (spec.enhance === "mild" ? "enhance" : "enhance-strong"),
    sizingLabel(spec),
  ]
    .filter(Boolean)
    .join("+");

/** Scale for a resizing spec; never above 1. */
export function scaleFor(spec: PrepSpec, width: number, height: number) {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  if (spec.kind === "long") return Math.min(1, spec.px / long);
  if (spec.kind === "short") return Math.min(1, spec.px / short, spec.maxLong / long);
  return 1;
}

/**
 * Moves each side of a quad (tl, tr, br, bl) outward along its normal by `d` pixels; the new
 * corners are where neighbouring moved sides meet.
 */
export function expandQuad(q: Quad, d: number): Quad {
  const area = q.reduce((s, p, i) => s + p.x * q[(i + 1) % 4]!.y - q[(i + 1) % 4]!.x * p.y, 0);
  const sign = area > 0 ? 1 : -1;
  const lines = q.map((a, i) => {
    const b = q[(i + 1) % 4]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = { x: (sign * (b.y - a.y)) / len, y: (sign * -(b.x - a.x)) / len };
    return { p: { x: a.x + n.x * d, y: a.y + n.y * d }, v: { x: b.x - a.x, y: b.y - a.y } };
  });
  return q.map((_, i) => {
    const a = lines[(i + 3) % 4]!;
    const b = lines[i]!;
    const den = a.v.x * b.v.y - a.v.y * b.v.x;
    const t = ((b.p.x - a.p.x) * b.v.y - (b.p.y - a.p.y) * b.v.x) / den;
    return { x: a.p.x + t * a.v.x, y: a.p.y + t * a.v.y };
  }) as Quad;
}

/** Oriented (EXIF) pixels on white, like the canvas the app draws on; sharp drops metadata on output. */
const base = (data: Uint8Array) => sharp(data).rotate().flatten({ background: "#ffffff" });

const fromPixels = (p: Pixels) =>
  sharp(p.data, { raw: { width: p.width, height: p.height, channels: 4 } }).flatten({
    background: "#ffffff",
  });

async function rgba(image: Sharp, width: number, height: number): Promise<Pixels> {
  const { data, info } = await image
    .resize(width, height, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length),
    width: info.width,
    height: info.height,
  };
}

const withinPixels = (width: number, height: number, maxPixels: number) => {
  const scale = Math.min(1, Math.sqrt(maxPixels / (width * height)));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

/** The straightened receipt, or null pixels when the photo stays whole. */
async function straighten(
  data: Uint8Array,
  size: { width: number; height: number },
  by: "hand" | "detect",
  corners: Corners | undefined,
): Promise<{ pixels: Pixels | null; step: NonNullable<PrepSteps["crop"]> }> {
  let outline: Quad | null = null;
  let detection: { level: Detection["level"]; confidence: number } | undefined;
  if (by === "hand") {
    if (corners) outline = [corners.tl, corners.tr, corners.br, corners.bl];
  } else {
    // The app detects on a copy of about DETECT_EDGE squared pixels (`detectOnBitmap`).
    const small = withinPixels(size.width, size.height, DETECT_EDGE * DETECT_EDGE);
    const found = detectQuad(await rgba(base(data), small.width, small.height));
    detection = { level: found.level, confidence: found.confidence };
    if (found.level !== "none") outline = found.quad;
  }
  if (!outline) return { pixels: null, step: { by, applied: false, detection } };

  const read = withinPixels(size.width, size.height, SOURCE_BUDGET);
  const src = await rgba(base(data), read.width, read.height);
  let quad = outline.map((p) => ({ x: p.x * src.width, y: p.y * src.height })) as Quad;
  if (by === "hand") quad = expandQuad(quad, HAND_MARGIN * Math.max(src.width, src.height));
  const out = straightenedSize(quad, OUTPUT_BUDGET);
  return {
    pixels: warpQuad(src, quad, out.width, out.height),
    step: { by, applied: true, detection },
  };
}

function look(image: Sharp, enhance: Enhance | undefined, width: number, height: number) {
  if (!enhance) return image;
  const { normalise, maxSlope, sigma } = ENHANCE[enhance];
  const tile = Math.max(8, Math.round(Math.max(width, height) / 8));
  const grey = image.greyscale();
  return (normalise ? grey.normalise() : grey)
    .clahe({ width: tile, height: tile, maxSlope })
    .sharpen({ sigma })
    .toColourspace("b-w");
}

export async function prepare(
  data: Uint8Array,
  mediaType: string,
  spec: PrepSpec,
  label: HandLabel = {},
): Promise<Prepared> {
  if (!RESIZABLE.has(mediaType)) {
    const plain = spec.kind === "none" && !spec.crop && !spec.upright && !spec.enhance;
    return { data, mediaType, width: null, height: null, applied: plain, steps: {} };
  }
  // Size after EXIF orientation, which is what both the browser and the model see.
  const meta = await base(data).toBuffer({ resolveWithObject: true });
  let { width, height } = meta.info;
  const steps: PrepSteps = {};
  let source = () => base(data);
  if (spec.crop) {
    const { pixels, step } = await straighten(data, { width, height }, spec.crop, label.corners);
    steps.crop = step;
    if (pixels) {
      source = () => fromPixels(pixels);
      ({ width, height } = pixels);
    }
  }
  let turned = false;
  if (spec.upright) {
    if (steps.crop?.applied && steps.crop.by === "hand") {
      steps.upright = { by: "corners" };
    } else {
      const degrees = label.rotation ?? null;
      steps.upright = { by: "label", degrees };
      if (degrees) {
        // Materialised: sharp keeps one rotation per pipeline, and `base` already has the EXIF one.
        const before = source;
        const { data: raw, info } = await before()
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const pixels = await rgba(
          sharp(raw, { raw: { width: info.width, height: info.height, channels: 4 } }).rotate(
            degrees,
          ),
          degrees % 180 ? info.height : info.width,
          degrees % 180 ? info.width : info.height,
        );
        source = () => fromPixels(pixels);
        ({ width, height } = pixels);
        turned = true;
      }
    }
  }
  if (spec.enhance) steps.enhance = spec.enhance;
  if (spec.kind === "none" && !steps.crop?.applied && !turned && !spec.enhance) {
    return { data, mediaType, width, height, applied: true, steps };
  }

  const encode = async (w: number, h: number, quality: number) =>
    new Uint8Array(
      await look(source().resize(w, h, { fit: "fill" }), spec.enhance, w, h)
        .jpeg({ quality: Math.round(quality) })
        .toBuffer(),
    );

  if (spec.kind === "app") {
    const encoder: Encoder = async (w, h, quality) =>
      new Blob([await encode(w, h, quality * 100)], { type: ENCODING.type });
    const size = { width, height };
    const result = await encodeLadder(
      encoder,
      planOption(size, "recommended"),
      "recommended",
      planOption(size, "smaller"),
    );
    return {
      data: new Uint8Array(await result.blob.arrayBuffer()),
      mediaType: "image/jpeg",
      width: result.width,
      height: result.height,
      applied: true,
      steps,
    };
  }

  const scale = scaleFor(spec, width, height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return {
    data: await encode(w, h, JPEG_QUALITY),
    mediaType: "image/jpeg",
    width: w,
    height: h,
    applied: true,
    steps,
  };
}

/**
 * Image input tokens, for the dry run. Claude 4.7 and later (all of Haiku, Sonnet and Opus 5.5) are
 * on the high-resolution tier: an image is scaled down to fit a 2576 px long edge and 4784 visual
 * tokens, then costs ceil(w/28) x ceil(h/28)
 * (https://platform.claude.com/docs/en/build-with-claude/vision, checked 2026-11-07).
 * Gemini 3 spends a fixed 1120 tokens per image at the default media resolution
 * (https://ai.google.dev/gemini-api/docs/media-resolution, checked 2026-11-07).
 * Null when the size isn't known (a PDF).
 */
export function imageTokens(provider: string, width: number | null, height: number | null) {
  if (provider === "google") return 1120;
  // Groq docs: each image counts as 2048 input tokens (qwen/qwen3.8-27b).
  if (provider === "groq") return 2048;
  if (width === null || height === null) return null;
  // OpenAI patch models (high detail): 32 px patches, scaled down to a 2048 px side and 2,500
  // patches (https://developers.openai.com/api/docs/guides/images-vision, checked 2026-11-07).
  // The docs give no multiplier for the offered models, so this counts 1 token per patch.
  if (provider === "openai") {
    const patches = (s: number) => Math.ceil((width * s) / 32) * Math.ceil((height * s) / 32);
    let scale = Math.min(1, 2048 / Math.max(width, height));
    while (patches(scale) > 2500) scale *= 0.99;
    return patches(scale);
  }
  const tokens = (s: number) => Math.ceil((width * s) / 28) * Math.ceil((height * s) / 28);
  let scale = Math.min(1, 2576 / Math.max(width, height));
  while (tokens(scale) > 4784) scale *= 0.99;
  return tokens(scale);
}
