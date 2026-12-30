import { imageSize } from "@receipt-ocr/ai/image-size";
import { PHOTO_CHECK_VERSION, PHOTO_ISSUES } from "@receipt-ocr/vision";
import {
  CROP_DETECTORS,
  CROP_FALLBACKS,
  CROP_STARTS,
  CROP_OUTCOMES,
  CROP_SOURCES,
  DETECTION_LEVELS,
} from "./capture/crop-outcome";
import { FILTERS } from "./capture/filters";
import { UPRIGHT_DECISIONS } from "./capture/upright";
import { ENCODING } from "./upload-encoding";
import { SIZE_IDS, type SizeId, type UploadInfo } from "./upload-prep";

/**
 * The encoding facts an upload carries for its wide event, so real bytes per pixel can be read
 * from production (Safari's encoder is the unknown). None of them can carry content: each is
 * checked against our own vocabulary, and anything else is dropped.
 */
const FIELDS = {
  size: "size_choice",
  quality: "encode_quality",
  attempts: "encode_attempts",
  filter: "encode_filter",
  rescued: "encode_rescued",
  cropOutcome: "crop_outcome",
  cropLevel: "crop_level",
  cropSeen: "crop_seen",
  cropSource: "crop_source",
  cropStart: "crop_start",
  cropDetector: "crop_detector",
  cropFallback: "crop_fallback",
  pcVersion: "pc_version",
  pcIssues: "pc_issues",
  pcSharpness: "pc_sharpness",
  pcLaplacian: "pc_laplacian",
  pcP95: "pc_p95",
  pcP5: "pc_p5",
  pcGlare: "pc_glare",
  pcRetaken: "pc_retaken",
  pcMs: "pc_ms",
  upDecision: "up_decision",
  upTurn: "up_turn",
  upChanged: "up_changed",
  upMs: "up_ms",
} as const;

/** Puts `info` on an upload form. */
export function setUploadInfo(form: FormData, info: UploadInfo | undefined) {
  if (!info) return;
  if (info.size) form.set(FIELDS.size, info.size);
  form.set(FIELDS.quality, String(info.quality));
  form.set(FIELDS.attempts, String(info.attempts));
  if (info.filter) form.set(FIELDS.filter, info.filter);
  form.set(FIELDS.rescued, info.rescued ? "1" : "0");
  if (info.crop) {
    form.set(FIELDS.cropOutcome, info.crop.outcome);
    form.set(FIELDS.cropLevel, info.crop.level);
    form.set(FIELDS.cropSeen, info.crop.seen ? "1" : "0");
    if (info.crop.source) form.set(FIELDS.cropSource, info.crop.source);
    form.set(FIELDS.cropStart, info.crop.start);
    if (info.crop.detector) form.set(FIELDS.cropDetector, info.crop.detector);
    if (info.crop.fallback) form.set(FIELDS.cropFallback, info.crop.fallback);
  }
  const check = info.photoCheck;
  if (check) {
    form.set(FIELDS.pcVersion, check.version);
    form.set(FIELDS.pcIssues, check.issues.join(","));
    form.set(FIELDS.pcSharpness, String(check.sharpness));
    form.set(FIELDS.pcLaplacian, String(check.laplacian));
    form.set(FIELDS.pcP95, String(check.p95));
    form.set(FIELDS.pcP5, String(check.p5));
    form.set(FIELDS.pcGlare, String(check.glare));
    form.set(FIELDS.pcRetaken, check.retaken ? "1" : "0");
    form.set(FIELDS.pcMs, String(check.ms));
  }
  const up = info.upright;
  if (up) {
    form.set(FIELDS.upDecision, up.decision);
    form.set(FIELDS.upTurn, String(up.turn));
    form.set(FIELDS.upChanged, up.changed ? "1" : "0");
    if (up.ms !== undefined) form.set(FIELDS.upMs, String(up.ms));
  }
}

const QUALITIES = new Set<number>([...ENCODING.qualities, ENCODING.rescueQuality]);
const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined =>
  typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;

/** A number from the form within `[min, max]`, else undefined (an empty field is not zero). */
function inRange(value: FormDataEntryValue | null, min: number, max: number, integer = false) {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n))
    ? n
    : undefined;
}

/**
 * The photo check, if it names the version this server knows and carries the three numbers that
 * make it useful (sharpness, p95, p5): unknown issue tokens are dropped, and each other number is
 * kept only inside its range.
 */
