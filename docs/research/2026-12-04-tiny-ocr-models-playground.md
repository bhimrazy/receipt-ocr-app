# Research: a public playground, free tool or on-device OCR feature

2026-12-04. Question from the owner: after reading two posts about small OCR models, can we add a playground, free
tool or client-side feature to the public site that people try on their own device? Nothing was installed,
downloaded or run. Vendor figures are marked as claims. Repo facts come from reading `main` at `fba00d6`.

Posts:

- Docsumo, "Introducing SumoOCR tiny" (2026-12-01): https://www.docsumo.com/blog/introducing-sumoocr-tiny
- LlamaIndex, "Introducing OCRia-nano-1": https://www.llamaindex.ai/blog/introducing-ocria-nano-1

## Verdict

Do not build an in-browser OCR playground on either model. Both are classic line OCR (detect lines, read text).
They return text and boxes, not merchant, date, items and totals. Our product sells the fields and the checks, so a
text-only demo would show visitors a weaker thing than we sell. SumoOCR tiny reads Latin script only, and its own
report calls receipts its weakest pages. OCRia-nano-1's licence bars use in any product that competes with LlamaParse
or LlamaCloud, at any company size, and a receipt OCR service is plausibly one.

What does make sense, in order:

1. **On-device photo check** (sharpness, darkness, receipt outline) in the capture review step. Our own code on
   `packages/vision`, no model, no dependency. Size S. Already the "Next" item in the 2026-11-07 two-tier review.
2. **Free no-signup "receipt to CSV" tool** at a public route, running our real server extraction with a small
   anonymous cap. This is the market review's channel item 1. Size M. It is the "try it" visitors need, and it
   shows the real product.
3. **A one-day spike, not a feature:** score SumoOCR tiny on our bench set and time it in a browser, to learn whether
   its line confidences predict the reads our models fail. Ship nothing from it unless that number is good.

Not worth it now: a fully in-browser field playground, a tiny model as a server provider in `packages/ai`, and a
standalone crop/deskew tool. A comparison page is fine later, but only with our own measured numbers.

## 1. The two models

### SumoOCR tiny (Docsumo)

| Fact           | Value                                                                                                                                                                          | Status                                | Source                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------------- |
| What it is     | Text detector plus line recognizer, retrained from PP-OCRv6 tiny                                                                                                               | Confirmed on model card               | https://huggingface.co/docsumo/sumoOCR-tiny                                           |
| Parameters     | 1.04M total (detector 0.43M, recognizer 0.61M)                                                                                                                                 | Model card                            | https://huggingface.co/docsumo/sumoOCR-tiny                                           |
| Files          | `det.onnx` 0.7 MB, `rec.onnx` 1.1 MB, both INT8 QDQ, opset 20; `rec.classes.json` (758 classes), `config.json`                                                                 | Model card                            | https://huggingface.co/docsumo/sumoOCR-tiny , https://github.com/docsumo/sumoOCR-tiny |
| Weights format | Plain ONNX. No pickle (`.pt`, `.pth`, `.pdparams`) listed                                                                                                                      | Model card                            | https://huggingface.co/docsumo/sumoOCR-tiny                                           |
| Licence        | Apache-2.0, with PaddleOCR attribution in `NOTICE`                                                                                                                             | Model card and repo                   | https://github.com/docsumo/sumoOCR-tiny                                               |
| Input          | Detector: long side capped at 1,280 px (up to 2,400 px in adaptive mode). Recognizer: line crops 40 px high, BGR, normalised to [-1, 1], shape 1x3x40xW                        | Model card                            | https://huggingface.co/docsumo/sumoOCR-tiny                                           |
| Output         | Per line: `text`, `conf` (0 to 1), `box` (four points), in reading order. Lines under 0.85 confidence dropped by default. No fields, tables or layout                          | Model card and post                   | https://huggingface.co/docsumo/sumoOCR-tiny                                           |
| Scripts        | English and European Latin-script languages. No Devanagari, Cyrillic, Arabic, CJK                                                                                              | Model card                            | https://huggingface.co/docsumo/sumoOCR-tiny                                           |
| Handwriting    | Not trained or measured                                                                                                                                                        | Post                                  | https://www.docsumo.com/blog/introducing-sumoocr-tiny                                 |
| Runtime        | Python package; ONNX Runtime or OpenVINO, CPU only                                                                                                                             | Repo                                  | https://github.com/docsumo/sumoOCR-tiny                                               |
| Browser build  | None. No JS, onnxruntime-web or WASM example. The detector post-processing and the CTC decode live in the Python package, so a browser port means rewriting them in TypeScript | Repo; port effort is our inference    | https://github.com/docsumo/sumoOCR-tiny                                               |
| Adoption       | 12 GitHub stars, downloads not tracked on the Hub                                                                                                                              | Repo and Hub page, checked 2026-12-04 | https://github.com/docsumo/sumoOCR-tiny                                               |

