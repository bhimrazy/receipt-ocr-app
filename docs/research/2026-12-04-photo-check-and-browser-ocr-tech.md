# Browser photo check and in-browser tiny OCR: feasibility and design

2026-12-04. Repo read at `main` (`2dc1d11`). Nothing was installed, downloaded or run. External facts carry a status:

- **Confirmed**: read by me today from the primary source (repo file, registry metadata, HTTP headers, official doc).
- **Claimed**: stated by a vendor or third party and not checked against a run.
- **Estimate**: my own inference. The spike in section B9 measures it.

This report fits the verdict in `docs/research/2026-12-04-tiny-ocr-models-playground.md`. Build the photo check (A) now.
Treat in-browser OCR (B) as a one-day spike that ships nothing unless it passes the thresholds in B9.

## Summary

- **A. Photo check.** Add five pure functions to `packages/vision`: `toLuma`, `quadMask`, `sharpness`,
  `exposure` and `glare`, plus a `checkPhoto` that combines them with the existing `detectQuad` result. They work on a
  1024 px grey copy of the crop's bounding box. The budget is 60 ms on a low-end Android phone, canvas draw included.
  The check warns in the review sheet's hint block and never blocks. Thresholds come from a labelled set, and a
  `photo_check` group on `receipt.upload` checks them in production.
- **B. SumoOCR tiny in a browser is feasible.** The model files are plain ONNX, 1.9 MB in total, with published
  SHA-256 sums. The pre- and post-processing is about 400 lines of Python using OpenCV. The port to TypeScript is
  small, mainly because the unclip step is analytic: no Clipper library is needed. onnxruntime-web 1.31.1 costs
  2.8 MB brotli for the one WASM binary. Single-threaded WASM should be enough for a model this size. CSP needs
  `'wasm-unsafe-eval'`. Nothing else changes if the files are same-origin.
- **The open risks are product risks.** Receipts are the model's weakest pages, it has no Devanagari, and its output
  is text lines, not fields. Keep B as a measured spike.

---

## A. Photo check (no model)

### A1. What exists today

- `detectQuad(pixels)` runs on a copy of about 256 px (`DETECT_EDGE`). It returns `{ quad, confidence, level }`, where
  level is `apply`, `suggest` or `none` (`packages/vision/src/detect/detect-quad.ts`).
- The review sheet calls it once for each photo through `detectOnBitmap(bitmap)` (`apps/web/lib/capture/render.ts:126`).
  It does this when the sheet decodes the current image (`apps/web/components/capture/review-sheet.tsx:95`). The camera
  sheet also runs it live on video frames (`camera-sheet.tsx:152`).
- `toSmallLuma(src, edge)` (area-averaged luma), `blur` and `otsu` are in `detect/channels.ts`. `toSmallLuma` already
  takes an `edge` parameter.
- The bench scene generator (`packages/vision/bench/scene.ts`) already models `Camera.defocus`, `Camera.motion`,
  `Light.gain` and `Light.glare`. The tests can make blurred, dark and glared receipts with known truth at no cost.
- Telemetry has a client-reported `crop` group on `receipt.upload` (`packages/core/src/telemetry/schema.ts:124`). It is
  set on the form in `apps/web/lib/upload-telemetry.ts` and checked against our vocabulary in `readUploadInfo`.
  The photo check copies this pattern.
- No sharpness or Laplacian code exists yet.

### A2. Design choices

1. **Measure inside the receipt, not the whole frame.** The table, the background and the paper's own edge distort
   every metric. The paper/table edge is a strong step that inflates the Laplacian variance of a blurry photo, and a
   dark table makes a good photo look dark. Use the current edit quad: the detected quad, the user's adjusted quad, or
   the full frame. Shrink it by 4% of each side's length toward the centre, then mask with it.
2. **Measure at a scale near what the model sees.** Uploads are about 3 MP (`planSize` in `apps/web/lib/upload-prep.ts`:
   short edge kept at 1000 px or more). Blur that hurts OCR at that size disappears at 256 px. So use a separate grey
   copy at **1024 px on the long edge of the quad's bounding box**. That is about half the upload resolution of the
   crop. The bench (A5) also tries 768 and 1536 and keeps 1024 only if it separates as well as 1536 does.
3. **Text, not paper.** Most of a receipt is blank paper, and a mean over the whole quad mixes blank areas with text.
   So split the masked area into 32 x 32 px tiles. Score each tile and use a high percentile (p80) of tile scores.
   Then a short receipt with lots of blank paper scores like a dense one.
4. **Same downscale in the browser and the bench.** Canvas `drawImage` shrink quality differs by browser, and
   aliasing inflates the Laplacian. The browser draws the crop box at no more than 2048 px on the long edge (one
   canvas draw), then `toLuma` area-averages it to 1024 px in pure code. The bench decodes the image and runs the
   same `toLuma`. Only the first 2x step differs between the two paths.

### A3. Functions to add to `packages/vision`

New folder `packages/vision/src/quality/`, exported from `src/index.ts`. No DOM, no dependencies, same `tsconfig`.

```ts
// quality/luma.ts
/** Long edge, in px, of the grey copy the quality checks read. */
export const QUALITY_EDGE = 1024;
export type Grey = { data: Uint8Array; width: number; height: number }; // move the type from detect/channels.ts
/** Area-averaged Rec.601 luma at a long edge of at most `edge` px (a public alias of toSmallLuma). */
export function toLuma(src: Pixels, edge?: number): Grey;

// quality/mask.ts
/** 1 inside `quad` (normalised 0..1) shrunk toward its centroid by `inset` of each side, else 0. */
export function quadMask(quad: Quad, width: number, height: number, inset?: number): Uint8Array;

// quality/sharpness.ts
export type Sharpness = { score: number; tiles: number; textTiles: number };
/**
 * Variance of the 3x3 Laplacian per 32 px tile inside `mask`; `score` is the p80 tile variance.
 * Tiles with under 75% of their pixels in the mask are skipped.
 */
export function sharpness(grey: Grey, mask: Uint8Array, tile?: number): Sharpness;

// quality/exposure.ts
export type Exposure = {
  mean: number;
  p5: number;
  p50: number;
  p95: number; // luma 0..255 inside the mask
  clipped: number; // share of masked pixels with luma >= 250
  crushed: number; // share with luma <= 16
};
export function exposure(grey: Grey, mask: Uint8Array): Exposure;

// quality/glare.ts
export type Glare = { share: number; largest: number; paper: number };
/**
 * Specular highlights: connected blobs of near-white, low-chroma pixels (min channel >= 245,
 * max - min <= 20) inside the mask. Only blobs brighter than the paper by `margin` count.
 * `share` and `largest` are fractions of the mask area; `paper` is the masked p50 luma.
 */
export function glare(rgb: Pixels, mask: Uint8Array, margin?: number): Glare;

// quality/check.ts
export type PhotoIssue = "blurry" | "dark" | "overexposed" | "glare" | "no_outline";
export type PhotoThresholds = {
  minSharpness: number;
  maxDarkP95: number;
  maxClipped: number;
  minContrast: number;
  maxGlareShare: number;
};
/** Starting values only; replaced by measured ones (A5) before launch. */
export const PHOTO_THRESHOLDS: PhotoThresholds;
/** Bump when an algorithm or threshold changes, so telemetry compares like with like. */
export const PHOTO_CHECK_VERSION: string; // e.g. "q1"
export type PhotoCheck = {
  version: string;
  issues: PhotoIssue[]; // ordered by how much each hurts OCR: blurry, dark, glare, overexposed, no_outline
  sharpness: Sharpness;
  exposure: Exposure;
  glare: Glare;
};
/** `rgb` is the crop box at QUALITY_EDGE; `quad` is relative to it; `level` is the detector's. */
export function checkPhoto(
  rgb: Pixels,
  quad: Quad | null,
  level: Detection["level"],
  t?: PhotoThresholds,
): PhotoCheck;
```

