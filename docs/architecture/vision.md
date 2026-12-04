# packages/vision

Pure image code for capture: quad geometry, the perspective warp, the receipt-edge detector and the photo check. It has no
dependencies and its `tsconfig.json` leaves out the DOM and Node libraries, so the same code runs in the browser, a
worker, Node and Bun. The web app keeps the camera, canvas and DOM work and the crop editor's edge handles
([`apps/web/lib/capture`](../../apps/web/lib/capture)) and imports the maths from here.

## Public API

All from `@receipt-ocr/vision` ([`src/index.ts`](../../packages/vision/src/index.ts)):

| Export                                                           | Does                                                                                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `Point`, `Quad`, `Pixels`, `Homography`                          | Types. A `Quad` is top-left, top-right, bottom-right, bottom-left; `Pixels` is RGBA like `ImageData`                                     |
| `isConvex`, `quadArea`, `cornerAngles`                           | Quad checks                                                                                                                              |
| `homography`, `applyHomography`                                  | The projective transform between two quads; null for a folded or flat one                                                                |
| `convexHull`, `minAreaRect`, `rectCorners`                       | Hull of a point set, its smallest rotated rectangle (rotating calipers), and that rectangle's corners; used by [ocr-local](ocr-local.md) |
| `straightenedSize`, `warpQuad`                                   | Output size within a pixel budget, and the bilinear warp of a quad into a rectangle                                                      |
| `detectQuad(pixels)` → `Detection`                               | The receipt outline, normalised to 0..1, with a confidence and a level: `apply`, `suggest` or `none`                                     |
| `DETECT_EDGE`                                                    | Long edge (256 px) the detector works at, so callers can hand it an already reduced frame                                                |
| `checkPhoto(rgb, quad, level)` → `PhotoCheck`                    | On-device photo check: `blurry`, `dark`, `glare`, `overexposed` (and `no_outline` on request) with the measures behind them              |
| `PHOTO_CHECK_VERSION`, `PHOTO_THRESHOLDS`                        | Version of the algorithms and thresholds, bumped when either changes so telemetry compares like with like                                |
| `toLuma`, `toRgba`, `quadMask`, `sharpness`, `exposure`, `glare` | The parts of the check, each pure and tested alone                                                                                       |

## Key modules

| File                                                                       | Holds                                                                                                                                                                         |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`geometry.ts`](../../packages/vision/src/geometry.ts)                     | Points, quads, homography, warp                                                                                                                                               |
| [`detect/channels.ts`](../../packages/vision/src/detect/channels.ts)       | Area-averaged luma at 256 px, 3x3 blur, Otsu threshold                                                                                                                        |
| [`detect/outline.ts`](../../packages/vision/src/detect/outline.ts)         | Largest connected component, convex hull, the four hull corners of the quad                                                                                                   |
| [`detect/detect-quad.ts`](../../packages/vision/src/detect/detect-quad.ts) | Scoring a candidate (cover, angles, fill, share) and the `apply` evidence rules                                                                                               |
| [`quality/`](../../packages/vision/src/quality)                            | The photo check: area-averaged copy at 1024 px, a mask of the receipt shrunk 4%, p80 tile Laplacian variance (normalised by print contrast), luma percentiles and glare blobs |

## Data flow

```mermaid
flowchart LR
  px[Pixels RGBA] --> luma[luma at 256 px + blur]
  luma --> otsu[Otsu threshold]
  otsu --> light[lighter mask]
  otsu --> dark[darker mask]
  light --> cand[largest component, hull, four corners, score]
  dark --> cand
  cand --> det[Detection: quad, confidence, level]
```

The camera sheet and the review sheet (`apps/web/lib/capture/render.ts`) draw the photo to a canvas, read its pixels
and call `detectQuad`; the crop is then warped with `warpQuad` before the filters run.

### Photo check

`checkPhoto` reads the crop box at up to 1024 px on its long edge, inside the receipt's quad shrunk by 4% so the
paper's edge and the table don't count. Sharpness is the p80 of 32 px tile Laplacian variances divided by the squared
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

## Design principles and invariants

- No DOM, no Node, no dependencies. A new module that needs `document` or `Buffer` belongs in `apps/web`.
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
