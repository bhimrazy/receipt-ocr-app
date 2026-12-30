# packages/vision

Pure image code for capture: quad geometry, the perspective warp, the receipt-edge detector and the photo check; and
pure receipt maths over OCR lines: amount parsing and the receipt layout segmenter. It has no
dependencies and its `tsconfig.json` leaves out the DOM and Node libraries, so the same code runs in the browser, a
worker, Node and Bun. The web app keeps the camera, canvas and DOM work and the crop editor's edge handles
([`apps/web/lib/capture`](../../apps/web/lib/capture)) and imports the maths from here.

## Public API

All from `@receipt-ocr/vision` ([`src/index.ts`](../../packages/vision/src/index.ts)):

| Export                                                             | Does                                                                                                                                                                         |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Point`, `Quad`, `Pixels`, `Homography`                            | Types. A `Quad` is top-left, top-right, bottom-right, bottom-left; `Pixels` is RGBA like `ImageData`                                                                         |
| `isConvex`, `quadArea`, `cornerAngles`, `growQuad`                 | Quad checks, and a quad grown about its middle inside the frame                                                                                                              |
| `homography`, `applyHomography`                                    | The projective transform between two quads; null for a folded or flat one                                                                                                    |
| `convexHull`, `minAreaRect`, `rectCorners`                         | Hull of a point set, its smallest rotated rectangle (rotating calipers), and that rectangle's corners; used by [ocr-local](ocr-local.md)                                     |
| `straightenedSize`, `warpQuad`                                     | Output size within a pixel budget, and the bilinear warp of a quad into a rectangle                                                                                          |
| `detectQuad(pixels)` → `Detection`                                 | The receipt outline, normalised to 0..1, with a confidence and a level: `apply`, `suggest` or `none`                                                                         |
| `gateDetections(classical, model)` → `GatedDetection`              | Combines a corner model's answer with `detectQuad`'s: the model's quad is the outline, `apply` only when the two agree at IoU `AGREE_IOU` (0.9), with the `CROP_MARGIN` (2%) |
| `quadFromCorners(xy)`, `ModelCorners`, `Detector`                  | Eight model outputs to a quad in this package's order (top-left first, clockwise, clamped to the frame); the model's answer; `model` or `classical`                          |
| `createStabiliser({ width, height })`, `interpolate`               | Per-check detections to one steady outline (time-based EMA, IoU match, jump and hide delays, hysteresis on `sure`); the per-frame ease toward it                             |
| `DETECT_EDGE`                                                      | Long edge (256 px) the detector works at, so callers can hand it an already reduced frame                                                                                    |
| `checkPhoto(rgb, quad, level)` → `PhotoCheck`                      | On-device photo check: `blurry`, `dark`, `glare`, `overexposed` (and `no_outline` on request) with the measures behind them                                                  |
| `PHOTO_CHECK_VERSION`, `PHOTO_THRESHOLDS`                          | Version of the algorithms and thresholds, bumped when either changes so telemetry compares like with like                                                                    |
| `toLuma`, `toRgba`, `quadMask`, `sharpness`, `exposure`, `glare`   | The parts of the check, each pure and tested alone                                                                                                                           |
| `segmentReceipt(lines, { threeDecimal })` → `ReceiptSegments`      | Header, items, totals and footer as line indices, each line's block, and the items block read as `ItemRow`s (name, lines, amount)                                            |
| `LayoutLine`, `ReceiptBlock`, `RECEIPT_BLOCKS`, `ItemRow`          | Types. A `LayoutLine` is `{ text, box }`, structurally an OCR line from [ocr-local](ocr-local.md)                                                                            |
| `amountsIn`, `normaliseAmount`, `isThreeDecimal`, `CURRENCY_CODES` | Printed amounts as plain decimal strings (`22800.00`): thousands, lakhs, decimal commas, three-decimal currencies                                                            |
| `toMilli`, `fromMilli`                                             | Decimal strings to and from thousandths, so sums of amounts are exact                                                                                                        |

## Key modules

| File                                                                       | Holds                                                                                                                                                                         |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`geometry.ts`](../../packages/vision/src/geometry.ts)                     | Points, quads, homography, warp                                                                                                                                               |
| [`detect/channels.ts`](../../packages/vision/src/detect/channels.ts)       | Area-averaged luma and a paper channel (luma minus twice chroma) at 256 px, 3x3 blur, Otsu threshold (optionally above a floor, for a second split)                           |
| [`detect/outline.ts`](../../packages/vision/src/detect/outline.ts)         | Largest connected components, convex hull, the four hull corners of the quad                                                                                                  |
| [`detect/gate.ts`](../../packages/vision/src/detect/gate.ts)               | The agreement gate between a learned corner model and `detectQuad`, and the corner ordering for model outputs                                                                 |
| [`detect/detect-quad.ts`](../../packages/vision/src/detect/detect-quad.ts) | Five masks, scoring a candidate (cover, angles, fill, share), ranking by confidence plus the weakest side's luma step, and the `apply` evidence rules (plain luma split only) |
| [`layout/amount.ts`](../../packages/vision/src/layout/amount.ts)           | Amount parsing, shared by the segmenter and the receipt-to-csv guess, CSV and view                                                                                            |
| [`layout/rows.ts`](../../packages/vision/src/layout/rows.ts)               | Levelling, the price column fit and grouping lines into rows                                                                                                                  |
| [`layout/segment.ts`](../../packages/vision/src/layout/segment.ts)         | The block cuts and the item rows                                                                                                                                              |
| [`quality/`](../../packages/vision/src/quality)                            | The photo check: area-averaged copy at 1024 px, a mask of the receipt shrunk 4%, p80 tile Laplacian variance (normalised by print contrast), luma percentiles and glare blobs |

## Data flow

```mermaid
flowchart LR
  px[Pixels RGBA] --> luma[luma at 256 px + blur]
  px --> paper[paper channel: luma minus 2x chroma, + blur]
  luma --> otsu[Otsu threshold]
  otsu --> light[lighter mask]
  otsu --> dark[darker mask]
  otsu --> light2[second split inside the lighter class]
  paper --> potsu[Otsu threshold]
  potsu --> plight[lighter mask]
  potsu --> plight2[second split inside the lighter class]
  light --> cand[largest component per mask, hull, four corners, score]
  dark --> cand
  light2 --> cand
  plight --> cand
  plight2 --> cand
  cand --> rank[rank: confidence + weakest side's luma step]
  rank --> det[Detection: quad, confidence, level]
```

The camera sheet runs `detectQuad` in a worker (`apps/web/lib/capture/outline.worker.ts`), and the same worker runs
the DocCornerNet corner model from [ocr-local](ocr-local.md#corner-model) once it has loaded. The page passes both
answers through `gateDetections` and steadies the result with `createStabiliser`. The review sheet does the same for
a still photo: `detectQuad` on the page (`apps/web/lib/capture/render.ts`), the model's corners from the worker, then
the gate. The crop is then warped with `warpQuad` before the filters run.

### The corner model gate

```mermaid
flowchart LR
  frame[frame or photo] --> v2[detectQuad at 256 px]
  frame --> sq["224 x 224 stretched copy (in the camera, of the same 256 px frame)"] --> m[DocCornerNet LEAN, worker]
  m --> ok{model loaded, score 0.5 or more, convex, 5% of frame or more?}
  ok -- no model --> c[detectQuad's outline and level, as before]
  ok -- "unusable, or no answer once loaded" --> none[no outline: the steady outline holds for its miss grace, then fades]
  ok -- yes --> agree{IoU with detectQuad's quad at least 0.9?}
  v2 --> agree
  agree -- yes --> apply[model's quad, apply]
  agree -- no --> suggest[model's quad, suggest]
  c --> grow[each side moved out 2%, inside the frame]
  apply --> grow
  suggest --> grow
```

The model finds the paper far more often than `detectQuad` (on 364 real photos, bad outlines under IoU 0.7 fell from
90 to 29), but its own score only says a document is present (above 0.999 on 356 of 364 photos, wrong ones
included). Agreement does say the corners are right: at 0.9, 42% of those photos pass, 92% of them within IoU 0.9 of
the hand-drawn paper and none under 0.7. Once the model is loaded, the outline only ever comes from it: when it is
unsure (score under 0.5, a bad quad, or no answer) there is no outline, never `detectQuad`'s, which on a blurred
hand-held frame is a huge quad over the hand and the background. `detectQuad` still feeds the agreement. The threshold and its
evidence are in the [plan](../plans/2026-12-06-learned-corner-model.md); `bun run bench:corners` re-scores it. Its `model` and
`--sweep` lines score the edges as found, like these figures; its `gate` line scores the crop with the margin below.

**Crop margin.** Both detectors draw slightly inside the paper, which cut characters at its edge. So the gate moves each
side of the outline out by about 2% of the receipt's size (`CROP_MARGIN`, `growQuad`), limited to the frame. Where that
would fold the outline or make it the whole photo, the edges stay as found. It happens only
here, after the agreement is measured on the edges as found: the camera's outline, the crop frame and Auto crop all use
this quad, so the crop is what was drawn and the margin is never added twice. Corners a user moves stay where they put
them. Photos of the four labelled sets where the model's outline is usable (IoU 0.7 or more, 410 of 440), from
`bun run bench:corners --margins`:

| Margin | Lose any receipt area (over 0.1%) | Over 1% | Over 3% | Background in the crop, by set |
| ------ | --------------------------------- | ------- | ------- | ------------------------------ |
| 0%     | 404                               | 347     | 184     | 0.3% to 2.3%                   |
| 1%     | 268                               | 178     | 122     | 0.7% to 4.5%                   |
| 1.5%   | 213                               | 141     | 104     | 1.1% to 5.9%                   |
| **2%** | **168**                           | **129** | **94**  | **1.6% to 7.0%**               |
| 3%     | 144                               | 112     | 79      | 2.7% to 9.7%                   |

Without the model (a desktop, or Save-Data) the outline is `detectQuad`'s, usable on 300 of the 440. The same benchmark
gives 264 of those that lose receipt area at 0%, 199 at 1%, 175 at 1.5%, **155 at 2%** and 128 at 3%, with 2.8% to 9.4%
background at 2%.

Past 2% each step saves fewer photos and adds as much background. What is left is mostly outlines with a corner or side
in the wrong place, which no small margin fixes. `/receipt-to-csv` doesn't crop: it reads the whole photo.

Enhance takes its black point and paper colour from the picture without 4% on each side, or a dark strip of table would
set the black point and leave the print grey.

### Photo check

`checkPhoto` reads the crop box at up to 1024 px on its long edge, inside the receipt's quad shrunk by 4% so the
paper's edge and the table don't count (with the crop margin, that is about 2% inside the edges found). Sharpness is the p80 of 32 px tile Laplacian variances divided by the squared
print contrast (so faded print in focus is not blur). Darkness is the paper's tone (luma p95), glare is the largest
near-white, low-chroma blob brighter than the paper's median, and overexposure is clipped paper with little contrast.
The thresholds are conservative starting values, not yet calibrated on real photos: a missed bad photo costs less
than a warning on a good one. The review sheet runs it on each photo it opens, and again after a crop or turn settles,
after the first paint (a photo never opened is not checked); it only warns and never blocks an upload. `blurry`
is measured and sent as telemetry but not shown (`PHOTO_WARNINGS`) until its threshold is calibrated: on the real
bench receipts it warned on legible ones. Glare needs a blob that has lost its print, and washed-out needs the print
to have gone too.

```mermaid
flowchart LR
  box[Crop box, at most 2048 px] --> small[Area-average to 1024 px]
  small --> mask[Quad mask, shrunk 4%]
  mask --> sharp[Sharpness: tile Laplacian p80]
  mask --> exp[Exposure: luma p5 p50 p95]
  mask --> gl[Glare: bright low-chroma blobs]
  sharp --> issues[Issues, worst first]
  exp --> issues
  gl --> issues
```

### Receipt layout

`segmentReceipt` splits OCR lines into header, items, totals and footer with no model: it is geometry and a few
label words over the line boxes the on-device OCR already returns, and it runs in about 0.04 ms a receipt. The method
and its first scores are in the [layout research note](../research/2026-12-05-receipt-layout-analysis.md).

```mermaid
flowchart LR
  lines[OCR lines: text + box] --> level[Level by the median top-edge angle of wide lines]
  level --> cand[Candidates: lines that end in their amount, no bare whole number above the first decimal one]
  cand --> col[Price column: right-most cluster of right edges, least-squares line against y, refitted twice]
  col --> rows[Rows: cluster by centre within 0.4 pitch, each price to its nearest row]
  rows --> cuts[Cuts: first item price, first totals label or labelled running sum, final total, first row after it with no amount]
  cuts --> blocks[header, items, totals, footer]
  cuts --> items[Item rows: discount folded, wrapped product joined, wrapped name continued]
```

- Candidates are lines that end in their amount, after trailing marks and currency words (`4,50 €`, `TOTAL Rs`).
  When any candidate prints decimals or grouped thousands, a bare whole number above the first such line (`Order 55`,
  a postcode) is not one; one beside or below it stays, as a price whose decimal point the OCR lost. A unit after a
  number (`Milk 1L`) is not an amount, and ids of seven or more bare digits are not either.
- The price column is seeded from the right-most cluster of right edges holding at least 40% as many lines as the
  biggest, so a quantity or unit-price column does not win. A line through the seed against y is fitted by least
  squares and refitted twice on every candidate within 1.5 line heights; with fewer than three lines it stays at the
  seed's median right edge.
- The items block starts at the first price row that is not a header field (a colon, No., Date, PAN, Table), moved
  up over quantity rows and a product whose total wrapped. The totals block starts at the first totals label, or at an
  amount equal to the running sum of item prices when that row has no name (a subtotal whose label the OCR can't
  read) or a totals label follows it. A totals label holds a totals word and only label words (`Service Charge 10%`,
  `ITEMS TOTAL`), so `Tip Top Bread`, `Round Steak` and `Service Kit` stay items. Discount words do not open it.
- A row with no price is an item with no printed price (CORD's free items), except on a receipt that prints a
  quantity column: there a row with no price and no quantity, aligned with the name above, continues that name,
  unless it holds its own amount, a bare price sits just below it, it looks like a section heading (short, all
  capitals, below a lower-case name) or it starts with `Free`. Joined rows are marked `wrapped`.
- Known limits: a wrapped name on a receipt with no quantity column becomes an item with no price; a short
  lower-case product line under another can still be joined to it as a wrapped name; a wrapped name
  above the first price reads as header; payment words are English and Indonesian only; a curled page that
  leans differently across a row is not levelled per row. The rules were tuned on the 23 bench fixtures, with no
  holdout yet.

`bun run bench:segment` ([`packages/bench/segment.ts`](../../packages/bench/segment.ts)) scores it against the hand
labels in `packages/bench/segment-labels.ts` and each fixture's item list, and on the synthetic fixtures rotated by
-5, -3, 3 and 5 degrees.

## Design principles and invariants

- No DOM, no Node, no dependencies. A new module that needs `document` or `Buffer` belongs in `apps/web`.
- `segmentReceipt` puts every line in exactly one block and is deterministic. It never decides a field value; the
  receipt-to-csv guess uses it only to keep the merchant in the header and to lower the total's confidence.
- Detection is deterministic: the same pixels give the same `Detection`.
- `apply` is only returned when the evidence says the quad holds the whole paper; anything less is `suggest` or
  `none`. The rules and their reasons sit next to the constants in `detect-quad.ts`.

## How to test it

Tests live in [`packages/vision/tests`](../../packages/vision/tests), mirroring `src`, and run in the `unit` Vitest
project (`bun run test`). The detector tests draw synthetic scenes and also place the bench receipts in
[`packages/bench/fixtures`](../../packages/bench/fixtures) on a table. Two `it.fails` tests record known misses
(bowed sides, a lighter band of table); see the [edge-detection plan](../plans/2026-11-12-edge-detection.md).
`bun run --filter @receipt-ocr/vision typecheck` checks `src` without the DOM and the tests with Node types.

## Measurement harness

[`packages/vision/bench`](../../packages/vision/bench) renders synthetic scenes with known corners (a pure function
of category and seed, at 384x512, nothing committed as an image), runs `detectQuad` and reports good, loose, miss and
harmful rates per category and weighted. It is not part of the package's public API and never ships to the browser.
`bun run --filter @receipt-ocr/vision bench:edges` runs the 40 gate scenes per category (about a minute) and prints
per-category and per-variant tables; `--set tune` and `--set holdout` use the tuning pool and the never-tuned holdout
pool. `bench/baseline.json` holds per-scene outcomes and levels plus a fingerprint of the rendered scenes. `--check`
compares a run with it (the pass bars, and the generator unchanged) and CI runs it; `--write-baseline` refuses a worse
baseline unless `--force`. See the [edge-detection plan](../plans/2026-11-12-edge-detection.md#4-measurement-harness).

`bun run bench:quality` ([`packages/bench/quality.ts`](../../packages/bench/quality.ts)) scores the photo check: with
no arguments, a synthetic sweep (blur, motion, dim, glare and faded print from `bench/quality-scenes.ts`); with
`--dir <photos> --labels <csv>`, a labelled set kept outside the repo. It prints false-warning and catch rates per
issue at the given thresholds and a threshold table per metric, using the pure helpers in `bench/quality-metrics.ts`.

## Common changes

- **A new export**: add it to `src/index.ts`. The package has one entry point, so no Vitest alias or `exports` line
  is needed.
- **A new detector stage**: a file under `src/detect/` with its test under `tests/detect/`.
- **A segmenter rule**: change `src/layout/segment.ts`, add a unit test in `tests/layout/segment.test.ts`, and run
  `bun run bench:segment` and `bun packages/bench/guess.ts` before and after; a line or item that goes wrong on the
  fixtures needs a reason in the PR.
