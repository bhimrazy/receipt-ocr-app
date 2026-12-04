# Plan: photo check and a public receipt-to-CSV page

2026-12-04. Sources:
[product research](../research/2026-12-04-public-try-it-page-product.md),
[technical design](../research/2026-12-04-photo-check-and-browser-ocr-tech.md),
[tiny OCR models note](../research/2026-12-04-tiny-ocr-models-playground.md).

## Goal

Let a visitor see a real result before signing up, and warn users about bad photos before they spend a read.

## Decisions taken

- **Owner decision (2026-12-04): every signed-out page and free tool runs entirely in the browser.** It never calls our
  API or any server model. The public `/receipt-to-csv` page is therefore on-device only: photo check, then SumoOCR
  tiny OCR in the browser, then a rule-based best guess at merchant, date and total from the lines, then copy text
  and CSV export, then an upsell to sign up for AI extraction. This replaces the earlier "no in-browser OCR tier"
  decision.
- With no server reads on the public page, these earlier decisions are dropped: Turnstile, per-IP and pool limits,
  the `ocr_rounds.plan = 'public'` migration, public model choice, counting non-receipts against a limit, the kill
  switch, and the privacy-policy line for public reads.
- OCRia-nano-1 is excluded: its licence bars use in a competing OCR or extraction service.
- The photo check warns and never blocks.
- `packages/ocr-local` stays model-agnostic: one `ModelDescriptor` per model (files, checksums, input rules,
  character set, script coverage, licence), so a second PP-OCR-family model (for example a multilingual or
  Devanagari recogniser) can be added later as an option.

## Steps

| #   | Step                                                                                                                                                                                            | Size | Needs the owner      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------- |
| 1   | Photo check in `packages/vision/src/quality/` (sharpness, exposure, glare, inside the receipt quad), `bench:quality` script, warning in the capture review sheet, `photo_check` telemetry group | S    | No                   |
| 2   | Threshold calibration on labelled photos; the warning ships only at 5% or fewer false warnings on good photos (10% on faded thermal) and at least half of bad photos caught                     | S    | No                   |
| 3   | SumoOCR tiny spike: `packages/ocr-local`, onnxruntime-web, CSP `'wasm-unsafe-eval'`, dev harness, measurements below                                                                            | S    | Done (draft PR)      |
| 4   | Public `/receipt-to-csv`, on-device only: photo check, on-device OCR, rule-based merchant, date and total, copy text, CSV download, sample receipt button, sign-up upsell                       | M    | Yes, decisions below |
| 5   | Low-end device check before launch (see the verdict), and a third-party notices line for the model                                                                                              | S    | No                   |

## Owner decisions for step 4 (recommended default first)

1. URL `/receipt-to-csv`.
2. Images only, no PDFs.
3. A result is not carried into a new account; after sign-up the user uploads again.
4. No attribution line inside the CSV.
5. Landing hero gets "Try it on a receipt" as the second button.
6. Telemetry, if any: anonymous events with a per-page-load random id, no cookie, and no receipt text, boxes or
   amounts (only `ocr_local` timings, line count and an outcome token).
7. Success: at least 5% of completed reads lead to a sign-up within 8 weeks of indexing. Kill: under 2% and under 10
   sign-ups.

Server cost of the public page is zero: nothing is uploaded and no model is called.

## On-device OCR spike results (2026-12-04)

