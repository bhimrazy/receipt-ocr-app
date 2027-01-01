# Research

External research we consult before designing a feature. Each note is dated and cites its sources. Vendor numbers
are claims, not measurements: check them on our own receipts with `packages/bench` before relying on them.

| Note                                                                                     | What it covers                                                                                     |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [Tiny OCR models and a playground](2026-12-04-tiny-ocr-models-playground.md)             | SumoOCR tiny and OCRia-nano-1, and whether a browser playground or free tool fits our site         |
| [Docsumo blog sweep](2026-12-04-docsumo-blog.md)                                         | All 249 posts triaged, 55 read; ideas on validation, review queues, benchmarks, pricing            |
| [LlamaIndex blog sweep](2026-12-04-llamaindex-blog.md)                                   | All 453 posts triaged, 55 read; ideas on schemas, confidence, routing, failure modes, benchmarks   |
| [Public try-it page: product](2026-12-04-public-try-it-page-product.md)                  | Competitor free tools, page design, limits, cost, metrics, owner decisions                         |
| [Photo check and browser OCR: technical](2026-12-04-photo-check-and-browser-ocr-tech.md) | Photo check functions and thresholds, SumoOCR tiny in the browser, spike plan                      |
| [Receipt layout analysis](2026-12-05-receipt-layout-analysis.md)                         | PP-DocLayoutV4 family sizes and browser fit, and a model-free receipt segmenter scored on fixtures |
| [Payment providers, checked again](2027-01-01-payment-providers.md)                      | Paddle against Dodo, Creem, Freemius and Whop for a seller in Nepal: fees, payouts, risks          |

## Ideas both blogs agree on

These came up independently in both sweeps, so they are the strongest leads. None is planned yet.

1. **Arithmetic and completeness checks.** Line items sum to the subtotal, subtotal plus tax (and tip) equals the
   total, and the right "total" is picked among amount due, cash tendered and change. When a check fails, re-extract
   that part instead of the whole receipt. LLM errors are quiet: rows go missing without a gap.
2. **Per-field confidence with a review queue.** Choose each field's cutoff from a precision target on labelled
   receipts, flag with a reason code, and keep reviewer corrections as eval data. Model logprobs are not calibrated
   confidence.
3. **Source grounding.** Link each value to the words and box it came from; a value with no source is marked as
   inferred. Do not trust a vision model's own coordinates without a check.
4. **Benchmark method.** Field-level and whole-receipt accuracy, severity weights (a wrong total or date is
   critical), deterministic checks over an LLM judge, cost per receipt beside accuracy, and a deliberately hard set.
5. **Cheap first pass, escalate on a named reason.** Run the cheapest model that holds up, and send a receipt to a
   stronger one only when a check fails or confidence is low. Log the reason.
6. **Free entry points.** Both vendors use free tools, calculators and try-it pages to bring in signups.

## Decisions from this research

- OCRia-nano-1 is out for anything public: its licence bars use in a competing OCR or extraction service at any
  company size (Attachment A, 2(c); "Competing Service" in 1(o)).
- No in-browser OCR playground: both tiny models read lines, not fields, so a demo would show less than the product.
  The recommended order is in the playground note: an on-device photo check, then a free no-signup receipt-to-CSV
  page on our real extraction, then an optional one-day SumoOCR tiny spike.
