import type { Pixels, Point, Quad } from "@receipt-ocr/vision";
import type { ModelDescriptor } from "./models";
import type { Engine } from "./pipeline";
import { cropLine, rotateCcw } from "./post/crop";
import type { CtcDecoder, DecodedLine } from "./post/ctc";
import { detectBoxes } from "./post/db";
import { resizeBilinear } from "./post/resize";
import { detectorSize, toPlanar } from "./post/tensor";

/** A clockwise turn, in degrees, that makes the page upright. */
export type Turn = 0 | 90 | 180 | 270;

/**
 * Why a page was left as it is: too few printed lines, lines that run every which way or close
 * to diagonal, or lines the recogniser could not read either way round (another script, blur).
 */
export type UnsureReason = "few-lines" | "no-axis" | "unread";

export type UprightResult =
  | { sure: true; turn: Turn; read: number; votes: Votes; ms: number }
  | { sure: false; turn: 0; reason: UnsureReason; read: number; votes: Votes; ms: number };

type Votes = { forward: number; flipped: number };

export const UPRIGHT_RULES = {
  /** The detector sees the page with its long side at most this. */
  maxSide: 960,
  /** A box at least this many times longer than high is a line; shorter ones have no clear direction. */
  minElongation: 2.5,
  minLines: 3,
  /**
   * How well the lines agree on one direction: the length-weighted resultant of their doubled
   * angles, 1 when all are parallel.
   */
  minAgreement: 0.7,
  /** Lines within this many degrees of the page's direction are read. */
  lineTolerance: 15,
  /** A direction within this many degrees of a diagonal has no nearest quarter turn. */
  diagonalBand: 15,
  /** Lines read both ways round, longest first. */
  maxReads: 10,
  /**
   * A line votes only when its better reading scores this much and beats the other by `margin`.
   * The score is the mean of the mean and the lowest character confidence: text upside down
   * still reads at a mean near 0.85, but its weakest character is far less sure.
   */
  minConf: 0.7,
  margin: 0.2,
  minChars: 3,
  /** Votes needed to decide; reading stops early once this many agree with none against. */
  sureVotes: 3,
  /** Votes against allowed, as a share of the votes for. */
  maxDissent: 0,
} as const;

export type UprightRules = typeof UPRIGHT_RULES;

/** Half a turn. */
export function rotate180(src: Pixels): Pixels {
  const { data, width, height } = src;
  const out = new Uint8ClampedArray(data.length);
  const n = width * height;
  for (let i = 0; i < n; i++) out.set(data.subarray(i * 4, i * 4 + 4), (n - 1 - i) * 4);
  return { data: out, width, height };
}

const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: Point) => Math.hypot(v.x, v.y);

/** A text box as a centre, a unit vector along its long side, and its length and height. */
export type Line = { centre: Point; dir: Point; length: number; height: number };

/** Boxes long and thin enough to be printed lines. */
export function lineShapes(quads: Quad[], minElongation: number): Line[] {
  const lines: Line[] = [];
  for (const q of quads) {
    const a = sub(q[1], q[0]);
    const b = sub(q[3], q[0]);
    const [long, short] = len(a) >= len(b) ? [a, b] : [b, a];
    const length = len(long);
    const height = len(short);
    if (height < 1e-6 || length / height < minElongation) continue;
    const centre = {
      x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4,
      y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4,
    };
    lines.push({ centre, dir: { x: long.x / length, y: long.y / length }, length, height });
  }
  return lines;
}

/**
 * The direction most of the line length runs in, in degrees from -90 (exclusive) to 90, with 0
 * across the page and 90 down it (y grows downwards); null when the lines don't agree. Angles of
 * lines are axial (a line has no front yet), so they are averaged doubled.
 */
export function pageDirection(lines: Line[], minAgreement: number): number | null {
  let c = 0;
  let s = 0;
  let total = 0;
  for (const { dir, length } of lines) {
    const angle = 2 * Math.atan2(dir.y, dir.x);
    c += length * Math.cos(angle);
    s += length * Math.sin(angle);
    total += length;
  }
  if (total === 0 || Math.hypot(c, s) / total < minAgreement) return null;
  const degrees = (Math.atan2(s, c) * 90) / Math.PI;
  return degrees <= -90 ? degrees + 180 : degrees;
}

/** Degrees between two axial directions, 0 to 90. */
export function axialGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 180;
  return Math.min(d, 180 - d);
}

/**
 * The line's box with its corners ordered so that it reads along `along` (a unit vector): start
 * top, end top, end bottom, start bottom, with "top" to the left of the reading direction.
 */
export function readingQuad(line: Line, along: Point): Quad {
  const sign = line.dir.x * along.x + line.dir.y * along.y >= 0 ? 1 : -1;
  const d = { x: line.dir.x * sign, y: line.dir.y * sign };
  const up = { x: d.y, y: -d.x };
  const l = line.length / 2;
  const h = line.height / 2;
  const at = (a: number, b: number) => ({
    x: line.centre.x + d.x * a + up.x * b,
    y: line.centre.y + d.y * a + up.y * b,
  });
  return [at(-l, h), at(l, h), at(l, -h), at(-l, -h)];
}

/**
 * The quarter turn that makes text reading at `degrees` (from across the page, clockwise) read
 * across, or null when the text is close to diagonal.
 */
export function turnFor(degrees: number, diagonalBand: number): Turn | null {
  const fix = (((-degrees % 360) + 360) % 360) as number;
  const turn = Math.round(fix / 90) * 90;
  if (Math.abs(fix - turn) > 45 - diagonalBand) return null;
  return (turn % 360) as Turn;
}