`glare` needs RGB, not luma. The grey copy alone cannot tell a white highlight from yellow paper. So `checkPhoto`
takes the RGBA copy at 1024 px and computes luma once inside it.

### A4. Algorithms

**Sharpness.** Use the variance of the Laplacian (kernel `[0,1,0; 1,-4,1; 0,1,0]`) on the grey image. It is the usual
focus measure in autofocus work. The Pech-Pacheco et al. (2000) comparison is the usual citation
(https://bibbase.org/network/publication/pechpacheco-cristbal-chamorromartnez-fernndezvaldivia-diatomautofocusinginbrightfieldmicroscopyacomparativestudy-2000).
Claimed: that abstract names Tenengrad as one of the best measures. The variance-of-Laplacian result is in the
authors' 2001 Limnetica paper (https://limnologia.net/documentos/limnetica/limnetica-20-1-p-143.pdf). Either measure
is cheap. The bench (A5) tries Tenengrad (Sobel gradient energy) beside the Laplacian and keeps the one with the
better separation.

- Apply the kernel only where all nine neighbours are inside the mask, and add to the tile's running sums: sum,
  sum of squares, count.
- Compute variance per tile and keep tiles with at least 75% of their pixels in the mask. `score` is the p80 tile
  variance. `textTiles` counts tiles whose variance is above a small floor. This rules out "sharp because of JPEG
  noise" on blank paper, and the floor is set on the bench.
- Laplacian variance falls when contrast falls. Faded thermal print scores low even when it is in focus, and that
  is the main false-warning risk. Mitigation: also compute a contrast-normalised score,
  `score / max(1, (p95 - p5))^2`. Measure both on the faded receipts in A5 and keep whichever gives fewer false
  warnings at the same recall.

**Darkness and over-exposure.** Use a 256-bin luma histogram over the mask.

- `dark` when the paper is not bright: `p95 < maxDarkP95` (start: 110). Paper is the brightest large class in a
  receipt, so p95 is close to the paper's tone.
- `overexposed` when print is washed out: `clipped > maxClipped` (start: 0.35) **and**
  `p95 - p5 < minContrast` (start: 60). Clipping alone is normal for white paper shot with good exposure. Low
  contrast as well means the print is going too.

**Glare.**

1. Build a highlight mask of near-white, low-chroma pixels inside the receipt mask.
2. Find 8-connected components with the same stack-based fill as `largestComponent`. That function is 4-connected,
   so either generalise it with a parameter or write a small sibling.
3. Keep blobs of at least 0.3% of the mask area whose mean luma exceeds the paper's p50 by `margin` (start: 15). A
   highlight stands out from the paper around it. A white receipt exposed for the paper does not.
4. `glare` when the largest blob is over `maxGlareShare` (start: 0.03). A 3% blob on a long receipt covers several
   lines.

**Outline.** Reuse the detector result. No new code.

- `no_outline` only when `level === "none"` **and** the photo came from the in-app camera or the phone's camera app
  (`crop.source` is `camera` or `camera_app`).
- Screenshots, scans and PDFs from the library often have no paper edge, and they are fine.
- If the user already cropped by hand (`crop.outcome === "manual"`), drop the issue.

**Costs on a 1024 x 768 copy (about 0.79 MP).** Estimate, assuming 10 to 20x slower JS on a low-end phone than on a
laptop.

| Step                                       | Work                    | Laptop    | Low-end Android |
| ------------------------------------------ | ----------------------- | --------- | --------------- |
| Canvas draw of crop box to at most 2048 px | GPU or Skia             | 2 to 5 ms | 10 to 30 ms     |
| `getImageData` and `toLuma` 2:1            | about 3 M px reads      | 3 to 6 ms | 20 to 40 ms     |
| `quadMask`                                 | 0.79 M half-plane tests | < 2 ms    | 5 to 10 ms      |
| Laplacian and tile sums                    | about 8 M ops           | 2 to 4 ms | 15 to 30 ms     |
| Histogram, glare mask and components       | about 3 M ops           | 1 to 3 ms | 10 to 20 ms     |

**Budget.** The pure part (`checkPhoto`) must take 40 ms or less, and the whole check, canvas included, 80 ms or
less. Measure at p95 on a low-end Android device (a Moto G or Galaxy A1x class phone, 3 GB RAM, Cortex-A53 or A55
cores). Most hard cases are well inside this, but the estimate above reaches 130 ms at the top of its ranges.

If the measured time is over budget:

1. Drop the 2048 px intermediate and let the canvas draw straight to 1024 px.
2. Then use a stride-2 Laplacian.

Do not move the check to a worker for v1. Like `detectOnBitmap`, it runs once per photo, after the first paint.
Schedule it with `requestIdleCallback`, or `setTimeout(0)` on Safari, and drop the result if the user has moved to
another photo.

Add a timing mode to `packages/vision/bench` like `bench:edges`, and a CI ceiling on Bun (for example 15 ms median on
the runner). This catches algorithmic regressions. It is not a proxy for phones.

### A5. Choosing thresholds from labelled images

What we have:

- `packages/bench/fixtures/` holds 15 synthetic renders. They are clean, so they are useful only as "good" anchors
  and as bases for synthetic damage.
- `packages/bench/fixtures-real/` holds 9 licensed photos (5 CORD, 4 Wikimedia Commons), including low light.
- The owner's private set is in `~/receipt-ocr-real-receipts/` and `packages/bench/fixtures-local/` (gitignored).
- The vision bench scene generator can make any amount of blur, gain and glare with exact truth.

Plan, as a new script `packages/vision/bench/quality.ts` (`bun run bench:quality`):

1. **Labels.** One CSV per set (`id,labels,notes`), kept outside the repo for private sets. Labels are `ok`,
   `blurry`, `dark`, `overexposed`, `glare` and `no_outline`. A photo can have more than one. Two labelling rules:
   - Label by the question "would a person retake this?", not by the metric.
   - Tag faded thermal receipts `ok+faded` so their false-warning rate can be read separately.
2. **Outcome labels as well.** For each private-set photo, join the result from `bench:ocr`: was the total right,
   was the date right, was it `bad-image`? This tests the claim that matters, "warned photos read worse", and not
   only agreement with a person.
3. **Synthetic sweeps.** Use the scene generator, or real fixtures with damage added (Gaussian defocus sigma 0 to 4 px
   at upload scale, motion 0 to 12 px, gain 0.2 to 1.2, a glare ellipse of 1 to 10% of the area). Use them to check
   that each score falls or rises steadily with the damage, and to sanity-check the scale choice (768, 1024 or
   1536). Do not set thresholds from synthetic data alone.
4. **Pick each threshold.**
   - Choose the most sensitive value whose false-warning rate on `ok` photos is 5% or less overall and 10% or less
     on `ok+faded`.
   - Report the recall on the matching bad label at that point, and the OCR failure rate of warned against unwarned
     photos.
   - If recall is under 50% for an issue, do not ship a warning for that issue.
   - Print a small ROC table per metric in the bench output.
5. **Sample size.** At least 30 `ok` photos, including 10 or more faded, and 15 or more of each bad label we plan to
   warn on. With fewer, ship only the issues that clear the bar and put the rest behind a flag.
6. **Commit only summaries.** Put scores and rates in `packages/vision/bench/quality-baseline.json`, like
   `baseline.json`. Never commit private images or per-image data from private sets.
7. **Recalibrate after launch** with telemetry (A7). Compare `ocr.failure_kind` and review rates by `photo_check.issues`.
   When a threshold changes, bump `PHOTO_CHECK_VERSION`.

### A6. How the UI hooks in

**Signed-in review sheet (`apps/web/components/capture/review-sheet.tsx`):**

- Add `checkOnBitmap(bitmap, edit, source)` to `apps/web/lib/capture/render.ts`, beside `detectOnBitmap`. It draws the
  rotated crop box at no more than 2048 px, reads it, and calls `checkPhoto`. It runs once when a photo loads, and
  again (debounced 300 ms) after a crop or rotation change ends. A filter change does not re-run it: the filter is
  applied at render time, and the check runs on the original pixels.
- Keep the result per photo id in the sheet's state next to `edit`.
- Show one line in the existing fixed hint block (`data-testid="hint"`, line 667), so the layout does not jump. Use
  muted amber text with a small icon, not a destructive `Alert`. Show the top issue only, and say "and 1 more" when
  there are more. The copy for each issue:
  - blurry: "Looks blurry. Hold still and retake if the text is hard to read."
  - dark: "Looks dark. More light helps."
  - glare: "Glare on the receipt may hide text. Tilt the receipt or the phone."
  - overexposed: "Looks washed out. Avoid direct light."
  - no_outline: "We couldn't find the receipt's edges. Check the whole receipt is in the photo."
- Add an optional **Retake** action only when the source is `camera`. It reopens the camera sheet for that photo.
  Upload stays enabled.
- For several photos, add a small dot on each warned photo's thumbnail in the "Photos to upload" list.
- Accessibility: the hint is in a polite live region. Do not announce on every crop drag, only after the debounce.

**Camera sheet.** Out of scope for v1. A live "hold still" hint would need the check at video frame rate, and the
budget does not allow it on low-end phones. Revisit with a stride-4 sharpness on the 256 px detection frame.

**Future public try-it page.** Use the same `checkOnBitmap` and the same copy. It warns before the visitor spends one
of their anonymous reads.

### A7. Telemetry

Add a group to `EVENT_SCHEMA` in `packages/core/src/telemetry/schema.ts`, next to `crop`. It is client-reported and
checked the same way:

```ts
/** On-device photo check from the review sheet; client-reported, checked against our own values. */
photo_check: {
  group: {
    /** `PHOTO_CHECK_VERSION` from `@receipt-ocr/vision` (for example `q1`). Our constant. */
    version: "token",
    /** Issues shown: `blurry`, `dark`, `overexposed`, `glare`, `no_outline`; empty when none. */
    issues: "tokens",
    /** p80 tile Laplacian variance at QUALITY_EDGE, rounded to an integer. */
    sharpness: "number",
    /** Masked luma p95 and p5 (0..255). */
    p95: "int",
    p5: "int",
    /** Largest glare blob as a share of the receipt, three decimals. */
    glare: "number",
    /** The user saw a warning and uploaded anyway. */
    ignored: "bool",
    /** Time for the check on the device, ms (int). */
    ms: "int",
  },
},
```

- **Client.** Add `photoCheck` to `UploadInfo` and form fields `pc_version`, `pc_issues` (comma list), `pc_sharpness`,
  `pc_p95`, `pc_p5`, `pc_glare`, `pc_ignored` and `pc_ms` to `FIELDS` in `apps/web/lib/upload-telemetry.ts`.
- **Server.** `readUploadInfo` accepts only these:
  - `version` equal to the current constant or the previous one.
  - `issues` from the fixed vocabulary, deduped, at most 5.
  - Finite numbers in a clamped range: sharpness 0 to 100,000, p95 and p5 0 to 255, glare 0 to 1, ms 0 to 10,000.
  - Anything else is dropped.
- **PR field audit.**
  - Source: the client's pixels, reduced to aggregate statistics.
  - PII: none. They are numbers and fixed tokens and cannot carry text, names or amounts.
  - `ms` and the scores reveal a little about the device and the scene, at the level of `encode.quality` today.
- **Also add, if the review sheet emits a client event.** A count of warnings shown that led to a retake, so the
  retake rate can be read. Without a client event, compute it from `crop.source` plus a `retaken` bool on the upload.
  Name it in the PR if added.

### A8. Tests

Under `packages/vision/tests/quality/`, mirroring `src/quality/`:

- `luma.test.ts`
  - A flat image keeps its value.
  - The long edge is capped at `edge`.
  - The area average of a 2x2 checkerboard is its mean.
- `mask.test.ts`
  - A full-frame quad with inset 0 covers all pixels.
  - Inset shrinks the area by the expected share.
  - A rotated quad matches a half-plane reference on random points.
  - A non-convex quad gives an empty mask rather than throwing.
- `sharpness.test.ts`
  - It rises steadily with less defocus. Use scene generator renders at `defocus` 0, 1, 2 and 4, and a fixed seed.
  - Motion blur lowers it.
  - Blank paper with JPEG-like noise only gives `textTiles === 0`.
  - The paper/table edge outside the inset mask does not change the score: the same receipt on dark and light
    tables gives scores within 10%.
  - Tiles under 75% coverage are skipped.
- `exposure.test.ts`
  - Gain 0.3 marks `dark`. Gain 1 does not.
  - Clipped white paper with dark print is not `overexposed`.
  - Clipped paper with grey print is `overexposed`.
  - The histogram percentiles are correct on a synthetic ramp.
- `glare.test.ts`
  - A Gaussian glare blob (scene `Light.glare`) of 5% gives `glare`.
  - Bright white paper with no blob does not.
  - A yellow-tinted highlight is rejected by the chroma rule.
  - Two small blobs under the minimum size are ignored.
- `check.test.ts`
  - Issues come in the fixed order.
  - `no_outline` appears only for camera sources with `level: "none"`.
  - `PHOTO_THRESHOLDS` and `PHOTO_CHECK_VERSION` are exported. A snapshot of the thresholds makes a change show in
    review.
- `packages/vision/tests/bench/quality.test.ts`: the ROC and threshold-pick helpers in `bench/quality.ts`
  (pure maths), like `metrics.test.ts`.
- `apps/web/tests/lib/capture/check.test.ts`: the hint text chosen for each set of issues, and the debounce
  condition (filter changes do not re-run).
- `apps/web/tests/lib/upload-telemetry.test.ts`
  - Round trip of `photo_check`.
  - Unknown issue tokens, out-of-range numbers and a wrong version are dropped.
- `packages/core` telemetry schema test: the new group sanitises as specified.
- Playwright (`apps/web/e2e`): upload a deliberately blurred fixture through the review sheet. Expect the hint text,
  and expect Upload to stay enabled and work. Add the blurred file to the e2e fixtures (synthetic, no PII).

---

## B. In-browser tiny OCR with SumoOCR tiny

### B1. The model files (confirmed)

Source: GitHub `docsumo/sumoOCR-tiny` (https://github.com/docsumo/sumoOCR-tiny) and the Hub mirror
(https://huggingface.co/docsumo/sumoOCR-tiny). Read today through `gh api` and the Hub API. The facts below are
confirmed unless marked otherwise.

- **Repo state.** Apache-2.0. Created 2026-12-01, last push 2026-12-02. 12 stars. One PyPI release, `sumoocr` 1.0.0
  (https://pypi.org/pypi/sumoocr/json). The Hub revision is `09471fb`, last modified 2026-12-02.
- **Files** (`sumoocr/models/`). The Hub and GitHub have the same file list and the same LFS object ids.

| File               | Size (bytes) | SHA-256 (LFS oid)                                                  | What it is                                                                                               |
| ------------------ | ------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `det.onnx`         | 752,617      | `78bed24595282cb897e1cd51e09fb620b85a0f8a7551d81cd640c49e933bf86e` | PP-OCRv6 tiny DB text detector, INT8 QDQ, opset 20, fused `Gelu(tanh)`                                   |
| `rec.onnx`         | 1,148,133    | `8db35a6113fab67651cda4f146899ca8fc4a0475d95f324b03964ec6519d2d2d` | SumoOCR tiny CTC line recogniser, INT8 QDQ, opset 20                                                     |
| `rec.classes.json` | 4,691        | (not LFS)                                                          | 758 entries: index 0 `"blank"` (CTC blank), index 757 `" "` (space), Latin, digits, punctuation, symbols |
| `config.json`      | 340          | (not LFS)                                                          | `H: 40`, `time_stride: 4`, `classes: 758`, and the input/output descriptions quoted below                |

- **Detector input** (`config.json`, `det.py`).
  - BGR page, resized so each side is a multiple of 32 (`round(side * scale / 32) * 32`, at least 32).
  - Normalised as `(x / 255 - 0.5) / 0.5`, which is mean 0.5 and std 0.5 per channel, range [-1, 1].
  - Tensor `1 x 3 x h x w` float32.
  - Output is a text probability map `1 x 1 x h x w`.
- **Detector scale** (`ocr.py`).
  - The long side is capped at 1,280 px (`max_side`), never scaled up, with a 1.5x hard cap. Total pixels are capped
    at 6.0e6.
  - Adaptive mode re-runs the detector at up to 2,400 px. It does this when the page's long side is over 1,600 px,
    there are 10 or more boxes, and the median box height is under 13 detector px. The report says this happens on
    about 2% of pages, mainly newspapers.
- **Recogniser input** (`rec.py`).
  - Each line is perspective-rectified from the **full-resolution** page to a height of 40 px, keeping the aspect
    ratio. When shrinking below 0.75x, the region is first reduced with `INTER_AREA`, then warped bilinear; otherwise
    the warp is bicubic, with border replicate.
  - Crops with height / width of 1.5 or more are turned 90 degrees counter-clockwise.
  - BGR, same `x * 2/255 - 1` normalisation. Tensor `N x 3 x 40 x W` (dynamic N and W).
  - With batching, padding is 0.0 (mid-grey) to a multiple of 8. The defaults use batch 1.
- **Recogniser output.** Softmax `N x W/4 x 758`, with class 0 the CTC blank.
- **Default thresholds** (`SumoOCR.__init__`):
  - `det_thresh 0.3`, `box_thresh 0.4`, `unclip_ratio 1.6`.
  - `text_score 0.85`: lines under this are dropped.
  - `space_bias 2.0`, `box_level 1.5`.
  - `orient` true, `orient_conf 0.92`, `orient_sample 10`.
  - `batch 1`.

**Pickle check.** The only weight files in both repos are `.onnx`. There is no `.pt`, `.pth`, `.pdparams`, `.pkl` or
`.bin`. ONNX is a protobuf graph that ORT parses as data, with no code-on-load path like pickle. This is confirmed by
the file list. I did not check the file bytes, because downloading was out of scope. The spike's first step does
that: check the SHA-256, check the protobuf header, and open the file with `onnx.checker` or Netron in the
throwaway environment.

**Licence.** Apache-2.0 with a `NOTICE` (confirmed, https://github.com/docsumo/sumoOCR-tiny/blob/main/NOTICE). It says
`det.onnx` is derived from the PP-OCRv6 tiny detector and `rec.onnx` is fine-tuned from the PP-OCRv6 tiny recogniser,
both PaddleOCR, Apache-2.0. If we serve the files, we must:

- ship `LICENSE` and `NOTICE` beside them, for example at `/ocr/sumoocr-tiny-1.0.0/LICENSE` and `/NOTICE`;
- add a line to the site's third-party notices page, or create one;
- keep the files unmodified. If we convert them to ORT format later, they become modified files and need a note
  saying so (Apache-2.0 section 4(b)).

### B2. Pipeline and what we port to TypeScript

The Python pipeline (`ocr.py`, `det.py`, `rec.py`) and what each step needs in TypeScript:

| Step                                | Python (OpenCV/NumPy)                                                      | TS port                                                                                                                                 | Size     |
| ----------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Resize page for detector            | `cv2.dnn.blobFromImage`                                                    | Canvas draw to `nw x nh`, then a loop to float32 CHW, BGR order, `x*2/255-1`                                                            | 30 lines |
| Detector run                        | ORT                                                                        | `session.run`                                                                                                                           |          |
| Binarise                            | `prob > 0.3`                                                               | loop                                                                                                                                    | 5        |
| Dilate 2x2                          | `cv2.dilate`                                                               | loop: OR with the right, down and down-right neighbours                                                                                 | 10       |
| Contours                            | `cv2.findContours(RETR_LIST, CHAIN_APPROX_SIMPLE)`                         | 8-connected components (generalise `largestComponent` to label all components), then each component's boundary points                   | 60       |
| `minAreaRect`                       | OpenCV                                                                     | convex hull (`convexHull` exists in `vision/detect/outline.ts`), then rotating calipers                                                 | 50       |
| Box score                           | mean prob inside the rect (`fillPoly` mask)                                | scanline polygon fill on the rect's bounding box                                                                                        | 30       |
| Unclip                              | **analytic**: `d = w*h*ratio / (2*(w+h))`, rect grows to `(w+2d) x (h+2d)` | arithmetic. No Clipper, unlike stock PP-OCR                                                                                             | 10       |
| Order quad, scale to page, clip     | NumPy                                                                      | arithmetic                                                                                                                              | 20       |
| Reading order                       | `sort_reading_order`                                                       | direct port                                                                                                                             | 25       |
| Line crop                           | `warpPerspective` from the full page, `INTER_AREA` pre-shrink              | `homography` and `warpQuad` from `@receipt-ocr/vision` (bilinear), with an area pre-shrink through `toSmallLuma`-style averaging on RGB | 60       |
| Recogniser input                    | CHW float, BGR                                                             | loop                                                                                                                                    | 20       |
| CTC greedy decode                   | `CTCDecoder` with `space_bias`, `case_conf`, `space_conf`                  | direct port: argmax per frame, collapse repeats, drop blank, mean and min confidence                                                    | 50       |
| Orientation (sideways, upside-down) | extra recogniser passes                                                    | **skip in v1**: the user has already rotated in the review sheet                                                                        | (0)      |
| `level_quads`                       | output-only box tidy-up                                                    | skip: boxes are used only for display and signals                                                                                       | (0)      |
| Adaptive 2,400 px pass              | second detector run                                                        | skip or behind a flag: receipts are not dense small print                                                                               | (0)      |

The v1 port is about 400 lines of TypeScript. Our warp is bilinear where theirs is bicubic for upscaling, and our
contour handling differs a little (RETR_LIST also returns hole contours, which mostly fail `box_thresh`). So
**parity has to be measured, not assumed** (B9).

**Existing JS ports.** Registry metadata and GitHub were read today. Release ages are as of 2026-12-04.

| Package                              | Publisher                                              | Licence                                    | Latest (date)                     | Activity                                     | Notes                                                                                                                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------ | ------------------------------------------ | --------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@paddleocr/paddleocr-js`            | npm user `ggddff`; repo field `PaddlePaddle/PaddleOCR` | Apache-2.0                                 | 0.4.2 (2026-06-11)                | 8 versions since 2026-04                     | Official browser SDK (https://www.paddleocr.ai/v3.7.0/en/version3.x/inference_deployment/cross_platform/browser.html). Depends on `@techstark/opencv-js` (OpenCV in WASM, several MB), `clipper-lib`, `js-yaml`, `onnxruntime-web ^1.22.0` |
| `ppu-paddle-ocr`                     | `snowfluke` (PT Perkasa Pilar Utama)                   | MIT                                        | 6.8.0 (**2026-12-03, 1 day old**) | 70 versions since 2025-05, 155 stars, active | Depends on `ppu-ocv` 4.0.1, which pulls `@techstark/opencv-js ^5` and `@napi-rs/canvas`. Peer deps on ORT web, node and react-native                                                                                                       |
| `paddleocr-js`                       | `agions`                                               | Apache-2.0                                 | 0.4.2 (2026-07-08)                | 7 versions; its GitHub repo returns 404      | Depends on `@tensorflow/tfjs` and `onnxruntime-web ^1.16`. Avoid                                                                                                                                                                           |
| `client-side-ocr`                    | `siva-sub`                                             | MIT                                        | 2.1.0 (2025-07-29)                | Last push 2025-07, 18 stars                  | An app, not a library: React, Mantine, opencv-js, tesseract.js, pdfjs. Avoid                                                                                                                                                               |
| `esearch-ocr`                        | `xushengfeng`                                          | Apache-2.0                                 | 8.5.2 (2026-08-13)                | 37 versions, 135 stars, pushed 2026-09       | **No OpenCV.** Own `cv.ts` (`findContours`, `minAreaRect`) and polygon unclip in TS. Only dependency is `onnxruntime-common`. Best reference for a port                                                                                    |
| `@gutenye/ocr-browser`               | `gutenye`                                              | MIT                                        | 1.4.9 (2026-09-19)                | 214 stars                                    | Depends on `@techstark/opencv-js` and `js-clipper` (through `@gutenye/ocr-common`)                                                                                                                                                         |
| `paddleocr` (`x3zvawq/paddleocr.js`) | `x3zvawq`                                              | npm says MIT; GitHub shows no licence file | 1.2.1 (2026-11-08)                | 25 stars                                     | No dependencies. Own TS contours and Clipper offset. Licence unclear: do not copy code from it                                                                                                                                             |

Sources: https://registry.npmjs.org/<name> for each package; https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr ,
https://github.com/xushengfeng/eSearch-OCR , https://github.com/gutenye/ocr , https://github.com/x3zvawq/paddleocr.js ,
https://github.com/siva-sub/client-ocr .

**Recommendation: write our own port and use none of these as a dependency.**

- Every maintained option pulls in OpenCV-in-WASM (several MB more, plus another WASM binary under CSP) or brings
  its own model presets and file layout.
- SumoOCR's analytic unclip removes the one hard piece, the Clipper polygon offset.
- `packages/vision` already has components, a convex hull, a homography and a warp.
- Use `esearch-ocr` (Apache-2.0) as a reading reference for `minAreaRect` and contour tracing. Any copied snippet
  keeps its Apache notice.
- `ppu-paddle-ocr` 6.8.0 is inside our 7-day cooldown in any case.

### B3. Runtime: onnxruntime-web

Facts, confirmed from https://registry.npmjs.org/onnxruntime-web and jsDelivr file metadata and HEAD requests today:

- **Version.** `latest` is **1.31.1**, published 2026-10-26, so it passes the 7-day cooldown. The previous releases
  are 1.30.0 (2026-09-14) and 1.29.0 (2026-08-24). Licence MIT. Maintainers are Microsoft accounts.
- **Dependencies.** `onnxruntime-common` 1.31.1, `protobufjs`, `flatbuffers`, `long`, `platform`, `guid-typescript`.
  Unpacked package size is 150 MB across 511 files. Most of that is WASM variants we will not serve.
- **WASM binaries in `dist/`.** There is no non-threaded or non-SIMD build in the file list.

| File                                                  | Raw            | brotli (jsDelivr) | gzip    | Used for                                   |
| ----------------------------------------------------- | -------------- | ----------------- | ------- | ------------------------------------------ |
| `ort-wasm-simd-threaded.wasm`                         | 14.85 MB       | **2.80 MB**       | 3.84 MB | WASM CPU backend. **The only one we need** |
| `ort-wasm-simd-threaded.mjs`                          | 24.7 KB        | 8.1 KB            | 9.2 KB  | its Emscripten loader                      |
| `ort-wasm-simd-threaded.jsep.wasm`                    | 29.5 MB        | n/a               | n/a     | WebGPU and WebNN backends (JSEP)           |
| `ort-wasm-simd-threaded.jspi.wasm` / `.asyncify.wasm` | 17.9 / 28.7 MB | n/a               | n/a     | newer WebGPU variants                      |
| `ort.wasm.min.mjs` (entry `onnxruntime-web/wasm`)     | 53.7 KB        | 15.4 KB           | 17.2 KB | JS API, WASM backend only                  |
| `ort.min.mjs` (default entry)                         | 371.7 KB       | 83.4 KB           | 99.3 KB | JS API with WebGL and WebGPU code too      |

- **What one inference downloads with the `onnxruntime-web/wasm` entry:** about 15 KB JS, 8 KB loader, 2.80 MB WASM
  (brotli), and 1.90 MB of models (ONNX INT8 weights compress poorly, so assume close to 1.9 MB on the wire). The
  total is **about 4.7 MB**. Measure in B9.
- **Threads.** The docs say `env.wasm.numThreads` defaults to half of `hardwareConcurrency` or 4, whichever is
  smaller. Multi-threading is used only when the page is `crossOriginIsolated`, and `numThreads = 1` turns it off
  (https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html, confirmed).
  - Claimed, not checked: the same `simd-threaded` binary runs single-threaded on a page that is not isolated.
    onnxruntime-web is widely used on non-isolated pages. The 2026 docs do not state this directly, and it is the
    spike's first runtime check.
- **CSP.** "Since ONNX Runtime Web v1.19, the WebAssembly binary file(s) and workers can be loaded in CSP restricted
  environments" (https://onnxruntime.ai/docs/tutorials/web/deploy.html, confirmed). The proxy worker
  (`env.wasm.proxy`) builds a Worker from a Blob, and "cannot work in a Content Security Policy (CSP) restricted
  environment" (env-flags page, confirmed). We run ORT inside our own worker, so we leave `proxy` off.
- **Smaller binary.** The docs say a custom build "with only the kernels that required by your model" can
  "significantly reduce the size", and `--minimal_build` needs ORT-format models
  (https://onnxruntime.ai/docs/tutorials/web/deploy.html , https://onnxruntime.ai/docs/build/web.html, confirmed,
  no figures given). That would mean building ORT ourselves and owning the build, which is not worth it for a
  spike. Note it as a later lever if 2.8 MB is the blocker.
- **Browser support.** The binary needs WASM SIMD: Chrome 91, Firefox 89, Safari 16.4
  (https://github.com/WebAssembly/website/blob/main/features.json, confirmed). iOS below 16.4 cannot run it.
- **Opset 20 `Gelu`.** The Python benchmark used ORT 1.32.0 (REPORT.md, claimed). ORT web 1.31.1 should include the
  CPU `Gelu` kernel for opset 20, but I could not open ORT's `OperatorKernels.md` today (GitHub returned 404 for the
  repo through the API). **Unverified.** Loading `det.onnx` and `rec.onnx` in ORT web 1.31.1 is spike check 1.
  INT8 QDQ on the WASM CPU backend is standard (QDQ is fused to QLinear kernels). Its speed in WASM is unmeasured.

**Single thread is enough.** Estimate, built on the vendor timing:

- Docsumo claims 281 ms mean and 546 ms P90 per page, and 151 ms per SROIE receipt. That is one core of an Apple M4,
  native ORT 1.32 in a Linux arm64 container (https://github.com/docsumo/sumoOCR-tiny/blob/main/REPORT.md, claimed).
- WASM SIMD on one thread usually runs 1.5 to 3x slower than native CPU kernels (estimate, no source).
- A low-end Android core (Cortex-A53/A55) is roughly 5 to 10x slower than an M4 performance core (estimate).

| Case                           | Estimate per receipt, warm                                |
| ------------------------------ | --------------------------------------------------------- |
| Laptop or desktop, one thread  | 0.25 to 0.6 s, plus 20 to 80 ms of our JS post-processing |
| iPhone 12 or newer, one thread | 0.4 to 1.0 s                                              |
| Low-end Android, one thread    | 1.5 to 5 s                                                |

Threads would cut these figures by up to about 2x on 4 cores. But they need cross-origin isolation:
`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` or `credentialless`.
That would break or complicate Turnstile, Paddle checkout frames, Google Analytics and presigned R2 image loads,
which all appear in `apps/web/lib/csp.ts`. **Use one thread.** Isolate only the try-it route later if B9 shows low-end
latency is the blocker and the page embeds nothing cross-origin.

**WebGPU: no.**

- It needs the 29.5 MB JSEP binary.
- INT8 on WebGPU has poor reports (Mozilla bug 1939943, https://bugzilla.mozilla.org/show_bug.cgi?id=1939943,
  claimed).
- Android and Firefox coverage is partial (https://web.dev/blog/webgpu-supported-major-browsers, claimed).
- A 1 MB model gains little from it.

**Cold start.** Estimate.

- **Download.** About 4.7 MB: 1 to 2 s on a 25 Mbps link, 4 to 8 s on slow 4G.
- **WASM compile.** `WebAssembly.instantiateStreaming` compiles while downloading. The tier-up compile of 14.8 MB
  is about 0.2 to 0.5 s on a laptop and 1 to 3 s on a low-end phone.
- **Session creation.** Two sessions: 50 to 300 ms.
- **Repeat visits.** With immutable caching, warm loads skip the download. Chromium also caches compiled WASM code
  for large modules.

**Memory.** Estimate.

- The detector input at 1,280 x 960 is 14.7 MB float32 and the probability map 4.9 MB. Intermediate activations of a
  small DB net at that size are likely 50 to 150 MB at peak.
- The recogniser at batch 1 is small.
- The WASM heap grows to its peak and never shrinks, so plan for a **200 to 300 MB peak in the worker**.
- iOS Safari kills tabs at memory limits that vary by device and are not published.
- Mitigations:
  - Cap the detector at 960 px on devices with `navigator.deviceMemory <= 2`. That API is Chromium only; elsewhere
    use a user-agent-free heuristic: start at 960 and go to 1,280 only if the first run was fast.
  - Run the recogniser at batch 1.
  - Terminate the worker after 60 s idle to give the heap back.
  - Feed the detector the straightened receipt crop, not the whole photo. The receipt then fills the 1,280 px, which
    improves small print and cuts pixels.

### B4. Model hosting

**Option 1: same-origin static files (recommended for the spike and v1).**

- Put the files in `apps/web/public/ocr/sumoocr-tiny-1.0.0-78bed245/` (the version plus a short hash) with
  `det.onnx`, `rec.onnx`, `rec.classes.json`, `config.json`, `LICENSE` and `NOTICE`.
- Put the ORT runtime at `apps/web/public/ort/1.31.1/` (`ort-wasm-simd-threaded.wasm` and `.mjs`). A small
  `scripts/copy-ort.mjs` copies the runtime from `node_modules/onnxruntime-web/dist` at build time, and the files are
  gitignored. The runtime is then always the pinned version.
- Set `env.wasm.wasmPaths = "/ort/1.31.1/"` so ORT never reaches for a CDN.
- The model files are 1.9 MB in git. That is acceptable for a public Apache-2.0 model and avoids an R2 CORS setup.
  Do not use Git LFS: Vercel builds would need LFS enabled.
- **Checksums.**
  - A unit test (`packages/ocr-local/tests/models.test.ts`) recomputes the SHA-256 of the committed files and
    compares them with a constant.
  - At runtime the worker fetches with `fetch(url, { integrity: "sha256-<base64>" })`. A mismatch fails the fetch
    with a network error (https://developer.mozilla.org/en-US/docs/Web/API/RequestInit, confirmed).
  - The base64 values come from the hex LFS oids in B1.
- **Caching.** Add to `headers()` in `apps/web/next.config.ts`:
  `{ source: "/ocr/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }`,
  and the same for `/ort/:path*`.
  - The version in each path makes this safe.
  - Claimed, not checked: Vercel serves `public/` files with a must-revalidate default, so this override is needed.
  - Check `content-type: application/wasm` on `.wasm`, which `instantiateStreaming` requires, and brotli on the
    response in the preview deploy.
- **Docker image.** `public/` is copied into the standalone image, so the same paths work on Bun.

**Option 2: R2 public bucket on a custom domain.** Same paths, immutable `Cache-Control` set as object metadata, CORS
`GET` from our origins, and `connect-src` gains that origin. It is only worth it if Vercel bandwidth becomes a cost
item. `packages/storage` would hold the key layout. Not needed for v1.

### B5. CSP changes

Today the policy is **report-only** (`Content-Security-Policy-Report-Only` in `next.config.ts`). Its `script-src` is
`'self' 'unsafe-inline'` plus optional origins, `connect-src 'self'` plus optional origins, and `worker-src 'self'`.
It has no `'wasm-unsafe-eval'`.

| Directive                   | Change                                                            | Why                                                                                                                                                                                                                                                                                                                 |
| --------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `script-src`                | add `'wasm-unsafe-eval'`                                          | "If a page has a CSP header and `'wasm-unsafe-eval'` isn't specified in the `script-src` directive, WebAssembly is blocked from loading and executing" (MDN, https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src, confirmed). It allows WASM only, not JS `eval` |
| `worker-src`                | none (`'self'` already)                                           | Our worker is a same-origin module script from `/_next/static/...`. Do **not** allow `blob:`: we keep ORT's proxy worker off and use one thread, so ORT spawns no Blob workers                                                                                                                                      |
| `connect-src`               | none for same-origin hosting; add the R2 origin only for option 2 | ORT and our worker `fetch` the `.wasm` and `.onnx` files                                                                                                                                                                                                                                                            |
| `script-src` for the loader | none                                                              | ORT `import()`s `ort-wasm-simd-threaded.mjs` from `/ort/...`, which is same-origin                                                                                                                                                                                                                                  |

**Workers have their own CSP.** A worker is "not governed by the content security policy of the document" that made
it. It uses the CSP header on the worker script's own response, except `blob:` and `data:` workers, which inherit
(https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy, confirmed).

- Our worker chunk is served under `/_next/static/`, and `headers()` applies the policy to `/:path*`. So the worker
  gets the same global policy, and `'wasm-unsafe-eval'` must be in the global header.
- A per-route policy only on the try-it page would not reach the worker chunk. Add it globally inside
  `buildContentSecurityPolicy`, behind a flag like the others: `localOcr: boolean`, true when the feature ships.

**Impact now (report-only).** Nothing is blocked today. But without the keyword, every WASM compile on the try-it
page sends a violation report to `/api/csp-report`. Add the keyword in the same PR as the feature to keep the report
stream clean.

**Impact on a later switch to enforcing.**

- With the keyword in place, the switch does not break local OCR.
- The cost is that any script running on our pages may compile WASM. With `'unsafe-inline'` still in `script-src`
  (needed until nonces land), the extra exposure is small. Once nonces replace `'unsafe-inline'`, the keyword is the
  one remaining relaxation. Record that in the CSP comment.
- **Test before the switch.** Run the e2e local-OCR test with the header changed to enforcing in a test build. A
  failure then shows up as a test failure, not a silent no-op.

### B6. Architecture

```
apps/web/app/(public)/try/...page.tsx   (future public try-it page)
  └─ dynamic import on click ──> apps/web/lib/ocr-local/client.ts   (spawn worker, typed messages, timeout, cancel)
                                     └─ new Worker(new URL("./ocr.worker.ts", import.meta.url), { type: "module" })
                                          └─ @receipt-ocr/ocr-local   (runtime + pipeline)
                                               ├─ onnxruntime-web/wasm   (exact pin 1.31.1)
                                               └─ @receipt-ocr/vision    (homography, warpQuad, convexHull, components)
```

**Package boundary: a new `packages/ocr-local`, not `packages/vision`.**

- `packages/vision` must stay dependency-free and DOM-free. Its README and `docs/architecture/vision.md` make that an
  invariant, and the `bench:edges` bundle-size check assumes it. Putting onnxruntime-web there would break all of it.
- `packages/ai` is the server provider boundary (AI SDK). A browser runtime does not belong there.
- `packages/ocr-local` layout:
  - `src/post/`: pure TS (DB post-processing, `minAreaRect`, unclip, reading order, CTC decode, tensor packing). No
    ORT import, so Bun tests run without WASM.
  - `src/runtime.ts`: the only file importing `onnxruntime-web/wasm`. It creates sessions with
    `executionProviders: ["wasm"]`, `numThreads = 1` and `graphOptimizationLevel: "all"`.
  - `src/pipeline.ts`: `readReceipt(pixels, opts) => { lines: { text, conf, minConf, box }[], timings }`.
  - `src/models.ts`: paths, SHA-256 values and the version constant.
- It depends on `@receipt-ocr/vision` for geometry, and vision gains no dependency. If a geometry helper is generic,
  such as `minAreaRect` or component labelling, it goes in vision as pure code. Model-specific code stays in
  `ocr-local`.
- Add `@receipt-ocr/ocr-local` to `transpilePackages` in `next.config.ts`.
- Add a `docs/architecture/ocr-local.md` page and a diagram in the same PR, as AGENTS.md requires.

**Lazy loading.**

- Load nothing on page load. The page shows an "Also read the text on this device" button. The click runs
  `await import("@/lib/ocr-local/client")`, which starts the worker.
- Not in the signed-in app, and not in any shared layout chunk. Check that the route's first-load JS does not grow,
  using the Next build output.
- Optionally prefetch the runtime with `<link rel="prefetch">` when the button scrolls into view. Measure first.

**Worker protocol.** Messages are `init`, `read` (an `ImageBitmap` transferred, plus options), `cancel` and
`dispose`. Replies are `progress`, `result` and `error`, where `error` has a `kind` token (`no-wasm`, `no-simd`,
`model-integrity`, `oom`, `timeout`, `runtime`).

- The worker draws the bitmap with `OffscreenCanvas`, which Safari has supported since 16.4.
- The main thread sets a hard timeout: 20 s on a first run, 10 s warm. It terminates the worker on timeout.

**Fallback when WASM is unavailable.**

- Feature-detect before any download:
  - `typeof WebAssembly === "object"`
  - `WebAssembly.validate` on the 30-byte SIMD probe module (inline the bytes; no `wasm-feature-detect`
    dependency)
  - `typeof OffscreenCanvas === "function"`
  - `typeof Worker === "function"`
- If any check fails, or init fails, or it times out: hide the on-device option and say "On-device reading isn't
  supported in this browser." The server try-it path, if built, stays available.
- Never retry automatically after `oom`.
- Telemetry: the error `kind` only.

**Telemetry for B** (public page only, if built). Add a group `ocr_local` on the try-it event: `version` (token),
`ms_init`, `ms_read`, `lines` (int), `mean_conf` (number), `outcome` (token), `error_kind` (token). No text, no boxes.
Field audit: numbers and tokens, no PII.

### B7. Signals from lines and boxes (stay measured)

Possible uses, none proven:

- **"Is this a receipt."**
  - Candidate features: line count; share of lines with a decimal amount; a right-aligned column of amounts (box x
    positions); keywords such as TOTAL, TAX, VAT and CASH.
  - Limits: Latin only, so a Devanagari receipt looks like "not a receipt". SumoOCR also drops lines under 0.85
    confidence, so a faded receipt gives few lines.
  - The prior review decided to measure the non-receipt rate from `bad-image` failures before building any gate
    (`docs/archive/reviews/2026-11-07-two-tier-ocr.md`). That still holds. Use this only as a warning, never as a block, and
    only if B9 shows separation.
- **A better photo check.**
  - Mean line confidence and the share of detected boxes read above 0.85 measure "is the text readable" more
    directly than Laplacian variance.
  - This is the most plausible use, but it costs 4.7 MB and seconds on low-end phones. So it fits the public page,
    not the capture step.
  - Measure: does low mean confidence predict our server model's misses better than `photo_check.sharpness` does?
- **A text-layer hint to the server model.**
  - Sending OCR text **adds** text tokens. It does not remove image tokens unless the image is also sent smaller.
  - The prior plan rejected OCR-first pipelines on accuracy grounds (`docs/archive/plans/2026-11-06-extraction-cost-accuracy.md`).
  - Server cost is already about $0.0006 a read with Haiku 5.5.
  - Expected gain: none to small. Possible exception: very long receipts, where a smaller image plus text could
    keep accuracy at fewer tokens. Test only as an optional bench row ("image at long:1000 + OCR text" against "image
    at app prep"), never as a product change without that number.
- **Crop and orientation help.** The union of text boxes gives a tighter crop where `detectQuad` returns `none`
  (paper filling the frame). Box aspect ratios detect a sideways photo. Both need the model loaded, so the same
  caveat applies.

### B8. Risks

- **Accuracy on our traffic.**
  - Receipts are the model's weakest set (REPORT.md: "Receipts and low-resolution scans are its weakest pages",
    claimed).
  - There are no phone-photo or thermal results.
  - There is no Devanagari: the 758 classes are Latin (confirmed from `rec.classes.json`).
- **New and small project.** Created 2026-12-01, with one release and 12 stars. Pin the commit `09471fb` and the
  hashes, and do not track `main`.
- **Port drift.** Our TS pipeline will not match Python byte for byte. The parity check in B9 is required.
- **Size.** 4.7 MB per first visit is large for a marketing page. Keep it strictly opt-in.

### B9. One-day spike plan

**Setup** (morning, about 2 h). Throwaway worktree `spike/ocr-local`, never merged as is.

1. Add `onnxruntime-web@1.31.1`. Install with `bun install` in the lockfile's frozen mode after adding it. It is 39
   days old, so it passes `minimumReleaseAge`.
2. Copy the model files from the GitHub release commit. Then:
   - verify both SHA-256 values against B1;
   - check that each file parses as ONNX protobuf (`onnx.checker` in a throwaway Python venv outside the repo, run
     with `python -I`);
   - list the ops and check `Gelu` with opset 20 is there.
3. Run Python `sumoocr` 1.0.0 in the same venv on the bench images, to get reference lines (text, conf and box) for
   parity.

**Port** (about 3 h). Write `src/post/*`: DB post-processing, `minAreaRect`, analytic unclip, reading order and CTC
decode. Port the defaults with orientation, levelling and adaptive mode off. Add Bun unit tests on tiny synthetic
probability maps and on a recorded `probs` tensor from Python.

**Measure** (afternoon, about 3 h). Use a bare test page in the worktree that loads the worker. The test images are:

- `packages/bench/fixtures/*.png` (15 synthetic);
- `packages/bench/fixtures-real/{cord,commons}` (9 real);
- 20 or more Latin-script receipts from the private set (local only; results kept outside the repo).

| #   | Measurement                            | How                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Go                                                                                                    | No-go                                                                        |
| --- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | Runtime loads                          | ORT web 1.31.1 creates both sessions, `numThreads=1`, page **not** cross-origin isolated, CSP **enforcing** with `'wasm-unsafe-eval'`                                                                                                                                                                                                                                                                                                                    | Both sessions load with no CSP violation                                                              | Any op unsupported, or a violation that needs more than `'wasm-unsafe-eval'` |
| 2   | Download size                          | DevTools network, cold cache, brotli on (from `next start` or a Vercel preview)                                                                                                                                                                                                                                                                                                                                                                          | Total of 5.0 MB or less (runtime + models + glue)                                                     | Over 6 MB                                                                    |
| 3   | Cold start                             | Click to first result: fetch, compile, sessions and first read. Desktop Chrome, and a low-end Android (Moto G or Galaxy A1x class) on throttled "Fast 4G"                                                                                                                                                                                                                                                                                                | 3 s or less desktop; 10 s or less low-end                                                             | Over 6 s desktop, or over 20 s low-end                                       |
| 4   | Warm ms per receipt                    | Median and p90 over the set, detector at 1,280 px on the straightened crop; split detect, post-processing, crop and recognise                                                                                                                                                                                                                                                                                                                            | Median 1 s or less desktop, 4 s or less low-end; p90 under 2x median                                  | Median over 2 s desktop or over 8 s low-end                                  |
| 5   | Peak memory                            | `performance.measureUserAgentSpecificMemory()` (needs isolation, so use a test-only isolated page) or Chrome task manager for the worker; iPhone via Safari Web Inspector                                                                                                                                                                                                                                                                                | 300 MB or less in the worker; no tab kill on a 3 GB Android or an iPhone 11                           | A tab kill or over 500 MB                                                    |
| 6   | Parity with Python                     | Same images: line-level match (box IoU 0.5 or more) and CER between TS and Python text                                                                                                                                                                                                                                                                                                                                                                   | 95% or more of Python's lines matched; CER difference 0.5 points or less                              | Under 90% matched                                                            |
| 7   | Word accuracy against our server model | (a) **Key-token recall**: share of ground-truth values found in the OCR text after normalising spaces and case. Values are the total, tax, date as printed (`_meta.printedDates`) and item prices from each fixture `.json`. (b) **Word F1 against a reference transcription**: our server model (Sonnet 5.5) asked to transcribe all text, hand-corrected on 10 receipts. Report both for SumoOCR tiny, and (a) for the server extraction as a baseline | Key-token recall 90% or more for totals and 80% or more overall on Latin receipts; word F1 85 or more | Total recall under 80%, or word F1 under 75                                  |
| 8   | Confidence as a signal                 | Correlate mean line confidence with the server model's misses and `bad-image` on the private set                                                                                                                                                                                                                                                                                                                                                         | AUC 0.75 or more in separating failed reads                                                           | AUC under 0.65                                                               |

**Decision.**

- **Go** for a public "read text on this device" option only if checks 1 to 7 pass. Even then it is a secondary
  feature beside the server try-it, not a replacement.
- **Go** for using confidence as a photo-quality signal only if check 8 passes.
- Write the results to `docs/research/` with the numbers, and update `docs/status.md`.
- If check 1, 2 or 7 fails, stop. Record why, and keep only the photo check (A).

---

## Sources

Repo (read at `2dc1d11`):

- `AGENTS.md`
- `packages/vision/{README.md,package.json,src/**,tests/**,bench/run.ts,bench/scene.ts}`
- `docs/architecture/vision.md`
- `apps/web/lib/capture/{render.ts,edges.ts}`
- `apps/web/components/capture/{review-sheet.tsx,camera-sheet.tsx}`
- `apps/web/lib/upload-telemetry.ts`
- `apps/web/lib/csp.ts`
- `apps/web/next.config.ts`
- `packages/core/src/telemetry/schema.ts`
- `packages/bench/{README.md,package.json,fixtures,fixtures-real/README.md}`
- `bunfig.toml`
- `docs/research/2026-12-04-tiny-ocr-models-playground.md`

External:

- https://github.com/docsumo/sumoOCR-tiny (`sumoocr/det.py`, `rec.py`, `ocr.py`, `backend.py`, `models/config.json`,
  `models/rec.classes.json`, `NOTICE`, `README.md`, `REPORT.md`, `pyproject.toml`), read through `gh api`
- https://huggingface.co/docsumo/sumoOCR-tiny and https://huggingface.co/api/models/docsumo/sumoOCR-tiny/tree/main
- https://github.com/docsumo/sumoOCR-tiny/blob/main/REPORT.md
- https://pypi.org/pypi/sumoocr/json
- https://registry.npmjs.org/onnxruntime-web
- https://data.jsdelivr.com/v1/packages/npm/onnxruntime-web@1.31.1
- https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ (HEAD only, for compressed sizes)
- https://onnxruntime.ai/docs/tutorials/web/env-flags-and-session-options.html
- https://onnxruntime.ai/docs/tutorials/web/deploy.html
- https://onnxruntime.ai/docs/build/web.html
- https://github.com/WebAssembly/website/blob/main/features.json
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy
- https://developer.mozilla.org/en-US/docs/Web/API/RequestInit
- https://www.paddleocr.ai/v3.7.0/en/version3.x/inference_deployment/cross_platform/browser.html
- npm registry pages for `@paddleocr/paddleocr-js`, `ppu-paddle-ocr`, `ppu-ocv`, `paddleocr-js`, `client-side-ocr`,
  `esearch-ocr`, `@gutenye/ocr-browser`, `@gutenye/ocr-common` and `paddleocr` (https://registry.npmjs.org/<name>)
- https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr , https://github.com/xushengfeng/eSearch-OCR ,
  https://github.com/gutenye/ocr , https://github.com/x3zvawq/paddleocr.js , https://github.com/siva-sub/client-ocr
- https://bugzilla.mozilla.org/show_bug.cgi?id=1939943
- https://web.dev/blog/webgpu-supported-major-browsers
- https://bibbase.org/network/publication/pechpacheco-cristbal-chamorromartnez-fernndezvaldivia-diatomautofocusinginbrightfieldmicroscopyacomparativestudy-2000
- https://limnologia.net/documentos/limnetica/limnetica-20-1-p-143.pdf