The spike is `packages/ocr-local` plus the harness `/dev/ocr-local`. The harness runs in development and on Vercel
preview builds with `OCR_LOCAL_HARNESS=1`, and is a 404 in production. It runs SumoOCR tiny 1.0.0 (revision
`09471fb`) on `onnxruntime-web` 1.31.1, one WASM thread, in a module worker, on a page that is not cross-origin
isolated. The worker draws each image at 2,560 px on the long side at most and detects pages taller than 2.5 widths in
overlapping tiles ([architecture](../architecture/ocr-local.md#pipeline-limits)).

Test set: the 14 synthetic receipts in `packages/bench/fixtures` and the 9 licensed real photos in
`packages/bench/fixtures-real` (CORD and Wikimedia Commons). No private receipts. Desktop figures are from an Apple M4
laptop in Chrome. Parity and accuracy use the reference's settings: orientation, box levelling and the adaptive second
detector pass are off on both sides.

| #   | Check (B9)                   | Result                                                                                                                                                                                                                                                                                                                                                                                                                 | Threshold (go / no-go)                     | Verdict                                           |
| --- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------- |
| 1   | Runtime loads                | Both models load and run; all ops are standard `ai.onnx` opset 20, including `Gelu(approximate=tanh)`. On a production build (`next start`, harness flag on) with the CSP made enforcing for the test: the same-origin worker bootstrap, the hashed `/_next/static/media/ort-wasm-simd-threaded.*.wasm` and both models load, a 12 MP photo reads, and the console shows no violation. Not yet run on a Vercel preview | all load, no violation beyond the keyword  | Go (local production build)                       |
| 2   | Download size                | Raw: WASM 14.8 MB, models 1.90 MB, JS 31 KB. `next start` sends `.onnx` (`application/octet-stream`) and `.wasm` uncompressed. If the CDN compresses the WASM (2.80 MB measured on a CDN before) but not the models: about 4.7 MB. Both brotli: 3.68 MB. Neither: 16.7 MB                                                                                                                                              | 5.0 MB or less / over 6 MB                 | Go only if the CDN compresses `.wasm`; unverified |
| 3   | Cold start                   | Click to first result: 0.95 s on desktop from the local production build. 8.3 s with DevTools "Fast 4G" from the dev server. Low-end phone not measured                                                                                                                                                                                                                                                                | 3 s desktop, 10 s low-end / 6 s, 20 s      | Go desktop; low-end open                          |
| 4   | Warm time per receipt        | Desktop worker: median 254 ms over all 23, real photos median 707 ms (p90 784 ms). A 2,856 x 3,879 photo read at 1,885 x 2,560 on the production build: 1.24 s median of 3, 53% detector. Low-end proxy: see below                                                                                                                                                                                                     | 1 s desktop, 4 s low-end / 2 s, 8 s        | Go desktop; low-end open                          |
| 5   | Peak memory                  | No browser was measured against the threshold and no phone was tried. Desktop Chrome renderer RSS (page and worker together): 228 MB after a reload, 380 MB after three reads of the 12 MP photo. Bun proxy (same WASM build): heap about 160 to 200 MB, process RSS 257 to 322 MB, straddling the line                                                                                                                | 300 MB / tab kill or over 500 MB           | Unverified                                        |
| 6   | Parity with Python           | 640 of 646 reference lines matched (99.1%, box IoU 0.5 or more); 618 matched lines identical (96.6%). CER 0.37% counts matched lines only: the 6 unmatched lines are not in it                                                                                                                                                                                                                                         | 95% matched, CER 0.5 points / under 90%    | Go                                                |
| 7   | Accuracy                     | Key-token recall over all 23: totals 22 of 23, tax 18 of 19, dates 20 of 20, item prices 133 of 135; overall 193 of 197 (98%). Real photos (n = 9): totals 8 of 9, overall 79 of 83 (95%). Identical to the Python reference. Lenient: a value counts if it appears anywhere in the text, not next to its label; separators must fit (`5` does not match 5.50, `228` does not match 22.80). Word F1 not measured       | totals 90%, overall 80% / totals under 80% | Go on a small, lenient set                        |
| 8   | Confidence as a photo signal | Not measured: needs the private set and the server model's misses                                                                                                                                                                                                                                                                                                                                                      | AUC 0.75                                   | Not measured                                      |

**Long receipts.** The 14 synthetic receipts stacked into one 420 x 5,429 px page: in one pass the detector saw it at
96 x 1,280 and read 5 lines and 0 of 114 key tokens; in tiles it read 334 lines (the same as reading them one by one)
and 114 of 114, in 4.8 s on desktop.

**Low-end proxy (check 4).** DevTools CPU throttling slows the page's main thread, not a dedicated worker: at 6x the
worker run was only 1.3x slower, so that number is not a proxy. The harness has a main-thread mode for this. With 6x
throttling on the main thread, real photos took a median 11.8 s (p90 12.4 s). The main thread was already 2.4x slower
than the worker unthrottled, and throttling multiplied it by about 6.5, so scaling the worker's 707 ms by 6.5 gives
about 4.6 s. Both are proxies, not a phone: 4.6 s sits between the go (4 s) and no-go (8 s) lines.

**What the measurements show for the page build.**

- The recogniser often reads `22,800` as `22, 800` (the space bias), and a total can split into two boxes
  (`583.` and `968`). The rule-based field guess must join a number across a space after a separator and across
  neighbouring boxes on a line.
- Chinese text (the Hong Kong bill) is not read at all, as expected from the Latin-only classes.
- Lower detector resolution is the main lever for slow devices: cap the long side at 960 px when the first read is
  slow or `navigator.deviceMemory` is 2 or less, and feed the straightened receipt crop, not the whole photo.

**Verdict: go in development only.** Checks 1, 6 and 7 pass, and 3 and 4 pass on desktop. Download size (2) depends on
CDN compression, and memory (5) and every low-end figure are unmeasured. The launch gate, before step 4 ships:

1. Deploy a preview with `OCR_LOCAL_HARNESS=1` set for Preview only, and check `curl -sI -H 'Accept-Encoding: br, gzip'`
   on the `.wasm` and both `.onnx` files. If the WASM is not compressed, serve it so it is, or check 2 fails.
2. On that preview (HTTPS, so `crypto.subtle` works), run the harness on a mid-range Android phone (Moto G or Galaxy
   A1x class) and an iPhone 11 or newer, and record cold start, warm median and whether the tab survives. Locally, an
   Android phone can use `adb reverse tcp:3011 tcp:3011` and `http://localhost:3011/dev/ocr-local` instead.
3. Measure the worker's memory on the phone (Safari Web Inspector timelines, Chrome remote debugging). Over 300 MB:
   lower the input cap before launch.
4. If the low-end median is over 8 s, try the detector at 960 px; if still over, keep the page desktop-first with a
   "this may be slow on your phone" note instead of dropping it.

Confidence as a photo-quality signal (check 8) stays a no-go until it is measured.