/** One vote from a line read forward and flipped, or null when neither reading is clear. */
export function lineVote(
  forward: DecodedLine,
  flipped: DecodedLine,
  rules: Pick<UprightRules, "minConf" | "margin" | "minChars"> = UPRIGHT_RULES,
): "forward" | "flipped" | null {
  const score = (r: { conf: number; minConf: number }) => (r.conf + r.minConf) / 2;
  const [best, other, side] =
    score(forward) >= score(flipped)
      ? [forward, flipped, "forward" as const]
      : [flipped, forward, "flipped" as const];
  if (score(best) < rules.minConf || score(best) - score(other) < rules.margin) return null;
  if (best.text.replace(/\s/g, "").length < rules.minChars) return null;
  return side;
}

type Pass = { turn: Turn | null; reason?: UnsureReason; read: number; votes: Votes };

/** One look at the page as it is: the turn it needs, or null and why not. */
async function onePass(
  page: Pixels,
  model: ModelDescriptor,
  decoder: CtcDecoder,
  engine: Engine,
  rules: UprightRules,
  trace?: (event: Record<string, unknown>) => void,
): Promise<Pass> {
  const votes = { forward: 0, flipped: 0 };
  let read = 0;
  const size = detectorSize(page.width, page.height, { ...model.det, maxSide: rules.maxSide });
  const input = toPlanar(resizeBilinear(page, size.width, size.height), model.input);
  const prob = await engine.detect(input, size.width, size.height);
  const sx = page.width / size.width;
  const sy = page.height / size.height;
  const quads = detectBoxes({ data: prob, ...size }, model.det).map(
    ({ quad }) => quad.map((p) => ({ x: p.x * sx, y: p.y * sy })) as Quad,
  );
  const lines = lineShapes(quads, rules.minElongation);
  if (lines.length < rules.minLines) return { turn: null, reason: "few-lines", read, votes };
  const direction = pageDirection(lines, rules.minAgreement);
  trace?.({ boxes: quads.length, lines: lines.length, direction });
  if (direction === null || turnFor(direction, rules.diagonalBand) === null) {
    return { turn: null, reason: "no-axis", read, votes };
  }
  const radians = (direction * Math.PI) / 180;
  const along = { x: Math.cos(radians), y: Math.sin(radians) };

  const recognise = async (crop: Pixels) => {
    const padded = Math.ceil(crop.width / 8) * 8;
    const out = await engine.recognise(toPlanar(crop, model.input, padded), padded, crop.height);
    return decoder.decode(out.probs, out.steps);
  };
  const candidates = lines
    .filter((line) => {
      const angle = (Math.atan2(line.dir.y, line.dir.x) * 180) / Math.PI;
      return axialGap(angle, direction) <= rules.lineTolerance;
    })
    .sort((a, b) => b.length - a.length)
    .slice(0, rules.maxReads);
  for (const line of candidates) {
    const crop = cropLine(page, readingQuad(line, along), model.rec.height);
    if (!crop || crop.width < crop.height * 2) continue;
    read++;
    const forward = await recognise(crop);
    const flipped = await recognise(rotate180(crop));
    const vote = lineVote(forward, flipped, rules);
    trace?.({ forward, flipped, vote });
    if (vote) votes[vote]++;
    if (Math.max(votes.forward, votes.flipped) >= rules.sureVotes) {
      if (Math.min(votes.forward, votes.flipped) === 0) break;
    }
  }
  const lead = Math.max(votes.forward, votes.flipped);
  if (lead < rules.sureVotes || Math.min(votes.forward, votes.flipped) > lead * rules.maxDissent) {
    return { turn: null, reason: "unread", read, votes };
  }
  const reading = votes.forward > votes.flipped ? direction : direction + 180;
  return { turn: turnFor(reading, rules.diagonalBand)!, read, votes };
}

/**
 * Which way up the page is, from its printed lines. The detector's boxes give the direction the
 * lines run in; the recogniser then reads the longest lines both ways round, and the reading it
 * is clearly surer of says which end is the top. Sure only when enough lines agree and none
 * disagree; otherwise the turn is 0 and the page stays as it is. The recogniser knows Latin
 * script only, so lines in other scripts (Devanagari, Chinese) read badly both ways round and
 * cast no vote.
 *
 * The detector finds text running down the page less well than text running across it (it
 * breaks into pieces), so a page that gave no vote at all is looked at once more, a quarter turn
 * counter-clockwise.
 */
export async function detectUpright(
  page: Pixels,
  model: ModelDescriptor,
  decoder: CtcDecoder,
  engine: Engine,
  rules: UprightRules = UPRIGHT_RULES,
  trace?: (event: Record<string, unknown>) => void,
): Promise<UprightResult> {
  const t0 = performance.now();
  let pass = await onePass(page, model, decoder, engine, rules, trace);
  let before: Turn = 0;
  if (pass.turn === null && pass.votes.forward + pass.votes.flipped === 0) {
    const first = pass;
    pass = await onePass(rotateCcw(page), model, decoder, engine, rules, trace);
    pass.read += first.read;
    before = 270;
  }
  const ms = performance.now() - t0;
  if (pass.turn === null) {
    return { sure: false, turn: 0, reason: pass.reason!, read: pass.read, votes: pass.votes, ms };
  }
  const turn = ((before + pass.turn) % 360) as Turn;
  return { sure: true, turn, read: pass.read, votes: pass.votes, ms };
}