function readPhotoCheck(form: FormData) {
  if (form.get(FIELDS.pcVersion) !== PHOTO_CHECK_VERSION) return undefined;
  const raw = form.get(FIELDS.pcIssues);
  const named = typeof raw === "string" ? raw.split(",") : [];
  const issues = PHOTO_ISSUES.filter((issue) => named.includes(issue));
  const sharpness = inRange(form.get(FIELDS.pcSharpness), 0, 1000);
  const laplacian = inRange(form.get(FIELDS.pcLaplacian), 0, 10_000_000, true);
  const p95 = inRange(form.get(FIELDS.pcP95), 0, 255, true);
  const p5 = inRange(form.get(FIELDS.pcP5), 0, 255, true);
  const glare = inRange(form.get(FIELDS.pcGlare), 0, 1);
  const ms = inRange(form.get(FIELDS.pcMs), 0, 10_000, true);
  const retaken = form.get(FIELDS.pcRetaken);
  if (sharpness === undefined || p95 === undefined || p5 === undefined) return undefined;
  return {
    version: PHOTO_CHECK_VERSION,
    issues,
    sharpness,
    ...(laplacian !== undefined ? { laplacian } : {}),
    p95,
    p5,
    ...(glare !== undefined ? { glare } : {}),
    ...(retaken === "1" || retaken === "0" ? { retaken: retaken === "1" } : {}),
    ...(ms !== undefined ? { ms } : {}),
  };
}

const TURNS = new Set([0, 90, 180, 270]);

/** The upright check, if its decision is one of ours and its turn a quarter turn. */
function readUpright(form: FormData) {
  const decision = oneOf(UPRIGHT_DECISIONS, form.get(FIELDS.upDecision));
  const raw = form.get(FIELDS.upTurn);
  const turn = typeof raw === "string" && raw !== "" ? Number(raw) : NaN;
  const changed = form.get(FIELDS.upChanged);
  if (!decision || !TURNS.has(turn) || (changed !== "1" && changed !== "0")) return undefined;
  const ms = inRange(form.get(FIELDS.upMs), 0, 60_000, true);
  return { decision, turn, changed: changed === "1", ...(ms !== undefined ? { ms } : {}) };
}

/** What the server accepts back from a form: only known ids and the ladder's own numbers. */
export function readUploadInfo(form: FormData): {
  size_choice?: SizeId;
  encode?: { quality?: number; attempts?: number; filter?: string; rescued?: boolean };
  crop?: {
    outcome: string;
    level: string;
    seen: boolean;
    source?: string;
    start?: string;
    detector?: string;
    fallback?: string;
  };
  photo_check?: NonNullable<ReturnType<typeof readPhotoCheck>>;
  upright?: NonNullable<ReturnType<typeof readUpright>>;
} {
  const quality = Number(form.get(FIELDS.quality));
  const attempts = Number(form.get(FIELDS.attempts));
  const rescued = form.get(FIELDS.rescued);
  const encode = {
    ...(QUALITIES.has(quality) ? { quality } : {}),
    ...(Number.isInteger(attempts) && attempts >= 1 && attempts <= 8 ? { attempts } : {}),
    ...(oneOf(FILTERS, form.get(FIELDS.filter))
      ? { filter: form.get(FIELDS.filter) as string }
      : {}),
    ...(rescued === "1" || rescued === "0" ? { rescued: rescued === "1" } : {}),
  };
  const size = oneOf(SIZE_IDS, form.get(FIELDS.size));
  const outcome = oneOf(CROP_OUTCOMES, form.get(FIELDS.cropOutcome));
  const level = oneOf(DETECTION_LEVELS, form.get(FIELDS.cropLevel));
  const seen = form.get(FIELDS.cropSeen);
  const source = oneOf(CROP_SOURCES, form.get(FIELDS.cropSource));
  const start = oneOf(CROP_STARTS, form.get(FIELDS.cropStart));
  const detector = oneOf(CROP_DETECTORS, form.get(FIELDS.cropDetector));
  const fallback = oneOf(CROP_FALLBACKS, form.get(FIELDS.cropFallback));
  const photoCheck = readPhotoCheck(form);
  const upright = readUpright(form);
  return {
    ...(size ? { size_choice: size } : {}),
    ...(Object.keys(encode).length > 0 ? { encode } : {}),
    ...(outcome && level && (seen === "1" || seen === "0")
      ? {
          crop: {
            outcome,
            level,
            seen: seen === "1",
            ...(source ? { source } : {}),
            ...(start ? { start } : {}),
            ...(detector ? { detector } : {}),
            ...(fallback ? { fallback } : {}),
          },
        }
      : {}),
    ...(photoCheck ? { photo_check: photoCheck } : {}),
    ...(upright ? { upright } : {}),
  };
}

/** Pixel size and bytes per pixel, from the uploaded bytes' header (not from the client). */
export function imageFields(body: Uint8Array) {
  const size = imageSize(body);
  if (!size || size.width === 0 || size.height === 0) return {};
  return {
    width: size.width,
    height: size.height,
    bytes_per_pixel: Math.round((body.byteLength / (size.width * size.height)) * 1000) / 1000,
  };
}
