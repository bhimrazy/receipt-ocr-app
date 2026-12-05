import { cornerAngles, isConvex, quadArea, type Pixels, type Point, type Quad } from "../geometry";
import { blur, otsu, toSmall, type Grey } from "./channels";
import { components, convexHull, hullCorners, polygonArea, type Component } from "./outline";

/**
 * Finds a receipt's outline in a photo without OpenCV. It downscales to ~256 px and splits
 * five masks: Otsu on luma (the lighter class, and the darker for paper darker than the
 * table), Otsu on a paper channel that sinks coloured surfaces such as wood and skin, and a
 * second Otsu inside each lighter class, which parts paper from a lighter table or a glare
 * patch. Each mask's largest component gives a candidate: convex hull, then the four hull
 * points that span the largest quad. The candidate with the best shape and the strongest
 * weakest side wins. A few milliseconds at this size, so it runs on the main thread.
 *
 * `quad` is the outline, corners normalised to 0..1, or null when nothing is trustworthy.
 * `level` says what a caller may do with it:
 * - `apply`: crop to it, even on a photo nobody reviews.
 * - `suggest`: offer it, but start on the full image (a wrong crop cuts off print).
 * - `none`: no outline.
 */
export type Detection = {
  quad: Quad | null;
  confidence: number;
  level: "apply" | "suggest" | "none";
};

// A 1:5 receipt standing 61% of a 3:4 frame's height covers 10%.
const MIN_COVER = 0.1;
const MAX_COVER = 0.98;
const MIN_ANGLE = 45;
const MAX_ANGLE = 135;
/** Below this the outline is too ragged or too fragmented to trust. */
export const MIN_CONFIDENCE = 0.75;

/*
 * Applying a crop nobody reviews needs evidence that it holds the whole paper. Each rule
 * targets a way the largest-blob detector cuts print:
 * - The blob is darker than its surroundings: a phone, a card reader, a dark block inside
 *   a page. Receipts are light paper.
 * - The blob is small (under 20% of the frame): a light card or screen is as likely.
 * - The blob touches the frame: a wall, a door, screenshot chrome, or paper that runs on.
 * - Part of the blob lies outside the quad: fingers, a second paper, a cut-off corner.
 * - Other foreground of the same tone rivals the blob: it may be the wrong object, or a
 *   dark band across the paper split off part of it.
 * - One side's edge is much weaker than the others, or an edge carries on past a corner:
 *   a shadow or glare boundary across the paper rather than paper against table.
 */
const APPLY_MIN_COVER = 0.2;
/**
 * Furthest the blob may reach outside the quad, in detection pixels (about 2% of the long
 * edge). Blur and the pixel staircase put a clean tilted sheet up to ~3.5 px out.
 */
const APPLY_MAX_OUTSIDE = 5;
const APPLY_MIN_SHARE = 0.97;
/** The weakest side's luma step, absolute (0..255) and against the strongest side's. */
const APPLY_MIN_STEP = 24;
const APPLY_MIN_SIDE_RATIO = 0.6;
/**
 * A side's line continued past either corner may step by at most this share of the side's
 * own step (or APPLY_MIN_STEP). Wood grain beside a clean sheet reaches ~0.25; a shadow cast
 * across paper and table carries on at 0.4 and up.
 */
const APPLY_MAX_RUN_ON = 0.3;

const NONE: Detection = { quad: null, confidence: 0, level: "none" };

/** How far `p` lies outside `q` (clockwise on screen); 0 when inside. */
function outsideBy(q: Quad, p: Point) {
  let worst = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!;
    const b = q[(i + 1) % 4]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    worst = Math.max(worst, ((b.y - a.y) * (p.x - a.x) - (b.x - a.x) * (p.y - a.y)) / len);
  }
  return worst;
}

/**
 * Mean luma `gap` px on the quad's inner side of the line through side `i` of `q`, minus
 * `gap` px on its outer side, for `t` from `t0` to `t1` along it (0 and 1 are its corners).
 * NaN with fewer than `min` samples in the frame.
 */
