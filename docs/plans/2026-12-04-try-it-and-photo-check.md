# Plan: photo check and a public receipt-to-CSV page

2026-12-04. Sources:
[product research](../research/2026-12-04-public-try-it-page-product.md),
[technical design](../research/2026-12-04-photo-check-and-browser-ocr-tech.md),
[tiny OCR models note](../research/2026-12-04-tiny-ocr-models-playground.md).

## Goal

Let a visitor see a real result before signing up, and warn users about bad photos before they spend a read.

## Decisions taken

- No in-browser OCR tier for now. Every ranking free tool shows structured fields; raw text lines from a tiny model look
  weaker, the privacy angle is already taken, and SumoOCR tiny reads Latin script only. Revisit only if the spike
  (step 5) passes.
- OCRia-nano-1 is excluded: its licence bars use in a competing OCR or extraction service.
- The photo check warns and never blocks.

## Steps

| #   | Step                                                                                                                                                                                                     | Size | Needs the owner       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | --------------------- |
| 1   | Photo check in `packages/vision/src/quality/` (sharpness, exposure, glare, inside the receipt quad), `bench:quality` script, warning in the capture review sheet, `photo_check` telemetry group          | S    | No                    |
| 2   | Threshold calibration on labelled photos; the warning ships only at 5% or fewer false warnings on good photos (10% on faded thermal) and at least half of bad photos caught                              | S    | No                    |
| 3   | Public `/receipt-to-csv`: Turnstile failing closed, per-IP and pool limits, images only up to 1.5 MB, nothing stored, cheapest models, sample receipt button, CSV download, sign-up moments, kill switch | M    | Yes, decisions below  |
| 4   | Funnel telemetry (`public.extract` wide event, anonymous product events) and the privacy-policy line                                                                                                     | S    | Yes                   |
| 5   | Optional one-day SumoOCR tiny spike (new `packages/ocr-local`, onnxruntime-web, CSP `'wasm-unsafe-eval'`) with go and no-go thresholds; ships nothing on its own                                         | S    | Yes, new dependencies |

## Owner decisions for step 3 (recommended default first)

1. URL `/receipt-to-csv`.
2. Per-IP limit: 3 a UTC day, 1 every 10 seconds.
3. Public pool: 100 a day; public reads stop at 70% of `OCR_DAILY_CAP`.
4. Migration so `ocr_rounds.plan` allows `'public'`, so public spend counts toward the fuse. Needs a go.
5. Public models: Haiku 5.5, then Flash-Lite. Never Groq or OpenAI.
6. Non-receipts count against the limit; our own or provider errors do not.
7. Images only, no PDFs.
8. Anonymous PostHog events with a per-page-load random id and no cookie, plus the privacy-policy line.
9. A result is not carried into a new account; after sign-up the user uploads again.
10. No attribution line inside the CSV.
11. Landing hero gets "Try it on a receipt" as the second button.
12. Kill switch as an admin setting, env flag as fallback.
13. Success: at least 5% of completed reads lead to a sign-up within 8 weeks of indexing. Kill: under 2% and under 10
    sign-ups.

Cost is small (about $0.0008 a read, about $9 a month worst case). The risks are crowding out signed-in users and use
as a free API, which the limits above address.