Benchmark claims. All measured by Docsumo, on a Mac mini M4, one core, in a Linux arm64 container. x86 not measured.
Scoring is case-insensitive bag-of-words F1, which ignores reading order
(https://huggingface.co/docsumo/sumoOCR-tiny/blob/main/REPORT.md):

- SROIE (347 scanned receipts): word F1 91.3. Indra 89.2, OCRia-nano-1 87.0, Tesseract 5 75.0.
- Numbers F1 on SROIE (amounts, dates, codes): 89.7. That is the same as plain PP-OCRv6 tiny rec in their pipeline.
- Line-level CER on receipt lines: 2.93% for SumoOCR tiny against 2.62% for the base PP-OCRv6 tiny. The base model
  reads receipt lines slightly better.
- Speed: 281 ms a page mean, 546 ms P90, 151 ms on SROIE pages. Native CPU, not browser.
- The report says: "Receipts and low-resolution scans are its weakest pages." No result for phone photos or faded
  thermal paper.

What this means for us: about 1 in 10 numbers on clean scanned receipts is wrong or missing, before any field
logic. SROIE is scans, not phone photos. Our real traffic is phone photos, and some of it is Nepali.

### OCRia-nano-1 (LlamaIndex)

| Fact                     | Value                                                                                                                                                                                                                         | Status                                                | Source                                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| What it is               | Seven small models: line detector, script router, four recognizers (Latin, world, RTL, CJK), LayoutNet for tables                                                                                                             | Model card                                            | https://huggingface.co/llamaindex/OCRia-nano-1                                                                    |
| Parameters               | 8.1M total; OCR stack about 3.9M; LayoutNet 4.27M                                                                                                                                                                             | Model card                                            | https://huggingface.co/llamaindex/OCRia-nano-1                                                                    |
| Files                    | ONNX files plus `tablenet.bin`. No pickle listed                                                                                                                                                                              | Model card                                            | https://huggingface.co/llamaindex/OCRia-nano-1                                                                    |
| Browser                  | Yes, through `@llamaindex/liteparse-wasm` (`OcriaNano.fromUrl()`), run on tract in WASM, single thread. Smallest setup (Latin, no layout) about 1.5 MB; LayoutNet adds 17 MB. Vendor says 1 to 4 s a scanned page on a laptop | LlamaIndex docs                                       | https://developers.llamaindex.ai/liteparse/guides/browser-usage/ , https://huggingface.co/llamaindex/OCRia-nano-1 |
| Output                   | Markdown, JSON (text, boxes, confidence), or plain text. No receipt fields                                                                                                                                                    | Post and card                                         | https://www.llamaindex.ai/blog/introducing-ocria-nano-1                                                           |
| Receipts                 | Not mentioned in the post                                                                                                                                                                                                     | Post                                                  | https://www.llamaindex.ai/blog/introducing-ocria-nano-1                                                           |
| Benchmarks               | ParseBench-2 59.2 (LlamaIndex's own benchmark and scorer); 426 ms a page on one core                                                                                                                                          | Vendor claim; the post names no independent evaluator | https://www.llamaindex.ai/blog/introducing-ocria-nano-1                                                           |
| On receipts, per Docsumo | SROIE word F1 87.0, numbers F1 83.2                                                                                                                                                                                           | A competitor's measurement                            | https://huggingface.co/docsumo/sumoOCR-tiny/blob/main/REPORT.md                                                   |

**Licence: a blocker for us.** The weights use a modified Open RAIL-M licence
(https://huggingface.co/llamaindex/OCRia-nano-1/blob/main/LICENSE):

- Free for personal and commercial use only under $2M revenue and under $2M total funding (Attachment A, 2(a), 2(b)).
- Attachment A, 2(c): no use "to provide, or as part of, a Competing Service, whatever Your revenue or funding,
  except for Research Purposes". 1(o) defines a Competing Service as anything that "competes with any product or
  service offered by Licensor or its affiliates, including LlamaParse and LlamaCloud".
- A receipt OCR SaaS extracting fields from documents is close enough to LlamaExtract and LlamaParse that we should
  treat it as covered. Using it on our public site, even as a free tool, is "as part of" our service.
- Shipping it to browsers is also Distribution under the licence: it needs the licence text passed on, a link, and
  the use restrictions flowed down (sections 4, 7, 8).

So OCRia-nano-1 is out for anything public. Research use in `packages/bench` is allowed by the licence, but there is
no reason to prefer it over SumoOCR tiny, which scores higher on receipts in the one comparison we have.

### Browser runtime facts that apply to any small ONNX model

- PaddleOCR has an official browser SDK on onnxruntime-web (WASM, optional worker, WebGPU mentioned) that takes custom
  ONNX detector and recognizer pairs. Threaded WASM or WebGPU needs COOP/COEP headers.
  https://www.paddleocr.ai/v3.7.0/en/version3.x/inference_deployment/cross_platform/browser.html
- Community packages exist too (`ppu-paddle-ocr`, `ffocr`), unvetted: https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr
- INT8 QDQ models on the WebGPU backend: no clear documentation found. One Mozilla bug report says int8 is very slow
  on WebGPU (https://bugzilla.mozilla.org/show_bug.cgi?id=1939943). For a 1 MB model the WASM backend is the safer
  target anyway. Unverified until a spike runs.
- WebGPU availability: Safari 26 on iOS 26; Chrome on Android 12+ with Qualcomm or ARM GPUs; Firefox on Android not
  yet (web.dev, November 2025): https://web.dev/blog/webgpu-supported-major-browsers . A tiny model does not need
  WebGPU, which is a point in its favour.
- Small VLMs that could return fields in a browser exist (Florence-2 and SmolVLM-256M on transformers.js with WebGPU),
  but they are hundreds of MB and have no receipt accuracy numbers:
  https://huggingface.co/posts/Xenova/581079116072653 ,
  https://huggingface.co/spaces/HuggingFaceTB/SmolVLM-256M-Instruct-WebGPU . Download size not confirmed.
- Our CSP (`apps/web/lib/csp.ts`) has no `'wasm-unsafe-eval'` in `script-src`. It is report-only today, so WASM
  would run, but the day it is enforced any WASM feature breaks unless that source is added.

## 2. What our app already does

- Extraction is a server call through `packages/ai` to VLM providers (Anthropic, Google, Groq, OpenAI), returning a
  structured receipt (merchant, dates with Bikram Sambat handling, items, tax, service charge, discount, totals,
  review reasons). The chain is availability fallback (`packages/core/src/ocr.ts`).
- Measured cost: Haiku 5.5 about $0.0006 a receipt, Flash-Lite about $0.0014 (`docs/archive/reviews/2026-11-07-two-tier-ocr.md`).
- In the browser already: photo shrinking and re-encoding (`apps/web/lib/upload-prep.ts`), receipt edge detection,
  warp and auto-crop from `packages/vision` (pure TypeScript, no dependencies) used by `apps/web/lib/capture/*` and
  the crop editor, filters and a loupe.
- Not built: the on-device sharpness and darkness check. No `sharpness` or Laplacian code in `apps/web/lib` or
  `packages/vision`.
- Quotas (`packages/core/src/plans.ts`): Free 50 a month and 20 a day per workspace, a 300 a day pool for all Free
  workspaces, plus the `OCR_DAILY_CAP` fuse. First 5 failed reads a day are free.
- Public site: landing page, `/pricing`, `/use-cases/[slug]`, `llms.txt`. No try-it or free tool. The market review
  (`docs/archive/reviews/2026-11-06-market.md`, section 4) ranked a free no-signup `/receipt-to-excel` tool first for
  distribution: "receipt to excel / csv" has medium competition and do-it-now intent.
- Prior decisions that still hold: no OCR-first pipeline, tesseract.js not worth it as a gate, and the non-receipt
  rate should be measured from `bad-image` failures before building a gate
  (`docs/archive/reviews/2026-11-07-two-tier-ocr.md`, `docs/archive/plans/2026-11-06-extraction-cost-accuracy.md`).
- The product serves Nepal and multi-currency users. Devanagari receipts are part of the bench set. Both tiny models'
  Latin recognizers cannot read them (OCRia-nano-1's "world" recognizer claims more scripts, but it is licence-blocked).

## 3. Options

| Option                                                                      | User value                                                                   | Our cost                                                                                                                                                                                       | Accuracy risk on real receipts                                                                                                | Licence risk                                                      | Abuse risk                                                                                     | Effort                                   | Ties to signups                                                                                                     |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| (a) In-browser playground on a tiny model, "image never leaves your device" | Low to medium. Visitors see raw text lines, not fields. A true privacy story | 2 MB model plus about 5 to 10 MB onnxruntime-web WASM per visitor (size to measure); a TypeScript port of detector post-processing and CTC decode; our own field heuristics for any field view | High. Receipts are SumoOCR's weakest set; about 10% of numbers wrong on clean scans (vendor); no Devanagari; no photo results | SumoOCR: low (Apache-2.0, keep NOTICE). OCRia-nano: high, blocked | None on our servers                                                                            | M for text only; L with field heuristics | Weak. It demos a worse product than the one we sell, and "try the real one" then means uploading anyway             |
| (b1) Free receipt-to-CSV tool on our server extraction                      | High. The real fields and a CSV, in seconds, no account                      | About $0.0006 to $0.0014 a read; a public route with Turnstile and per-IP and global caps; no storage needed                                                                                   | Same as the product (measured on our bench)                                                                                   | None new                                                          | Medium: free AI proxy, scraping. Covered by Turnstile, caps, the existing non-receipt handling | M                                        | Strong. "Save this and your history: sign up" right after a working result. SEO page for a medium-competition query |
| (b2) Free crop/deskew or "receipt to clean PDF" tool on `packages/vision`   | Low. Phone scanner apps already do this                                      | Near zero; code exists                                                                                                                                                                         | None for OCR; edge detection is measured in `docs/plans/2026-11-12-edge-detection.md`                                         | None                                                              | None                                                                                           | S to M                                   | Weak. Searchers want a scanner app, not our product                                                                 |
| (b3) Bikram Sambat to AD date converter on `packages/calendar`              | Medium for Nepali users                                                      | Near zero; client-side                                                                                                                                                                         | None if the table is right; the yearly table update is already a runbook item                                                 | None                                                              | None                                                                                           | S                                        | Weak to medium. A different audience (general Nepali public). Only as a cheap long-tail page                        |
| (b4) Receipt quality checker as a standalone page                           | Low on its own                                                               | Same code as (c)                                                                                                                                                                               | Thresholds need measuring                                                                                                     | None                                                              | None                                                                                           | S once (c) exists                        | Weak; better inside (b1) and the app                                                                                |
| (c) On-device photo check before upload                                     | Medium. Faster "retake, too blurry" feedback; fewer failed reads             | No model; luma maths in `packages/vision`                                                                                                                                                      | Risk is false warnings on faded thermal paper; warn, never block                                                              | None                                                              | None                                                                                           | S                                        | Indirect. Fewer bad first experiences. Reused in (b1)                                                               |
| (c') On-device "is there readable text" gate with SumoOCR tiny              | Low to medium                                                                | 2 MB model plus WASM runtime on every capture; low-end Android CPU time                                                                                                                        | Unknown. Its confidence on photos has not been measured by anyone                                                             | Low                                                               | None                                                                                           | M                                        | None directly. Saves about $0.0006 per rejected photo, and failed reads are already free up to 5 a day              |
| (d) Tiny model as a server provider in `packages/ai`                        | Low                                                                          | ORT native binary in a Vercel function (OCRia's card quotes 60 to 75 MB for ORT), CPU time, a second LLM call for fields                                                                       | Worse than one VLM call on photos (prior plans)                                                                               | SumoOCR low                                                       | None new                                                                                       | M to L                                   | None. Saves fractions of a cent against Haiku                                                                       |
| (e) Comparison page, "small OCR models vs vision LLMs on receipts"          | Medium as content                                                            | Bench runs (cheap) plus writing                                                                                                                                                                | Must be our own numbers                                                                                                       | Publishing third-party numbers is fine with citation              | None                                                                                           | S to M after a bench run                 | Medium for developer and "receipt OCR" queries; fits the planned benchmark post                                     |

## 4. Recommendation

### 1. On-device photo check (S)

Warn in the capture review step when a photo is blurry, dark, or has no receipt outline. Never block.

- Where: new pure functions in `packages/vision` (for example `sharpness(pixels)` as variance of a Laplacian on a
  larger crop than the 256 px detection image, and `exposure(pixels)` from the luma histogram), tested under
  `packages/vision/tests/`. Called from `apps/web/lib/capture/` next to `detectQuad`. No model, no new dependency,
  works on every browser, no WebGPU question.
- Telemetry: add the scores to the `receipt.upload` wide event. New fields go in
  `packages/core/src/telemetry/schema.ts` and the PR's field audit (numbers only, no PII).
- Measure first: run the scores over the bench fixtures and the private real set (with `packages/vision`'s
  `bench:edges` harness or a sibling script). Report the false-warning rate on good receipts, especially faded
  thermal ones, and the share of known-bad photos caught. Set thresholds from that. After launch, compare
  `bad-image` and `invalid-output` rates for warned and unwarned uploads.

### 2. Free no-signup "receipt to CSV" tool (M)

A public page where a visitor drops one receipt photo and gets the fields and a CSV download, using the same
extraction the app uses. This is the honest "try it on your own receipt". It shows the product's real strength
(fields, items, checks, currencies, BS dates) instead of raw text.

- Route: a public page, for example `apps/web/app/receipt-to-csv/page.tsx`, with SEO metadata and in the sitemap. A
  thin route handler (for example `app/api/try/route.ts`) that verifies Turnstile and calls a new
  `packages/core` service for anonymous extraction. No route-level OCR logic.
- Core service: reads through the same `packages/ai` chain, pinned to the cheapest model that matches on the bench
  (Haiku 5.5 or Flash-Lite). Records each call in the OCR ledger under an anonymous bucket so cost stays visible.
  Limits: about 3 a day per IP (from the market review), plus a small global daily pool that counts toward
  `OCR_DAILY_CAP`, so free-tool traffic can never starve signed-in users.
- Storage: none. Process the image in memory and do not write it to R2. Say exactly that on the page, and that the
  image goes to our server and the named AI provider. No "never leaves your device" claim, because it does.
- Client: reuse the existing shrink and re-encode (`upload-prep.ts`) and the on-device check from item 1, so the
  upload is small and obviously bad photos get a warning first. One file, image only (no PDFs) to keep it cheap.
- Conversion: after the result, offer "save this receipt and keep your history" with sign-up. Do not carry the image
  over; offer to re-upload after sign-up, so anonymous data never lands in a workspace.
- Abuse: Turnstile is already wired for forms. Reject non-receipts using the model's existing `bad-image` and
  review signals. Watch the per-IP and pool counters on the operations page.
- Measure first: a `bench:ocr --dry-run` cost estimate for the chosen model at the expected volume, then the pool
  size. Owner decisions needed: the daily pool size, and whether anonymous reads need a privacy-policy line (they do
  if the provider list or retention differs from signed-in reads).

### 3. One-day SumoOCR tiny spike (research only)

Answer two questions with numbers before anyone builds on a tiny model:

- Does line confidence predict failure? Run SumoOCR tiny (Python, outside the repo, in a throwaway environment) on
  the bench fixtures and the private real set. Correlate mean line confidence and line count with the receipts our
  models got wrong or marked `bad-image`. If it separates them well, (c') becomes worth a second look. If not, stop.
- What does it cost in a browser? Load the two ONNX files with onnxruntime-web (WASM backend, one thread) on a
  low-end Android phone and an iPhone. Record download size including the runtime, cold start, and ms per receipt.
  Needs a TypeScript port of the detector post-processing and greedy CTC decode, so time-box it.
- Optional, for the comparison page (option e): add an "OCR text, then Haiku on the text" row to the bench, to show
  with our own numbers whether a tiny OCR front end changes accuracy or cost. The prior plan's expectation is no.
- Rules for the spike: SumoOCR tiny only (Apache-2.0, ONNX, no pickle). Not OCRia-nano-1 (licence). Pin versions and
  follow the 7-day cooldown for onnxruntime-web if it is ever added as a dependency.

## Not recommended, and why

- **Fully in-browser playground** (a): the models give text lines, receipts are their weakest pages, no Devanagari,
  and we would have to write and maintain our own field heuristics to look like the product. It would undersell us.
  Revisit only if a small model that returns receipt fields runs in a browser at a few MB and scores near Haiku on
  our bench.
- **OCRia-nano-1 anywhere public**: its licence excludes competing services regardless of size.
- **Tiny model as a server provider** (d): our cost per read is already about $0.0006. Running ORT inside Vercel
  functions, plus a second LLM call for fields, adds work and risk to save almost nothing.
- **Crop/deskew tool** (b2): low search value and no path to our product. The code is better spent inside the app.
- **"Is there text" gate with a model** (c'): only if the spike shows confidence predicts failure, and only after
  the ledger shows non-receipt uploads are a real share of traffic.

## Sources

- https://www.docsumo.com/blog/introducing-sumoocr-tiny
- https://huggingface.co/docsumo/sumoOCR-tiny
- https://huggingface.co/docsumo/sumoOCR-tiny/blob/main/REPORT.md
- https://github.com/docsumo/sumoOCR-tiny
- https://www.llamaindex.ai/blog/introducing-ocria-nano-1
- https://huggingface.co/llamaindex/OCRia-nano-1
- https://huggingface.co/llamaindex/OCRia-nano-1/blob/main/LICENSE
- https://developers.llamaindex.ai/liteparse/guides/browser-usage/
- https://huggingface.co/spaces/hari31416/ocria-nano-1-browser-demo (community demo; its page did not say how it runs)
- https://www.paddleocr.ai/v3.7.0/en/version3.x/inference_deployment/cross_platform/browser.html
- https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr
- https://bugzilla.mozilla.org/show_bug.cgi?id=1939943
- https://web.dev/blog/webgpu-supported-major-browsers
- https://huggingface.co/posts/Xenova/581079116072653
- https://huggingface.co/spaces/HuggingFaceTB/SmolVLM-256M-Instruct-WebGPU
- Repo: `docs/status.md`, `docs/archive/reviews/2026-11-07-two-tier-ocr.md`, `docs/archive/reviews/2026-11-06-market.md`,
  `docs/archive/plans/2026-11-06-extraction-cost-accuracy.md`, `packages/ai/src/models.ts`, `packages/core/src/plans.ts`,
  `packages/vision/src/`, `apps/web/lib/capture/`, `apps/web/lib/csp.ts`, `apps/web/components/landing-page.tsx`.