function lineStep(grey: Grey, q: Quad, i: number, t0: number, t1: number, min = 1, gap = 3) {
  const a = q[i]!;
  const b = q[(i + 1) % 4]!;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  // Clockwise on screen, so (dy, -dx) points out of the quad.
  const nx = (b.y - a.y) / len;
  const ny = -(b.x - a.x) / len;
  const at = (x: number, y: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= grey.width || yi >= grey.height) return null;
    return grey.data[yi * grey.width + xi]!;
  };
  let sum = 0;
  let n = 0;
  for (let t = t0; t <= t1; t += 1 / len) {
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const inside = at(x - nx * gap, y - ny * gap);
    const outside = at(x + nx * gap, y + ny * gap);
    if (inside === null || outside === null) continue;
    sum += inside - outside;
    n++;
  }
  return n >= min ? sum / n : Number.NaN;
}

/**
 * Each side's luma step (inner minus outer, signed so paper against table is positive), NaN
 * where the side runs along the frame. `first` marks the two masks the plain Otsu split gives.
 */
export type Candidate = Detection & { sides: number[]; first: boolean };

/**
 * `polarity` is 1 when the mask holds the lighter class of `grey`, -1 for the darker. The
 * apply rules read `grey`, the channel the mask came from; `sides` always reads luma, so
 * candidates from different channels compare on one scale.
 */
function candidate(
  component: Component,
  foreground: number,
  grey: Grey,
  polarity: 1 | -1,
  luma: Grey,
  first: boolean,
): Candidate | null {
  const { width, height } = grey;
  const points: Point[] = [];
  let spanArea = 0;
  for (const [y, [x0, x1]] of component.rows) {
    // Pixel edges, not centres, so a component touching the frame reaches 0 and 1.
    points.push({ x: x0, y }, { x: x0, y: y + 1 }, { x: x1 + 1, y }, { x: x1 + 1, y: y + 1 });
    spanArea += x1 + 1 - x0;
  }
  const hull = convexHull(points);
  const corners = hullCorners(hull);
  if (!corners) return null;
  const area = quadArea(corners);
  const cover = area / (width * height);
  const angles = cornerAngles(corners);
  // How much of the outline is filled (holes from text are filled per row), how much of the
  // foreground is this one piece, and how close the hull is to four straight sides.
  const fill = Math.min(1, spanArea / Math.max(1, area));
  const share = component.size / Math.max(1, foreground);
  const squareness = Math.min(1, area / Math.max(1, polygonArea(hull)));
  const confidence = Math.min(fill, squareness, share + 0.25);
  const ok =
    cover >= MIN_COVER &&
    cover <= MAX_COVER &&
    isConvex(corners) &&
    angles.every((a) => a >= MIN_ANGLE && a <= MAX_ANGLE) &&
    confidence >= MIN_CONFIDENCE;
  if (!ok) return null;
  const quad = corners.map((p) => ({ x: p.x / width, y: p.y / height })) as Quad;
  const touchesFrame = [...component.rows].some(
    ([y, [x0, x1]]) => x0 === 0 || x1 === width - 1 || y === 0 || y === height - 1,
  );
  const outside = Math.max(...hull.map((p) => outsideBy(corners, p)));
  const shapeHolds =
    polarity === 1 &&
    cover >= APPLY_MIN_COVER &&
    !touchesFrame &&
    outside <= APPLY_MAX_OUTSIDE &&
    share >= APPLY_MIN_SHARE;
  // Only the plain luma split may apply. On the paper channel a coloured header or footer
  // reads as table, with a step strong enough to pass, so the crop would drop it unseen.
  const apply = first && shapeHolds && edgesHold(grey, corners);
  const sides = corners.map((_, i) => polarity * lineStep(luma, corners, i, 0.1, 0.9));
  return { quad, confidence, level: apply ? "apply" : "suggest", sides, first };
}

/**
 * The apply rules on each side's step in `grey`: every side clear, none much weaker than the
 * strongest, and none carrying on past a corner (a boundary across the paper, not its edge).
 */
function edgesHold(grey: Grey, corners: Quad) {
  // Middle 80% of each side: its corners blur both ways.
  const steps = corners.map((_, i) => lineStep(grey, corners, i, 0.1, 0.9));
  const weakest = Math.min(...steps);
  const runsOn = corners.some((_, i) =>
    [lineStep(grey, corners, i, -0.3, -0.08, 4), lineStep(grey, corners, i, 1.08, 1.3, 4)].some(
      (s) => s >= Math.max(APPLY_MIN_STEP, APPLY_MAX_RUN_ON * steps[i]!),
    ),
  );
  return (
    weakest >= APPLY_MIN_STEP && weakest >= APPLY_MIN_SIDE_RATIO * Math.max(...steps) && !runsOn
  );
}

/** Scratch buffers shared by the five masks. */
type Work = { mask: Uint8Array; label: Int32Array; stack: Int32Array };

