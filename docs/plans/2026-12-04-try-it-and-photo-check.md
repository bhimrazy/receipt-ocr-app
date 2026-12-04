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

The spike is `packages/ocr-local` plus the development harness `/dev/ocr-local` (a 404 in production builds). It runs
SumoOCR tiny 1.0.0 (revision `09471fb`) on `onnxruntime-web` 1.31.1, one WASM thread, in a module worker, on a page
that is not cross-origin isolated. Orientation, box levelling and the adaptive second detector pass are left out.

Test set: the 14 synthetic receipts in `packages/bench/fixtures` and the 9 licensed real photos in
`packages/bench/fixtures-real` (CORD and Wikimedia Commons). No private receipts. Desktop figures are from an Apple M4
laptop in Chrome.

| #   | Check (B9)                   | Result                                                                                                                                                                                                                                                                                                                                                                      | Threshold (go / no-go)                     | Verdict                  |
| --- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------ |
| 1   | Runtime loads                | Both models load and run; all their ops are standard `ai.onnx` opset 20, including `Gelu(approximate=tanh)`. Not isolated, `numThreads = 1`, no proxy worker. The OCR run adds no CSP report: the only reports on the dev page are `'unsafe-eval'` ones from Next's dev mode, present before any OCR runs; the ORT bundle has no `eval`. CSP was report-only, not enforcing | all load, no violation beyond the keyword  | Go                       |
| 2   | Download size                | 3.68 MB brotli (quality 11) for runtime WASM 2.39 MB, models 1.34 MB and JS 31 KB; about 4.1 MB with the CDN's measured 2.80 MB WASM. 16.1 MB raw                                                                                                                                                                                                                           | 5.0 MB or less / over 6 MB                 | Go                       |
| 3   | Cold start                   | Click to first result: 0.98 s on desktop, localhost. 8.3 s on desktop with the DevTools "Fast 4G" preset from the dev server, whose compression was not checked. Low-end phone not measured                                                                                                                                                                                 | 3 s desktop, 10 s low-end / 6 s, 20 s      | Go desktop; low-end open |
| 4   | Warm time per receipt        | Desktop, in the worker: median 254 ms over all 23, p90 782 ms. Real photos only (detector at 1,280 px): median 707 ms, p90 784 ms. About 60% of a photo's time is the detector. Low-end proxy: see below                                                                                                                                                                    | 1 s desktop, 4 s low-end / 2 s, 8 s        | Go desktop; low-end open |
| 5   | Peak memory                  | Bun proxy (same ORT WASM build): WASM heap plus live buffers about 160 MB after a 1,280 px read and 200 MB after a 12 MP photo; process RSS 257 to 322 MB including Bun's own runtime. Turning the CPU memory arena off changed nothing. The browser worker itself was not measured, and no phone was tried                                                                 | 300 MB / tab kill or over 500 MB           | Likely go; unverified    |
| 6   | Parity with Python           | 640 of 646 reference lines matched (99.1%, box IoU 0.5 or more), 96.2% of matched lines identical, CER 0.39% against the Python `sumoocr` 1.0.0 output with the same settings                                                                                                                                                                                               | 95% matched, CER 0.5 points / under 90%    | Go                       |
| 7   | Accuracy                     | Key-token recall over all 23: totals 22 of 23 (96%), tax 18 of 19, dates 20 of 20, item prices 133 of 135; overall 193 of 197 (98%). Real photos alone: totals 8 of 9, overall 79 of 83 (95%). Identical to the Python reference, so misses are the model's. Word F1 against a hand-corrected transcription was not measured                                                | totals 90%, overall 80% / totals under 80% | Go (word F1 open)        |
| 8   | Confidence as a photo signal | Not measured: needs the private set and the server model's misses                                                                                                                                                                                                                                                                                                           | AUC 0.75                                   | Not measured             |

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

**Verdict: go for step 4, with a condition.** Checks 1, 2, 6 and 7 pass, and 3 to 5 pass on desktop. The low-end
figures are unproven: before the page launches, run the harness on a mid-range Android phone (Moto G or Galaxy A1x
class) and an iPhone 11 or newer, with the detector at 1,280 and 960 px, and check that the tab survives. If the
low-end median is over 8 s at 960 px, keep the page desktop-first and show a "this may be slow on your phone" note
instead of dropping it. Confidence as a photo-quality signal (check 8) stays a no-go until it is measured.