/**
 * The candidate from the largest component of `grey` split at `threshold`. With `floor`, the
 * mask first grows by one pixel into values above `floor` (see `grow`).
 */
function fromMask(
  grey: Grey,
  threshold: number,
  polarity: 1 | -1,
  luma: Grey,
  work: Work,
  first: boolean,
  floor?: number,
): Candidate | null {
  const { mask } = work;
  const light = polarity === 1;
  for (let i = 0; i < mask.length; i++) mask[i] = grey.data[i]! > threshold === light ? 1 : 0;
  if (floor !== undefined) grow(mask, grey, floor);
  const { list, foreground } = components(mask, grey.width, grey.height, 1, work.label, work.stack);
  return list[0] ? candidate(list[0], foreground, grey, polarity, luma, first) : null;
}

/**
 * Adds to `mask` each pixel above `floor` beside it. A threshold above the edge's midpoint
 * leaves the paper's blurred rim out; one pass puts it back without reaching far into a
 * lighter patch that only the higher threshold split off.
 */
export function grow(mask: Uint8Array, grey: Grey, floor: number) {
  const { width, data } = grey;
  const add: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] || data[i]! <= floor) continue;
    const x = i % width;
    if (
      (x > 0 && mask[i - 1]) ||
      (x < width - 1 && mask[i + 1]) ||
      (i >= width && mask[i - width]) ||
      (i < mask.length - width && mask[i + width])
    )
      add.push(i);
  }
  for (const i of add) mask[i] = 1;
}

/** In order: luma light, luma dark, paper light, luma second split, paper second split. */
function detectCandidates(src: Pixels): (Candidate | null)[] {
  const small = toSmall(src);
  const luma = blur(small.luma);
  const paper = blur(small.paper);
  const t = otsu(luma.data);
  const tp = otsu(paper.data);
  const n = luma.data.length;
  const work: Work = {
    mask: new Uint8Array(n),
    label: new Int32Array(n),
    stack: new Int32Array(n),
  };
  return [
    fromMask(luma, t, 1, luma, work, true),
    fromMask(luma, t, -1, luma, work, true),
    fromMask(paper, tp, 1, luma, work, false),
    fromMask(luma, otsu(luma.data, t), 1, luma, work, false, t),
    fromMask(paper, otsu(paper.data, tp), 1, luma, work, false, tp),
  ];
}

/** Luma step (0..255) at which a side counts as fully clear in the ranking. */
const CLEAR_STEP = 60;
/** Weight of the weakest side against confidence (0.75..1) in the ranking. */
const EDGE_WEIGHT = 0.5;

/**
 * Ranks a candidate by confidence plus how clear its weakest side is. A side along the frame
 * counts as 0: a quad whose sides are mostly frame (a lit table corner) has nothing to show.
 */
export function rank(c: Candidate) {
  const weakest = Math.min(...c.sides.map((s) => (Number.isFinite(s) ? s : 0)));
  return c.confidence + EDGE_WEIGHT * Math.min(1, Math.max(0, weakest) / CLEAR_STEP);
}

/**
 * The plain split's candidates stand as before. The others must show a step on at least two
 * sides and no reversed side: a second split also finds light bars and panels in
 * screenshots, and pieces of a sheet under a hand.
 */
export function admissible(c: Candidate) {
  if (c.first) return true;
  const measured = c.sides.filter((s) => Number.isFinite(s));
  return measured.length >= 2 && Math.min(...measured) >= 0;
}

/** Largest corner distance between two quads, as a share of the frame. */
function cornerGap(a: Quad, b: Quad) {
  return Math.max(...a.map((p, i) => Math.hypot(p.x - b[i]!.x, p.y - b[i]!.y)));
}

/** Corners within this share of the frame count as the same outline. */
const SAME_OUTLINE = 0.02;

export function detectQuad(src: Pixels): Detection {
  const found = detectCandidates(src).filter((c): c is Candidate => c !== null);
  let best: Candidate | null = null;
  for (const c of found) if (admissible(c) && (!best || rank(c) > rank(best))) best = c;
  if (!best) return NONE;
  // A winner from another mask still applies when the plain split's applying outline agrees.
  const backed = found.find(
    (c) => c.level === "apply" && cornerGap(c.quad!, best.quad!) <= SAME_OUTLINE,
  );
  const pick = backed ?? best;
  return { quad: pick.quad, confidence: pick.confidence, level: pick.level };
}
