# LlamaIndex blog sweep: ideas for Receipt OCR

Date of sweep: 2026-12-04. Source: https://www.llamaindex.ai/blog

## Header

- Posts found: 453 (390 on the blog listing page plus 63 more in https://www.llamaindex.ai/sitemap-0.xml that the listing does not show; the listing's own counter reads "314 posts", which does not match what is in its HTML).
- Date range: 2023-05-07 to 2026-12-03. Newest post: "The Frontier of Document Parsing" (2026-12-03).
- Buckets: A read in full = 55; A not read in full (one line from the listing blurb) = 52; B skim (listing blurb only, not opened) = 53; C skip = 293 (of which 130 newsletters).
- Method: the sitemap index at /sitemap.xml returned 404; /sitemap-0.xml listed 453 blog URLs (its lastmod values are rebuild dates, not publish dates, so ignored). Dates, titles and tags come from the blog listing HTML. The 63 posts missing from the listing were fetched one by one for date and title (newsletters excluded, dates from slug). Posts were triaged by title and blurb. The 55 A posts were read through WebFetch, which returns a model-written digest of the page, not raw text; very long pages (the confidence-score post is 328k characters) were only read for the first 100k characters. B posts were not opened. No RSS feed exists (404). Nothing was downloaded or run.
- Vendor note: LlamaIndex sells LlamaParse and LlamaExtract and authors the ParseBench and ExtractBench benchmarks, and its products rank first on them. Almost every number below is self-measured by the vendor.
- Undated posts: 16 "Guides" in the listing have no date (page footer shows only 2026). They are marked "undated".

## Most useful for us (ranked)

1. **Confidence cutoff chosen from a precision target, plus catch rate for the review queue.** Pick the lowest per-field cutoff that meets a precision goal, check it on a held-out set, rerun when the mix changes. Their example: cutoff about 0.77 gave 97.0% precision and 66.5% recall on 370 docs. Track catch rate (share of real errors flagged) and a corrections log. Applies to: review UI and our bench (add a threshold sweep over labeled receipts). Caution: LLM confidence is uncalibrated; the vendor warns not to use token logprobs. Sources: https://www.llamaindex.ai/blog/what-makes-an-extraction-confidence-score-useful, https://www.llamaindex.ai/blog/ocr-document-processing-review-queues, https://www.llamaindex.ai/blog/llm-ocr
2. **Extraction schema rules.** Required only if every issuer prints it; nullable with description "Null if not printed"; define ambiguous labels such as "total" (pre or post tax); line items as arrays; store money as decimals with currency minor units (JPY has none); describe fields by meaning, not position; keep schemas and a fixed reference set in version control and run them in CI to catch drift. Applies to: our extraction schema and a CI check in the bench. Sources: https://www.llamaindex.ai/blog/ai-document-extraction-schema, https://www.llamaindex.ai/blog/financial-document-field-extraction-templates, https://www.llamaindex.ai/blog/schema-drift, https://www.llamaindex.ai/blog/ocr-for-forms
3. **Completeness and arithmetic validation, then re-extract only the failing part.** LLM errors are quiet: a 40-row statement returned 38 rows; a 300-row schedule returned 260. Check row counts, line items sum to subtotal, subtotal plus tax equals total, and preserve empty cells. If a check fails, re-extract that section (their principle: "self-correction needs evidence"). For very long receipts, chunk by 1 to 5 rows and merge. Applies to: post-processing in packages/core and retry policy. Sources: https://www.llamaindex.ai/blog/llm-ocr, https://www.llamaindex.ai/blog/extracting-repeating-entities-from-documents, https://www.llamaindex.ai/blog/ocr-is-dead-long-live-agentic-ocr, https://www.llamaindex.ai/blog/how-to-extract-tables-from-pdf
4. **Per-field source citations with bounding boxes, with a fallback.** Word and cell boxes let a reviewer click a value and see it highlighted on the page. Inferred values get no box, so mark them (verbatim vs inferred). Do not trust a VLM's own coordinates without a check: a raw VLM returned 2 boxes where a detector found 51 fields. Applies to: review UI, schema field "source: verbatim | inferred", bench grounding metric. Sources: https://www.llamaindex.ai/blog/announcing-granular-bounding-boxes-in-llamaparse, https://www.llamaindex.ai/blog/why-vlms-can-t-read-forms, https://www.llamaindex.ai/blog/introducing-extract-v2-5, https://www.llamaindex.ai/blog/get-citations-and-reasoning-for-extracted-data-in-llamaextract
5. **Benchmark method for packages/bench.** Deterministic rule tests rather than an LLM judge (their judge flipped the winner on 11 of 77 pages on rerun); severity weights (wrong total or date is critical, formatting minor; a first critical error caps the page score); accept equivalent representations; score per dimension; report precision and recall separately and cost per page next to accuracy; tag documents on independent axes (length, scan quality, language, layout); build ground truth synthetic-first so answers are exact, then human check; include a deliberately hard set because failures cluster on the same pages; avoid academic-skewed sets. Sources: https://www.llamaindex.ai/blog/introducing-parsebench-v2, https://www.llamaindex.ai/blog/building-toward-a-perfect-document-parsing-benchmark, https://www.llamaindex.ai/blog/introducing-extractbench, https://www.llamaindex.ai/blog/parsebench, https://www.llamaindex.ai/blog/olmocr-bench-review-insights-and-pitfalls-on-an-ocr-benchmark, https://www.llamaindex.ai/blog/omnidocbench-is-saturated-what-s-next-for-ocr-benchmarks
6. **Cost tiers and page-level routing, cheap first pass, escalate on named reasons.** LlamaParse v2: Fast 1, Cost Effective 3, Agentic 10, Agentic Plus 45 credits per page. Parse Gateway and auto mode escalate a page on a named reason (no text, scanned, table-like, image, garbled, three or more reasons). Cheap models can be far cheaper: OpenDocRouter lists $0.80 to $2.17 per 1,000 pages for small open or low-cost models against $48.82 for Opus 5.5 on the same benchmark. Applies to: first pass with a small model (Gemini Flash class or open model), escalate low-confidence or failed-validation receipts to a stronger one; log the escalation reason. Caution: scores are on dense reports, not receipts, so measure on ours. Sources: https://www.llamaindex.ai/blog/introducing-llamaparse-v2-simpler-better-cheaper, https://www.llamaindex.ai/blog/parse-gateway-smart-page-level-document-parser-routing, https://www.llamaindex.ai/blog/optimize-parsing-costs-with-llamaparse-auto-mode, https://www.llamaindex.ai/blog/introducing-opendocrouter, https://www.llamaindex.ai/blog/best-ocr-models
7. **Provider failure modes for the job queue.** Repetition loops (whitespace until the token cap), recitation or content-filter blocks (often still billed), differing finish reasons per provider (length, MAX_TOKENS, content_filter, RECITATION). Mitigate: strict max_tokens and timeouts, stop on repetition, collapse whitespace, fall back to another model, retry at a different temperature, nested retry limits because retries themselves caused 429 and 503 storms. Orchestration: per-resource concurrency limits with leases, deterministic job IDs, per-page fan-out. Applies to: packages/core jobs and the ai provider layer. Sources: https://www.llamaindex.ai/blog/engineering-insights-failure-modes-that-break-vlm-powered-ocr-in-production, https://www.llamaindex.ai/blog/temporal-scale-document-orchestration
8. **Do not buy accuracy with reasoning effort.** GPT-5.2 on 40 pages: quality flat near 0.79 from no reasoning to xhigh while cost went $0.029 to $0.246 and time 48 s to 242 s; reasoning produced hallucinated cells. A larger frontier model also was not reliably better per dollar. Applies to: model settings per provider in our bench (compare low or no reasoning). Caution: 40 pages, one model, vendor metric. Sources: https://www.llamaindex.ai/blog/the-cost-of-overthinking-why-reasoning-models-fail-at-document-parsing, https://www.llamaindex.ai/blog/the-frontier-of-document-parsing
9. **Preprocessing and receipt failure modes as test cases.** Auto-rotate 90/180/270 degrees, correct skew about 1 to 12 degrees, report that a correction happened; scans under 300 DPI lose accuracy; named receipt failures: line-item grouping drift, card amount mistaken for total, partial merchant name, wrapped description detached from price, glare, thermal fading. Max effort idea: zoom into a region at higher resolution for small or faint text (but billing was unpredictable). Applies to: image preprocessing and a failure-mode test set. Sources: https://www.llamaindex.ai/blog/llamaparse-update-may-2025-new-models-skew-detection-and-more, https://www.llamaindex.ai/blog/ocr-for-receipts, https://www.llamaindex.ai/blog/introducing-max-effort-for-extract-agentic-plus, https://www.llamaindex.ai/blog/ocr-accuracy
10. **Pricing, credits and free entry points.** Outcome-named tiers priced in credits per page, a credit estimate before a run, version pinning by date with an opt-in latest channel, a free monthly allowance (10,000 credits), $5 starter credit on OpenDocRouter, and a schema-generation playground. Warning from Max effort: variable billing makes cost hard to forecast (up to about 56x on one category). Applies to: our plan and credit design, and a free try-it page. Sources: https://www.llamaindex.ai/blog/introducing-llamaparse-v2-simpler-better-cheaper, https://www.llamaindex.ai/blog/introducing-opendocrouter, https://www.llamaindex.ai/blog/introducing-max-effort-for-extract-agentic-plus, https://www.llamaindex.ai/blog/beyond-full-text-extraction-why-page-level-granularity-matters

## Themes

### Evaluation and benchmarks

Move from similarity scores to deterministic rule tests with severity; keep ground truth exact; tag axes; separate precision and recall.

- 2026-11-12: [Introducing ParseBench-2](https://www.llamaindex.ai/blog/introducing-parsebench-v2)
- 2026-11-19: [Building Toward a Perfect Document Parsing Benchmark](https://www.llamaindex.ai/blog/building-toward-a-perfect-document-parsing-benchmark)
- 2026-08-11: [Introducing ExtractBench](https://www.llamaindex.ai/blog/introducing-extractbench)
- 2026-10-15: [ExtractBench Pro: The Long Tail of Document Extraction](https://www.llamaindex.ai/blog/introducing-extractbench-pro)
- 2026-04-13: [Introducing ParseBench](https://www.llamaindex.ai/blog/parsebench)
- 2026-02-24: [OmniDocBench is Saturated, What's Next for OCR Benchmarks?](https://www.llamaindex.ai/blog/omnidocbench-is-saturated-what-s-next-for-ocr-benchmarks)
- 2025-12-04: [OlmOCR-Bench Review](https://www.llamaindex.ai/blog/olmocr-bench-review-insights-and-pitfalls-on-an-ocr-benchmark)
- 2026-10-28: [Introducing the Document Parsing Protocol](https://www.llamaindex.ai/blog/introducing-the-document-parsing-protocol)
- 2026-09-02: [LlamaIndex and Kaggle Launch a Document Extraction Leaderboard](https://www.llamaindex.ai/blog/llamaindex-and-kaggle-launch-a-document-extraction-leaderboard-for-ai-agents)

### Schema, confidence and review

Schema defines correctness; confidence needs a threshold tied to a precision target; citations make review fast.

- 2026-09-17: [AI Document Extraction: Why Schema Is the Part That Breaks](https://www.llamaindex.ai/blog/ai-document-extraction-schema)
- 2026-09-16: [A practical guide to extraction confidence scores](https://www.llamaindex.ai/blog/what-makes-an-extraction-confidence-score-useful)
- 2026-09-16: [OCR Document Processing: Why a Better Extractor Doesn't Shrink Your Review Queue](https://www.llamaindex.ai/blog/ocr-document-processing-review-queues)
- 2026-11-20: [Schema Drift: What It Is, Why It Breaks Pipelines, and How to Stop It](https://www.llamaindex.ai/blog/schema-drift)
- 2026-11-24: [OCR for Forms: Why Position-Based Extraction Fails and What Replaces It](https://www.llamaindex.ai/blog/ocr-for-forms)
- 2026-04-15: [Financial Document Field Extraction Templates](https://www.llamaindex.ai/blog/financial-document-field-extraction-templates)
- 2025-05-07: [Get Citations and Reasoning for Extracted Data in LlamaExtract](https://www.llamaindex.ai/blog/get-citations-and-reasoning-for-extracted-data-in-llamaextract)
- 2026-06-09: [Announcing Granular Bounding Boxes in LlamaParse](https://www.llamaindex.ai/blog/announcing-granular-bounding-boxes-in-llamaparse)
- 2026-10-01: [Introducing Extract v2.5](https://www.llamaindex.ai/blog/introducing-extract-v2-5)

### Validation, completeness and retries

Quiet errors need explicit checks: row counts, sums, empty cells; re-extract only failed sections.

- 2026-08-03: [LLM OCR: The Error Got Quieter, Not Rarer](https://www.llamaindex.ai/blog/llm-ocr)
- 2025-11-26: [Extracting Repeating Entities from Documents](https://www.llamaindex.ai/blog/extracting-repeating-entities-from-documents)
- 2026-10-05: [OCR is Dead. Long Live Agentic OCR.](https://www.llamaindex.ai/blog/ocr-is-dead-long-live-agentic-ocr)
- undated (2026): [Why Single-Pass Extraction Fails and What Deep Extraction Solves](https://www.llamaindex.ai/blog/deep-extraction)
- 2026-09-10: [How to Extract Tables from PDF](https://www.llamaindex.ai/blog/how-to-extract-tables-from-pdf)
- 2026-05-26: [Building a Financial Document Pipeline with LlamaParse](https://www.llamaindex.ai/blog/building-a-financial-document-pipeline-with-llamaparse)
- 2025-08-05: [Automating Invoice Processing with Document Agents](https://www.llamaindex.ai/blog/automating-invoice-processing-with-document-agents)

### Cost tiers, routing and model choice

Tiers named by outcome, page-level escalation on named reasons, small first pass; vendor claim that specialized parsers beat VLMs needs checking on receipts.

- 2025-12-18: [Introducing LlamaParse v2](https://www.llamaindex.ai/blog/introducing-llamaparse-v2-simpler-better-cheaper)
- 2026-07-30: [Parse Gateway: Smart, Page-Level Document Parser Routing](https://www.llamaindex.ai/blog/parse-gateway-smart-page-level-document-parser-routing)
- 2024-12-09: [Optimize parsing costs with LlamaParse auto mode](https://www.llamaindex.ai/blog/optimize-parsing-costs-with-llamaparse-auto-mode)
- 2026-10-07: [Introducing OpenDocRouter](https://www.llamaindex.ai/blog/introducing-opendocrouter)
- 2026-11-23: [Introducing OCRia-nano-1](https://www.llamaindex.ai/blog/introducing-ocria-nano-1)
- 2026-11-18: [Introducing OCRia-1.5](https://www.llamaindex.ai/blog/introducing-ocria-1-5)
- 2026-10-22: [Introducing OCRia-1](https://www.llamaindex.ai/blog/parse-ocria-1)
- 2026-11-18: [Best OCR Models in 2026, Ranked by How They Handle Tables](https://www.llamaindex.ai/blog/best-ocr-models)
- 2026-02-19: [The Cost of Overthinking: Why Reasoning Models Fail at Document Parsing](https://www.llamaindex.ai/blog/the-cost-of-overthinking-why-reasoning-models-fail-at-document-parsing)
- 2026-08-05: [Document OCR is Not Getting Commoditized](https://www.llamaindex.ai/blog/document-ocr-is-not-getting-commoditized)
- 2026-09-03: [Introducing Turbo, our fastest extraction tier](https://www.llamaindex.ai/blog/introducing-turbo-our-fastest-extraction-tier)
- 2026-10-29: [Extract V2.6: Max Effort](https://www.llamaindex.ai/blog/introducing-max-effort-for-extract-agentic-plus)
- 2026-09-11: [Just-in-Time Agentic OCR](https://www.llamaindex.ai/blog/just-in-time-agentic-ocr)
- 2026-12-03: [The Frontier of Document Parsing: General VLMs vs. Specialized Parsers](https://www.llamaindex.ai/blog/the-frontier-of-document-parsing)

### Production reliability and job design

Provider finish reasons, retry storms, per-resource concurrency, tracing per step.

- 2026-04-08: [Engineering Insights: Failure Modes That Break VLM-Powered OCR in Production](https://www.llamaindex.ai/blog/engineering-insights-failure-modes-that-break-vlm-powered-ocr-in-production)
- 2026-08-17: [How LlamaIndex Uses Temporal to Scale Reliable Document Orchestration](https://www.llamaindex.ai/blog/temporal-scale-document-orchestration)
- 2025-11-19: [Observability in Agentic Document Workflows](https://www.llamaindex.ai/blog/observability-in-agentic-document-workflows)
- 2025-07-24: [LLM APIs Are Not Complete Document Parsers](https://www.llamaindex.ai/blog/llm-apis-are-not-complete-document-parsers)
- 2026-02-12: [Long Horizon Document Agents](https://www.llamaindex.ai/blog/long-horizon-document-agents)
- 2026-11-04: [The Inference Stack Behind OCRia](https://www.llamaindex.ai/blog/the-inference-stack-behind-ocria)

### Receipts, invoices and preprocessing

Few receipt-specific results exist in the blog; the receipt and invoice posts are marketing without numbers.

- undated (2026): [Agentic OCR for Receipts: Why Traditional Pipelines Break](https://www.llamaindex.ai/blog/ocr-for-receipts)
- undated (2026): [OCR for Invoices](https://www.llamaindex.ai/blog/ocr-for-invoices)
- 2025-05-08: [LlamaParse update May 2025](https://www.llamaindex.ai/blog/llamaparse-update-may-2025-new-models-skew-detection-and-more)
- undated (2026): [OCR Accuracy Explained](https://www.llamaindex.ai/blog/ocr-accuracy)
- 2026-10-08: [Markdown Is All You Need: Parsing Docs for AI](https://www.llamaindex.ai/blog/markdown-is-all-you-need)
- 2025-10-08: [Parse vs Extract](https://www.llamaindex.ai/blog/parse-vs-extract)

## Per-post catalogue: A (read in full), newest first

Each entry: title, date, URL, takeaway, relevance to us. Numbers are the vendor's own unless stated.

### The Frontier of Document Parsing: General VLMs vs. Specialized Parsers

- Date: 2026-12-03
- URL: https://www.llamaindex.ai/blog/the-frontier-of-document-parsing
- Takeaway: ParseBench 2 leaderboard (56 systems, 4,000+ pages, six dimensions). Specialized parsers lead VLMs overall (top-10 median 83.6 vs 75.6) at every price from 0.375 to 10 cents per page; VLMs are slightly better on text and tables. Largest gaps: charts and visual grounding. Failures cluster on the same pages across systems; wrong-but-plausible output is the main risk.
- Relevance: Argues for per-dimension scoring, a hard-page set and field-to-source grounding; our VLM-only pipeline should add these checks.

### OCR for Forms: Why Position-Based Extraction Fails and What Replaces It

- Date: 2026-11-24
- URL: https://www.llamaindex.ai/blog/ocr-for-forms
- Takeaway: Describe schema fields by meaning, not position. One vendor test: 24 fields on one loan form in two layouts, 24/24 correct and identical. Validation (arithmetic, format, cross-document, confidence routing) matters as much as extraction. Arithmetic point: 98% field accuracy on 24 fields leaves about 38% of forms with at least one error.
- Relevance: Schema descriptions by meaning; the per-form error arithmetic justifies review routing on receipts.

### Introducing OCRia-nano-1

- Date: 2026-11-23
- URL: https://www.llamaindex.ai/blog/introducing-ocria-nano-1
- Takeaway: 8.1M-parameter local parser (seven small models) run through LiteParse; 426 ms per page on one core, 27.8 pages per second on 16 cores. Reads the PDF text layer first and OCRs only pages without usable text. ParseBench-2 overall 59.2, so it is a fast first pass, not the accurate tier. Trained by distilling a larger model's annotations.
- Relevance: Pattern for a cheap first pass with escalation; receipts are usually photos, so the text-layer shortcut matters less.

### Schema Drift: What It Is, Why It Breaks Pipelines, and How to Stop It

- Date: 2026-11-20
- URL: https://www.llamaindex.ai/blog/schema-drift
- Takeaway: Validate extractor output against an expected schema: halt and review on breaking drift (missing or retyped field), log additive drift. Profile per-field null rates and ranges against a baseline. Keep reference documents and versioned schemas in CI and run them on every deploy. No measured results.
- Relevance: Direct fit for our bench in CI: a fixed receipt set run on each model or prompt change, plus null-rate monitoring per field.

### Building Toward a Perfect Document Parsing Benchmark

- Date: 2026-11-19
- URL: https://www.llamaindex.ai/blog/building-toward-a-perfect-document-parsing-benchmark
- Takeaway: Severity must be an explicit benchmark target. On one statement, ParseBench-1 scored a truncated $6,26 (should be $6,264) at 99.2 above a correct output at 43.6. An LLM judge flipped the winner on 11 of 77 pages when rerun with unchanged inputs. Page score capped at 90 after the first critical error.
- Relevance: Argues for deterministic metrics over an LLM judge in our bench.

### Best OCR Models in 2026, Ranked by How They Handle Tables

- Date: 2026-11-18
- URL: https://www.llamaindex.ai/blog/best-ocr-models
- Takeaway: Ranking built from LlamaIndex's own ParseBench runs plus third-party benchmarks. Cost table is useful: list prices per 1,000 pages (Textract $1.50 text, $15 tables; Google $1.50 / $10; LlamaParse 3.75 to 31 per 1,000) and per-page cost of frontier VLMs (Opus 5.5 about 6.1 cents, GPT-6.1 Terra about 1.1 cents). Text accuracy has converged; tables and charts separate systems. The author says scores within a few points are ties.
- Relevance: Cost-per-page reference points and the rule that a value counts only under its correct header, applicable to line items.

### Introducing OCRia-1.5

- Date: 2026-11-18
- URL: https://www.llamaindex.ai/blog/introducing-ocria-1-5
- Takeaway: Two sizes: 4B for the Agentic tier (10 credits per page) and new 2B for Cost Effective (3 credits). Reported ParseBench-2 gains: tables 83.2 to 87.5 (Cost Effective), grounding 77.0 to 88.5. Example stresses keeping spanning headers attached to values.
- Relevance: Shows a small model plus a cheap tier can approach a big one; vendor numbers only.

### Introducing ParseBench-2

- Date: 2026-11-12
- URL: https://www.llamaindex.ai/blog/introducing-parsebench-v2
- Takeaway: 4.3k cases, six dimensions, severity-aware scoring (330+ injected error types labeled critical, major, minor, harmless). A swapped number in a 459-cell table cost 0.13 points in v1 and 10 points in v2. Charts scored against complete reference tables (36,958 values), not spot checks. Severity policy is configurable. Numbers differ between sections (89.8 vs 88.4 for the top system).
- Relevance: Best template for our bench scoring: weight total, tax and date errors as critical, formatting as minor.

### The Inference Stack Behind OCRia

- Date: 2026-11-04
- URL: https://www.llamaindex.ai/blog/the-inference-stack-behind-ocria
- Takeaway: About 10x faster token generation (285 to 2,800 tokens per second on one B200) via speculative decoding, a custom kernel and many small optimizations. Quantization calibrated on in-distribution documents, vision encoder left unquantized.
- Relevance: Background only; we use hosted APIs.

### Extract V2.6: Max Effort

- Date: 2026-10-29
- URL: https://www.llamaindex.ai/blog/introducing-max-effort-for-extract-agentic-plus
- Takeaway: Variable-billing mode that inspects page regions at higher resolution. ExtractBench Pro (100 docs) Value F1 77.7 to 94.3, but cost per document rose up to about 56x on long dense pages. Gains concentrate on long dense pages and diagrams; counting barely improved. Recommends piloting on a representative sample.
- Relevance: Idea of zooming into regions for small or faint text, and the cost warning: higher effort is unpredictable billing.

### Introducing the Document Parsing Protocol

- Date: 2026-10-28
- URL: https://www.llamaindex.ai/blog/introducing-the-document-parsing-protocol
- Takeaway: Draft 'answer key' of 140 rules for what correct parser output is: keep headers as printed, [blank] for empty fields, [x] and [ ] for checkboxes, [illegible] for unreadable visible text, copy printed values exactly, do not invent labels.
- Relevance: Convention list we can borrow for our ground-truth annotation guide and null handling.

### Introducing OCRia-1

- Date: 2026-10-22
- URL: https://www.llamaindex.ai/blog/parse-ocria-1
- Takeaway: 4B VLM for parsing. Claims ParseBench overall 87.4 (12.1 above the next model), tables 91.5, charts 85.1. Method notes: bootstrap labels with VLMs plus human review, synthetic generators to vary layouts, retain checkboxes and strikethroughs.
- Relevance: Training-data recipe is a possible route if we ever fine-tune; otherwise background.

### ExtractBench Pro: The Long Tail of Document Extraction

- Date: 2026-10-15
- URL: https://www.llamaindex.ai/blog/introducing-extractbench-pro
- Takeaway: 100 synthetic documents in six long-tail categories (legends, relational diagrams, counting, custom terminology). Twelve systems, 30-minute cap per document, timeouts scored 0. Coding agents cost up to about 95 cents per page; LlamaExtract tiers formed the frontier below 25 cents. Per-document scores are bimodal, so averages hide failures.
- Relevance: Report distributions and failure counts, not only means, in our bench.

### Markdown Is All You Need: Parsing Docs for AI

- Date: 2026-10-08
- URL: https://www.llamaindex.ai/blog/markdown-is-all-you-need
- Takeaway: Parse to Markdown first, then map to JSON; use HTML only for merged-cell tables; keep page numbers and boxes for citation; keep original images for stamps and handwriting. No measurements.
- Relevance: Two-step (read then structure) option versus our direct image-to-JSON; test in bench.

### Introducing OpenDocRouter

- Date: 2026-10-07
- URL: https://www.llamaindex.ai/blog/introducing-opendocrouter
- Takeaway: One API over open and frontier models, each as a versioned recipe. Cost per 1,000 pages on ParseBench: GPT-6 Luna $0.80, MinerU2.5-Pro $0.86, PaddleOCR-VL-1.6 $2.17, Opus 5.5 $48.82. $5 free credits; sync up to 50 pages, async jobs for batches.
- Relevance: Evidence that cheap models can be 50x cheaper per page; a reason to benchmark small models on receipts.

### OCR is Dead. Long Live Agentic OCR.

- Date: 2026-10-05
- URL: https://www.llamaindex.ai/blog/ocr-is-dead-long-live-agentic-ocr
- Takeaway: Agentic OCR means a tool-calling loop where the parser picks a strategy and verifies fixes. Principle: 'Self-correction needs evidence', a fix must be checked, not just regenerated. Time and cost limits with partial results. No metrics.
- Relevance: Retry design: re-extract a failing section only when a check fails.

### Introducing Extract v2.5

- Date: 2026-10-01
- URL: https://www.llamaindex.ai/blog/introducing-extract-v2-5
- Takeaway: Same prices, better accuracy: value F1 Cost Effective 87.1 to 93.9, Agentic 89.8 to 95.8. Bounding-box citations added to Agentic tier (grounding about 46 to 81). Example: a fund filing went from 87 to all 238 holdings. Keeps records that span page breaks intact; separates printed from handwritten corrections.
- Relevance: Line-item completeness checks and citations are the two features to copy.

### Why Forms Are Hard to Parse: AI Form Extraction vs. VLMs

- Date: 2026-09-28
- URL: https://www.llamaindex.ai/blog/why-vlms-can-t-read-forms
- Takeaway: VLM-generated coordinates are unreliable: one raw VLM returned 2 boxes on a page where a dedicated detector found all fields (e.g. 51 on a scanned 1040). Use nested id/label/value schema, keep empty fields, run a separate checkbox pass, store boxes for audit.
- Relevance: Do not trust a VLM's own bounding boxes without a check.

### AI Document Extraction: Why Schema Is the Part That Breaks

- Date: 2026-09-17
- URL: https://www.llamaindex.ai/blog/ai-document-extraction-schema
- Takeaway: Many errors originate in the schema, not OCR. Mark fields required only if every issuer prints them; use nullable fields described as 'Null if not printed'; define ambiguous labels such as 'total' (pre or post tax); extract line items as arrays; reconcile row counts and sums. ExtractBench: 300-row schedule returned 260 valid rows from commercial VLMs.
- Relevance: Most directly reusable post for our extraction schema design.

### OCR Document Processing: Why a Better Extractor Doesn't Shrink Your Review Queue

- Date: 2026-09-16
- URL: https://www.llamaindex.ai/blog/ocr-document-processing-review-queues
- Takeaway: Review queue size depends on whether the system flags its own errors. 97% per-field accuracy over 20 fields gives about 54% clean documents (assumes independent errors). Gate on confidence for critical fields, track catch rate (share of real errors flagged), link each value to its source pixels, tune thresholds on the corrections log.
- Relevance: Review UI design and metrics: catch rate and corrections log.

### A practical guide to extraction confidence scores

- Date: 2026-09-16
- URL: https://www.llamaindex.ai/blog/what-makes-an-extraction-confidence-score-useful
- Takeaway: Choose the lowest confidence cutoff that meets a precision target. On ExtractBench (370 docs, Agentic Plus): cutoff about 0.77 gave 97.0% precision and 66.5% recall; 559,666 correct values auto-accepted, 17,309 wrong accepted, 211,401 sent to review. Verify the cutoff on a held-out set and rerun as document mix changes.
- Relevance: The method to copy for our review threshold.

### Just-in-Time Agentic OCR

- Date: 2026-09-11
- URL: https://www.llamaindex.ai/blog/just-in-time-agentic-ocr
- Takeaway: For small ad-hoc sets: cheap parse of everything, retrieve relevant pages, run VLM OCR on those only. Complexity detector flagged 21.7% of 12,013 pages as needing OCR. For big offline corpora, VLM every page up front.
- Relevance: Page-level complexity gating; less relevant for single receipts.

### How to Extract Tables from PDF

- Date: 2026-09-10
- URL: https://www.llamaindex.ai/blog/how-to-extract-tables-from-pdf
- Takeaway: Single bank-statement demo. Preserve empty cells so values do not shift columns, define a typed schema for rows and totals, verify opening plus deposits minus withdrawals equals closing, pin parser version. Model added an extra closing-balance row, so schemas must anticipate artifacts.
- Relevance: Empty-cell and arithmetic checks apply to receipt tables.

### Introducing Turbo, our fastest extraction tier

- Date: 2026-09-03
- URL: https://www.llamaindex.ai/blog/introducing-turbo-our-fastest-extraction-tier
- Takeaway: Beta tier that extracts directly from page images with the schema and no separate parse step; median 3.7 s per page, F1 0.84 on ExtractBench; pages processed in parallel (about 0.5 s per page on long documents). 35 credits per page.
- Relevance: Direct image-to-schema is our current design; this is a vendor data point that it trades accuracy for speed.

### LlamaIndex and Kaggle Launch a Document Extraction Leaderboard

- Date: 2026-09-02
- URL: https://www.llamaindex.ai/blog/llamaindex-and-kaggle-launch-a-document-extraction-leaderboard-for-ai-agents
- Takeaway: ExtractBench leaderboard: 14 systems, 370 docs, 4,869 pages. Agentic Plus 95.6% at 8.1 cents per page vs Codex GPT-5.5 93.5% at 27.8 cents; Gemini 3.5 Flash 87.9% on short but 27.9% on long documents. Deterministic scoring.
- Relevance: Document length is a hidden axis: test long receipts and multi-page invoices separately.

### How LlamaIndex Uses Temporal to Scale Reliable Document Orchestration

- Date: 2026-08-17
- URL: https://www.llamaindex.ai/blog/temporal-scale-document-orchestration
- Takeaway: Moved from RabbitMQ to Temporal after hand-built status tracking, retries and fairness grew hard to maintain; tens of millions of pages per day. Concurrency limits via a semaphore workflow per resource with lease timeouts. Not a silver bullet.
- Relevance: Lessons for our Postgres queue: per-resource concurrency limits with leases, deterministic IDs.

### Introducing ExtractBench

- Date: 2026-08-11
- URL: https://www.llamaindex.ai/blog/introducing-extractbench
- Takeaway: Open benchmark: 370 docs, 4,869 pages, 8 domains, 67 types, 14 systems; reports accuracy with cost. Ground truth from cross-model agreement plus human review, synthetic data first for exact answers, 169 hand-checked forms. Commercial VLMs fell below 35% recall on documents over 50 pages.
- Relevance: Ground-truth recipe for our bench: synthetic first, tag axes, report precision and recall separately.

### Document OCR is Not Getting Commoditized

- Date: 2026-08-05
- URL: https://www.llamaindex.ai/blog/document-ocr-is-not-getting-commoditized
- Takeaway: Argues specialized parsers keep an accuracy and cost lead over frontier models; GPT models gained about 24 ParseBench points across versions while cost per page roughly quadrupled. Read the embedded text layer first; route by page complexity.
- Relevance: Counterpoint to our all-VLM assumption; test it on receipts.

### LLM OCR: The Error Got Quieter, Not Rarer

- Date: 2026-08-03
- URL: https://www.llamaindex.ai/blog/llm-ocr
- Takeaway: LLM failures read as fluent: a 40-row statement came back with 38 rows and no gap. Measure field-level accuracy on totals, dates and IDs, not character error. Do not treat token logprobs as confidence; cost scales with image resolution; repeated runs differ.
- Relevance: Strong support for completeness checks and for not using logprobs as confidence.

### Parse Gateway: Smart, Page-Level Document Parser Routing

- Date: 2026-07-30
- URL: https://www.llamaindex.ai/blog/parse-gateway-smart-page-level-document-parser-routing
- Takeaway: Per-page routing by a complexity estimator that names reasons: no text maps to Cost Effective; scanned, sparse text or embedded images to Agentic; garbled or vector text to Agentic Plus; three or more reasons escalate; simple pages stay local. No numbers.
- Relevance: Pattern for cost tiers: name the reason for escalation and log it.

### Announcing Granular Bounding Boxes in LlamaParse

- Date: 2026-06-09
- URL: https://www.llamaindex.ai/blog/announcing-granular-bounding-boxes-in-llamaparse
- Takeaway: Opt-in line, word and cell boxes (beta). Inferred or summarized values get no box, so a fallback is needed. Review UI: click a value, jump to page and highlight; boxes also usable as redaction targets.
- Relevance: Review UI design and the no-box fallback.

### Building a Financial Document Pipeline with LlamaParse

- Date: 2026-05-26
- URL: https://www.llamaindex.ai/blog/building-a-financial-document-pipeline-with-llamaparse
- Takeaway: Workshop pipeline: parse, schema extract (Pydantic as JSON Schema), re-validate with model_validate, cross-document discrepancy flags with severity, human approval. Async Python, FastAPI, SQLite; suggests Celery or Temporal, Postgres, S3 for production.
- Relevance: Severity-rated discrepancy flags as a review UI input.

### LlamaIndex and Kaggle launch a new Document OCR leaderboard

- Date: 2026-04-22
- URL: https://www.llamaindex.ai/blog/llamaindex-and-kaggle-launch-a-new-document-ocr-leaderboard-for-ai-agents
- Takeaway: ParseBench on Kaggle: 14 methods, 2,000 pages, 167,000 rules. No per-method scores in the post.
- Relevance: Pointer to a public leaderboard.

### Financial Document Field Extraction Templates

- Date: 2026-04-15
- URL: https://www.llamaindex.ai/blog/financial-document-field-extraction-templates
- Takeaway: A template needs types, structure and validation, not just a field list; separate schema per document type with a shared validation layer; store currency as decimals; EUR and USD two decimals, JPY none; a 40-line invoice must yield 40 objects.
- Relevance: Currency minor-unit rule for our currency field.

### Introducing ParseBench

- Date: 2026-04-13
- URL: https://www.llamaindex.ai/blog/parsebench
- Takeaway: About 2,000 human-verified enterprise pages, 167K+ rule-based tests, five dimensions, 14 methods. Rule-based checks instead of BLEU/ROUGE; tables scored as records keyed by column headers; chart values spot-checked with 1% tolerance; VLM auto-label then humans verify every page. Best content faithfulness about 90%.
- Relevance: Method blueprint for our bench.

### Engineering Insights: Failure Modes That Break VLM-Powered OCR in Production

- Date: 2026-04-08
- URL: https://www.llamaindex.ai/blog/engineering-insights-failure-modes-that-break-vlm-powered-ocr-in-production
- Takeaway: Two production failures. Repetition loops (whitespace or boilerplate until the token cap; finish_reason length/MAX_TOKENS): mitigate with strict max_tokens and timeouts, stop streaming on repetition, collapse whitespace between steps, model fallback, retry at a different temperature. Recitation blocks (content_filter, Gemini RECITATION; often still billed): parse finish reasons, nested retry conditions to avoid retry explosions. Retries contributed to 429 and 503 storms.
- Relevance: Very actionable for our multi-provider job queue: map finish reasons per provider and cap retries.

### OmniDocBench is Saturated, What's Next for OCR Benchmarks?

- Date: 2026-02-24
- URL: https://www.llamaindex.ai/blog/omnidocbench-is-saturated-what-s-next-for-ocr-benchmarks
- Takeaway: Top models exceed 94% on OmniDocBench v1.5 (1,355 pages). A semantically correct HTML table scored 0.6344 TEDS for not matching the reference format. Good benchmarks need harder documents and acceptance of multiple valid representations.
- Relevance: Do not penalize equivalent representations (e.g. date formats, 1,234.50 vs 1234.5).

### The Cost of Overthinking: Why Reasoning Models Fail at Document Parsing

- Date: 2026-02-19
- URL: https://www.llamaindex.ai/blog/the-cost-of-overthinking-why-reasoning-models-fail-at-document-parsing
- Takeaway: GPT-5.2 at four reasoning levels on 40 OmniDocBench pages: score flat near 0.79 while cost rose from $0.029 to $0.246 and time from 48 s to 242 s. Reasoning led to hallucinated cell values and overriding what the page shows.
- Relevance: Prefer non-reasoning or low-effort settings for extraction; test per provider.

### Beyond Full-Text Extraction: Why Page-Level Granularity Matters

- Date: 2026-02-17
- URL: https://www.llamaindex.ai/blog/beyond-full-text-extraction-why-page-level-granularity-matters
- Takeaway: Page-level extraction results with page number, boxes and citations support audit trails. No data.
- Relevance: Minor; applies to multi-page invoices.

### Long Horizon Document Agents

- Date: 2026-02-12
- URL: https://www.llamaindex.ai/blog/long-horizon-document-agents
- Takeaway: Predicts event-triggered agents, persistent task backlogs and inbox-style interfaces showing status, what changed, why and sources.
- Relevance: Inbox-style review queue concept.

### OCR Accuracy Explained

- Date: undated (2026)
- URL: https://www.llamaindex.ai/blog/ocr-accuracy
- Takeaway: Field-level accuracy matters more than CER/WER; build ground truth from your own documents; scans below 300 DPI lose accuracy. Numbers given without method.
- Relevance: Metric choice reminder; treat numbers with care.

### Agentic OCR for Receipts: Why Traditional Pipelines Break

- Date: undated (2026)
- URL: https://www.llamaindex.ai/blog/ocr-for-receipts
- Takeaway: Names receipt failure modes: line-item grouping drift, totals confused with card amounts, partial merchant names, wrapped descriptions detaching from prices, skew, glare, thermal fading. No numbers; currency not covered.
- Relevance: Source of a receipt failure-mode list for our test cases.

### OCR for Invoices

- Date: undated (2026)
- URL: https://www.llamaindex.ai/blog/ocr-for-invoices
- Takeaway: Identify fields by meaning, field-level confidence, deskew and contrast preprocessing, similar identifiers (invoice vs PO number) as a failure mode. Cost claims unsourced.
- Relevance: Low value beyond a failure-mode list.

### Why Single-Pass Extraction Fails and What Deep Extraction Solves

- Date: undated (2026)
- URL: https://www.llamaindex.ai/blog/deep-extraction
- Takeaway: Single-pass has no accountability loop. Sub-agents extract line items, headers, totals; a verifier reconciles totals to line-item sums; only failing sections re-extracted. Claims 10-20% to 99-100% field accuracy with no method.
- Relevance: Verify-then-re-extract-failed-section pattern; ignore the numbers.

### Introducing LlamaParse v2

- Date: 2025-12-18
- URL: https://www.llamaindex.ai/blog/introducing-llamaparse-v2-simpler-better-cheaper
- Takeaway: Outcome-based tiers instead of config knobs: Fast 1, Cost Effective 3, Agentic 10, Agentic Plus 45 credits per page; version pinning by date or a latest channel.
- Relevance: Pricing and tier design reference.

### OlmOCR-Bench Review

- Date: 2025-12-04
- URL: https://www.llamaindex.ai/blog/olmocr-bench-review-insights-and-pitfalls-on-an-ocr-benchmark
- Takeaway: About 1,400 PDFs, 7,000+ binary unit tests; about 56% academic. Pitfalls: exact-match substring checks break on spacing and Unicode, model-generated ground truth favors the generating family, missing invoices and forms. Recommends small evals on your own data.
- Relevance: Checklist of benchmark pitfalls to avoid.

### Extracting Repeating Entities from Documents

- Date: 2025-11-26
- URL: https://www.llamaindex.ai/blog/extracting-repeating-entities-from-documents
- Takeaway: Document-level extraction drops entities in long lists (up to 80% in large cases: 380 hospitals vs 40, 153 products vs 18). PER_TABLE_ROW target splits into chunks of 1 to 5 entities, runs the single-entity schema on each, merges. Experimental; poor for hybrid header plus rows.
- Relevance: Chunked line-item extraction for very long receipts.

### Observability in Agentic Document Workflows

- Date: 2025-11-19
- URL: https://www.llamaindex.ai/blog/observability-in-agentic-document-workflows
- Takeaway: Trace classification outcomes with reasons, extraction success, validation failures, per-step timing, custom metrics such as classification confidence; OpenTelemetry spans.
- Relevance: Matches our wide-event logging; field ideas for the telemetry schema.

### Parse vs Extract

- Date: 2025-10-08
- URL: https://www.llamaindex.ai/blog/parse-vs-extract
- Takeaway: Parse for open-ended questions and layout context; extract when fields are known and forms consistent. Most systems do both.
- Relevance: Frames our read-then-structure vs direct choice.

### Automating Invoice Processing with Document Agents

- Date: 2025-08-05
- URL: https://www.llamaindex.ai/blog/automating-invoice-processing-with-document-agents
- Takeaway: Invoice model with nested LineItem list (nesting works to about 3 to 4 levels), validation against vendor database, amount-based approval rules, human escalation, ERP posting. No accuracy data.
- Relevance: Workflow shape for the approval step after extraction.

### LLM APIs Are Not Complete Document Parsers

- Date: 2025-07-24
- URL: https://www.llamaindex.ai/blog/llm-apis-are-not-complete-document-parsers
- Takeaway: Raw VLM calls: hallucinated values (a chart parsed without negative numbers), missed dense content, no confidence/boxes/citations, 5 to 20+ s per page, content filters and outages. Claims hybrid modes score 5%+ higher (no method).
- Relevance: Checklist of provider-level risks in our pipeline.

### LlamaParse update May 2025

- Date: 2025-05-08
- URL: https://www.llamaindex.ai/blog/llamaparse-update-may-2025-new-models-skew-detection-and-more
- Takeaway: Auto-rotation for 90/180/270 degrees, skew correction for roughly 1 to 12 degrees, original orientation reported in output; confidence 0 to 1 with below about 0.2 flagged; page error tolerance settings.
- Relevance: Preprocessing checklist for phone photos of receipts.

### Get Citations and Reasoning for Extracted Data in LlamaExtract

- Date: 2025-05-07
- URL: https://www.llamaindex.ai/blog/get-citations-and-reasoning-for-extracted-data-in-llamaextract
- Takeaway: Optional per-field reasoning string and citations (page number and matching text), with markers like VERBATIM EXTRACTION and INSUFFICIENT DATA. Page-level, no boxes at that time.
- Relevance: A per-field 'verbatim vs inferred' flag is cheap to add to our schema.

### Introducing LlamaExtract

- Date: 2025-02-27
- URL: https://www.llamaindex.ai/blog/introducing-llamaextract-unlocking-structured-data-extraction-in-just-a-few-clicks
- Takeaway: Public beta: define schema as JSON or via UI, output validated against schema with error messages; planned citations, verification, schema versioning.
- Relevance: Playground-first onboarding example.

### Optimize parsing costs with LlamaParse auto mode

- Date: 2024-12-09
- URL: https://www.llamaindex.ai/blog/optimize-parsing-costs-with-llamaparse-auto-mode
- Takeaway: Start cheap, upgrade only pages that trigger: table-like structure, image present, a text string, or a regex. No cost figures.
- Relevance: Cheap escalation triggers we can compute before calling a stronger model.

## A, not read in full (listing blurb only)

Document-processing posts that looked relevant but were not opened. Open them if the topic comes up.

- 2026-11-19 | [How to Extract Data From PDFs Programmatically, Starting With What the File Actually Contains](https://www.llamaindex.ai/blog/how-to-extract-data-from-pdfs) | Learn how to extract data from PDFs programmatically: check for a text layer, pick the right Python library, handle scans and tables, and return JSON.
- 2026-10-07 | [Loan Processing Workflow: How to Automate Document Extraction from Application to Approval](https://www.llamaindex.ai/blog/loan-processing-workflow) | Discover how to automate loan processing workflows using AI document extraction. Learn how to extract key data from W-2s, bank statements, and tax returns to speed up approvals.
- 2026-09-14 | [Intelligent Document Processing Platform: What Most Vendors Get Wrong](https://www.llamaindex.ai/blog/intelligent-document-processing-platform) | Discover why legacy IDP platforms fail. Learn what most vendors get wrong about layout handling, accuracy, and scaling, plus what to look for in a modern IDP.
- 2026-08-12 | [OCR Automation: From Basic Text Extraction to Production Document Pipelines](https://www.llamaindex.ai/blog/ocr-automation) | Most teams underestimate OCR automation until accuracy drops from the demo's 99% to 83% on their real document corpus. A practical look at how modern document parsing works under the hood, what actually determines production accuracy, and how to build pipeline
- 2026-08-05 | [Intelligent OCR: Building Production-Grade Document Understanding](https://www.llamaindex.ai/blog/intelligent-ocr) | Traditional OCR tells you what characters are on a page. Intelligent OCR tells you what they mean and whether they can be trusted. A concrete account of the architecture, validation, and confidence scoring that make production-grade document understanding reli
- 2026-07-21 | [The Real Alternative to Template OCR Isn't a Better Template](https://www.llamaindex.ai/blog/alternative-to-template-ocr) | Template-based OCR struggles with document variability, requiring constant maintenance and retraining. Learn why agentic document parsing offers a more scalable alternative by understanding document structure, adapting to new layouts, and extracting accurate d
- 2026-07-21 | [Mortgage Banking Document Automation: Why It Breaks at the Handoffs](https://www.llamaindex.ai/blog/mortgage-banking-document-automation) | Mortgage banking workflows often stall at document handoffs between origination, underwriting, processing, and servicing. Learn why traditional automation breaks down, how AI-powered document extraction eliminates bottlenecks, and how lenders can build faster,
- 2026-07-21 | [Loan Processing Workflow: How to Automate Document Extraction from Application to Approval](https://www.llamaindex.ai/blog/loan-processing-workflow-document-extraction) | Discover how AI-powered document extraction streamlines the entire loan processing workflow, from application intake to final approval. Learn how lenders can automate data capture, reduce manual reviews, accelerate decision-making, and improve accuracy while m
- 2026-06-05 | [Extract Contract Metadata: Building Structured Intelligence from Legal Documents](https://www.llamaindex.ai/blog/extract-contract-metadata) | Contracts contain business-critical data. Most of it stays buried in PDFs because standard OCR reads text without understanding structure. Here's what production-grade extraction actually involves, and where basic tools fall short.
- 2026-06-05 | [How to Make a PDF Searchable: The Fast Methods, and What "Searchable" Really Gets You](https://www.llamaindex.ai/blog/how-to-make-a-pdf-searchable) | Making a PDF searchable takes four clicks in Acrobat. But a text layer that passes the "is it searchable" check can still silently fail every search that matters. Here's what actually determines whether your PDFs are searchable in practice.
- 2026-05-22 | [OCR for Insurance Documents: Transforming Claims Processing](https://www.llamaindex.ai/blog/ocr-for-insurance-documents) | Legacy OCR breaks on variable insurance documents. See how layout-aware extraction handles claims, invoices, and cross-document validation at scale.
- 2026-05-22 | [Loan Document Automation: Why the Extraction Layer Makes or Breaks Your Pipeline](https://www.llamaindex.ai/blog/loan-document-automation) | Template OCR breaks on real loan documents. See how agentic extraction handles W-2s, tax returns, and bank statements with field-level accuracy.
- 2026-05-21 | [Passport OCR: Why the MRZ Is More Than Two Lines of Text](https://www.llamaindex.ai/blog/passport-ocr) | Most passport OCR skips MRZ checksum validation entirely. See how agentic OCR handles VIZ-MRZ cross-checks and non-Latin scripts in production.
- 2026-05-21 | [AI-Powered Document Analysis for Financial Compliance in Fintech](https://www.llamaindex.ai/blog/ai-powered-document-analysis) | Legacy OCR breaks on complex financial documents. See how LlamaParse handles KYC, AML, and loan docs with layout-aware, AI-ready extraction.
- 2026-05-21 | [OCR in Healthcare: Automating Patient Data Extraction Without Breaking HIPAA](https://www.llamaindex.ai/blog/ocr-in-healthcare-automating-patient-data) | Learn how structured OCR extraction automates patient data from claims, lab results, and discharge summaries while staying HIPAA-compliant.
- 2026-05-21 | [Medical Claims Processing Systems: Why Most Claim Denials Start at Document Intake](https://www.llamaindex.ai/blog/medical-claims-processing-systems) | Most claim denials trace back to OCR errors at intake, not coding mistakes. See how agentic OCR fixes extraction at the source.
- 2026-04-22 | [How LiteParse Turns PDFs Into Text: A deep-dive into the grid projection algorithm](https://www.llamaindex.ai/blog/how-liteparse-turns-pdfs-into-text-a-deep-dive-into-the-grid-projection-algorithm) | PDFs don't store text in reading order, just coordinates and glyphs. That's why extracting clean text while preserving tables, columns, and alignment is so hard. This post walks through LiteParse's grid projection algorithm: how it extracts alignment anchors
- 2026-04-15 | [PDF Character Recognition: How OCR Works and Where It Breaks Down](https://www.llamaindex.ai/blog/pdf-character-recognition) | Most PDFs look readable, but if they came from a scanner or camera, the text is just an image. PDF character recognition converts those pixel-based files into machine-readable text, but the gap between recognized text and usable text is where most OCR pipeline
- 2026-04-01 | [Best Multilingual OCR Software for Global Document Accuracy in 2026](https://www.llamaindex.ai/blog/best-multilingual-ocr-software) | Most OCR software is benchmarked on clean English documents, and accuracy drops meaningfully when you move to other scripts, mixed-language pages, or real-world scan quality. This guide covers what makes multilingual OCR genuinely hard, what to look for in a t
- 2026-04-01 | [Building an OCR Pipeline: Steps to Efficiency](https://www.llamaindex.ai/blog/building-an-ocr-pipeline) | Building an OCR pipeline requires more than running a document through a character recognition engine. Real-world documents introduce layout variability, noisy scans, and mixed formats that break simplified approaches. This guide covers every stage of a produc
- 2026-04-01 | [Best OCR Libraries for Developers in 2026](https://www.llamaindex.ai/blog/best-ocr-libraries-for-developers) | Picking an OCR library in 2026 is harder than it used to be. Traditional engines still work, deep learning models have matured, and LLM-based tools now read documents contextually rather than character by character. This guide cuts through the noise to help yo
- 2026-04-01 | [OCR for Legal Documents: Accuracy & Compliance](https://www.llamaindex.ai/blog/ocr-for-legal-documents) | Legal documents are among the hardest inputs OCR has to handle, and the consequences of getting it wrong go well beyond a processing error. This guide covers why traditional OCR falls short on legal workflows, where agentic approaches close the gap, and what a
- 2026-04-01 | [Extracting Data From Charts: Step By Step Guide](https://www.llamaindex.ai/blog/extracting-data-from-charts) | Charts look simple, but they store data as visual geometry, not text, which means traditional OCR tools can read the labels but miss the actual numbers entirely. This guide covers how to extract data from charts accurately, which method fits your volume and ac
- 2026-04-01 | [OCR Document Classification: Building Pipelines That Hold Up in Production](https://www.llamaindex.ai/blog/ocr-document-classification) | Most document classification failures get blamed on the model. Teams retune, add training data, experiment with architectures, and accuracy barely moves. This guide covers why the extraction layer is usually where the problem originates, and how to build OCR-d
- 2026-03-25 | [Improving Table Parsing for Word (.docx) Documents](https://www.llamaindex.ai/blog/improving-table-parsing-for-word-docx-documents) | Recent updates to LlamaParse enhance table parsing from Word (.docx) documents by extracting content directly from Word XML, preserving original structure and formatting. This addresses challenges with pagination and complex table formats, allowing for accurat
- 2026-03-12 | [Why Reading PDFs is Hard](https://www.llamaindex.ai/blog/why-reading-pdfs-is-hard) | PDFs were never designed to be machine-readable. The format stores drawing instructions for glyph shapes, not actual text, which means tables are just overlapping lines and coordinates, reading order is a guess, and copy-pasting often returns gibberish. Seven
- 2025-12-09 | [Announcing LlamaSplit Public Beta: Divide Long Document into Clear, Targeted Sections](https://www.llamaindex.ai/blog/split-document-into-clear-targeted-sections-with-llamasplit) | Introducing LlamaSplit: AI-Powered Document Separation (Beta). Automatically split concatenated documents into distinct sections based on content categories you define
- 2025-11-25 | [Announcing LlamaSheets: Turn Messy Spreadsheets into AI-Ready Data (Beta)](https://www.llamaindex.ai/blog/announcing-llamasheets-turn-messy-spreadsheets-into-ai-ready-data-beta) | Now in free beta, LlamaSheets intelligently interprets formatting, layout, and semantic relationships inside .xlsx files to produce clean parquet outputs, including typed tables, metadata, and sheet context. Powered by a multi-stage pipeline for feature extra
- 2025-11-20 | [AI Document Parsing: How LLMs Read Documents](https://www.llamaindex.ai/blog/ai-document-parsing-llms-are-redefining-how-machines-read-and-understand-documents) | no blurb on listing
- 2025-11-14 | [Document AI: The Next Evolution of Intelligent Document Processing](https://www.llamaindex.ai/blog/document-ai-the-next-evolution-of-intelligent-document-processing) | Agentic OCR and LLM-powered workflows are transforming document automation by enabling systems that truly understand layout, context, and semantics, not just extract text. This new class of Document AI dramatically boosts accuracy and pass-through rates while
- 2025-10-27 | [Beyond OCR: DeepSeek's New Vision Compression and How it Serves Document AI](https://www.llamaindex.ai/blog/beyond-ocr) | DeepSeek-OCR goes beyond just OCR, using vision as a compression algorithm for text. The model can compress 1,000 text tokens into just 100 vision tokens. While not replacing structured parsing for applications needing precise data extraction, it may introduce
- 2025-07-22 | [Beyond OCR: How LLMs Are Revolutionizing PDF Parsing for Enterprise Document Processing](https://www.llamaindex.ai/blog/beyond-ocr-how-llms-are-revolutionizing-pdf-parsing) | Large Language Models (LLMs) are transforming the way enterprises handle PDF parsing, moving beyond traditional Optical Character Recognition (OCR) methods. This innovative approach enhances accuracy and efficiency, enabling businesses to extract valuable insi
- 2025-04-23 | [Beyond chatbots: adopting Agentic Document Workflows for enterprises](https://www.llamaindex.ai/blog/beyond-chatbots-adopting-agentic-document-workflows-for-enterprises) | Enterprises are increasingly shifting from traditional chatbots to more sophisticated Agentic Document Workflows that enhance productivity and streamline operations. This innovative approach enables organizations to automate complex tasks, facilitating better
- 2025-03-20 | [Parsing PDFs with LlamaParse: a how-to guide](https://www.llamaindex.ai/blog/pdf-parsing-llamaparse) | LlamaParse offers a powerful solution for extracting and processing data from PDF documents efficiently. This guide provides step-by-step instructions to help you navigate the parsing process with ease.
- 2025-03-17 | [Mining Financial Data from SEC Filings with LlamaExtract](https://www.llamaindex.ai/blog/mining-financial-data-from-sec-filings-with-llamaextract) | LlamaExtract revolutionizes the way investors and analysts access financial data by streamlining the extraction process from SEC filings. This powerful tool enables users to efficiently mine critical information, enhancing their decision-making and investment
- 2025-02-20 | [LlamaParse update: new and upcoming features](https://www.llamaindex.ai/blog/llamaparse-update-new-and-upcoming-features) | LlamaParse has recently rolled out exciting updates, enhancing user experience with improved functionality and performance. Stay tuned for even more innovative features on the horizon that will elevate your data processing capabilities.
- 2025-01-09 | [Introducing Agentic Document Workflows](https://www.llamaindex.ai/blog/introducing-agentic-document-workflows) | Agentic Document Workflows revolutionizes how businesses manage their documentation processes by integrating automation and collaboration. This innovative approach streamlines workflow efficiency, ensuring that teams can focus on what truly matters, delivering
- 2024-11-01 | [New in LlamaParse: Multi-page tables (beta) and Excel Spreadsheet output](https://www.llamaindex.ai/blog/new-in-llamaparse-multi-page-tables-beta-and-excel-spreadsheet-output) | LlamaParse has introduced a beta feature that allows users to create multi-page tables, enhancing data organization and presentation. Additionally, the new Excel Spreadsheet output option simplifies data export for further analysis and sharing.
- 2024-09-19 | [LlamaParse Premium Mode: Key Features & Results](https://www.llamaindex.ai/blog/introducing-llamaparse-premium) | no blurb on listing
- 2024-07-25 | [Introducing LlamaExtract Beta: structured data extraction in just a few clicks](https://www.llamaindex.ai/blog/introducing-llamaextract-beta-structured-data-extraction-in-just-a-few-clicks) | LlamaExtract Beta revolutionizes the way users can extract structured data effortlessly. With just a few clicks, you can transform unorganized information into easily manageable formats, streamlining your data workflow.
- undated | [OCR for KYC: Why Standard Text Extraction Falls Short of Compliance Requirements](https://www.llamaindex.ai/blog/ocr-for-kyc) | Standard OCR was built for clean typed text, not the worn passports, angled phone photos, and multilingual identity documents that real KYC intake looks like. This guide covers why standard text extraction falls short of compliance requirements, where the erro
- undated | [Mortgage Document Automation: Transforming Loan Processing](https://www.llamaindex.ai/blog/mortgage-document-automation) | Mortgage lending depends on accurate document processing, but most workflows still rely on manual review or template-based systems that break down as document variability increases. This guide covers how mortgage document automation works, what a production-re
- undated | [Income Verification API: How to Automate Document-Based Income Checks at Scale](https://www.llamaindex.ai/blog/Income-verification-api) | Income verification is straightforward for salaried employees with standard pay stubs. The hard cases are everyone else: gig workers, freelancers, contractors, and self-employed individuals whose income lives in tax returns, bank statements, and platform earni
- undated | [KYC Automation: How to Replace Manual Verification with Scalable, Compliant Workflows](https://www.llamaindex.ai/blog/kyc-automation) | Manual KYC takes days, scales poorly, and produces inconsistent results under volume pressure. Automated KYC handles document extraction, identity verification, sanctions screening, and risk scoring at a fraction of the cost, with greater consistency and a com
- undated | [Document Classification: A Practical Guide to Automated Sorting and Tagging](https://www.llamaindex.ai/blog/ai-document-classification) | Most organizations underestimate how much time gets spent before any real document processing happens, figuring out the nature of the document, where it belongs, and what should happen to it next. At scale, that sorting layer becomes a serious bottleneck. This
- undated | [Unstructured Data Extraction: How to Turn Documents into Structured Insights](https://www.llamaindex.ai/blog/unstructured-data-extraction) | Unstructured data extraction turns PDFs, emails, and documents into structured, queryable data. This guide breaks down how modern AI pipelines use NLP, NER, and LLMs to extract, validate, and integrate information at scale, so teams can unlock insights hidden
- undated | [How Agentic AI Improves Document Extraction Accuracy and Automation](https://www.llamaindex.ai/blog/agentic-document-extraction) | Traditional OCR transcribes documents, it doesn't understand them. When layouts shift or formats change, pipelines break and manual review queues pile up. Agentic document extraction treats document processing as a reasoning task, using visual grounding, spat
- undated | [Agentic Document Processing: How AI Agents Are Automating Complex Workflows](https://www.llamaindex.ai/blog/agentic-document-processing) | Most document automation tools don't actually understand documents, they extract text, fill in fields, and hand off to a human the moment things get complicated. Agentic document processing changes this: AI agents reason through documents, handle exceptions aut
- undated | [OCR for Tables: How to Extract Structured Data from Documents](https://www.llamaindex.ai/blog/ocr-for-tables) | Tables in PDFs, invoices, and scanned documents often hide critical business data behind visual layouts that standard OCR can’t reliably parse. OCR for tables converts these layouts into structured, machine-readable formats while preserving headers, row relati
- undated | [OCR for Images: Top AI Software for Image-to-Text Conversion](https://www.llamaindex.ai/blog/ocr-for-images) | Optical Character Recognition (OCR) is a critical first step in modern AI workflows, turning images and scans into usable text. But real-world images introduce distortion, noise, and complex layouts that basic OCR often struggles with. Today’s teams need syste
- undated | [What Is Agentic OCR? The Next Evolution of Intelligent Document Automation](https://www.llamaindex.ai/blog/agentic-ocr) | Most OCR systems read documents but don’t understand them. Agentic OCR adds reasoning, self-correction, and adaptive model selection to document processing workflows. The result is more reliable automation that can handle layout changes, complex documents, and
- undated | [OCR for Accounts Payable: Benefits, Challenges, and Best Practices](https://www.llamaindex.ai/blog/ocr-for-accounts-payable) | Accounts payable teams process large volumes of invoices across inconsistent vendor formats, making manual workflows slow and error-prone. OCR for accounts payable automates invoice data extraction and transforms unstructured documents into structured financia

## B: skim (listing blurb only, not opened)

Agents, workflows, case studies and product posts with possibly transferable ideas.

- 2026-11-11 | [How We Pen Tested LlamaParse Against the OWASP LLM Top 10](https://www.llamaindex.ai/blog/how-we-harden-application-testing-for-the-most-sensitive-documents) | no blurb on listing
- 2026-11-05 | [How to Flexibly Deploy LlamaParse Wherever Your Data Lives](https://www.llamaindex.ai/blog/how-to-flexibly-deploy-llamaparse-wherever-your-data-lives) | no blurb on listing
- 2026-09-22 | [LiteParse Updates: September 2026](https://www.llamaindex.ai/blog/liteparse-updates-september-2026) | LiteParse is now faster and more accurate: PDFium allocator work cut text extraction to 2.8ms/page, table accuracy jumped across every benchmark, markdown blocks ship with bounding boxes for visual grounding, and a new is-complex API routes hard documents to t
- 2026-07-16 | [Introducing liteparse-grpc: A gRPC Server for LiteParse](https://www.llamaindex.ai/blog/introducing-liteparse-grpc-a-grpc-server-for-liteparse) | LiteParse now has a gRPC server alongside its existing REST server, giving backend services a typed, binary-framed way to reach LiteParse's document parsing features.
- 2026-06-26 | [Bring your Document Workflows to n8n with the LlamaParse Node](https://www.llamaindex.ai/blog/bring-your-document-workflows-to-n8n-with-the-llamaparse-node) | The LlamaParse Platform community node for n8n has reached v6 and is now an officially verified n8n community node.
- 2026-06-24 | [Extending the LlamaParse MCP for More Document Processing Power](https://www.llamaindex.ai/blog/extending-the-llamaparse-mcp-for-more-document-processing-power) | LlamaParse MCP added two major capabilities: Extract (using generateExtractionConfig and extractFile for schema-based structured data extraction) and Index v2 (a managed knowledge base exposing listIndexes, findFilesInIndex, readFileFromIndex, grepFileFromInde
- 2026-06-18 | [Markdown Comes to LiteParse](https://www.llamaindex.ai/blog/markdown-comes-to-liteparse) | LiteParse v2.1 ships with fast markdown output
- 2026-06-15 | [Building a Better LiteParse Skill with Evals](https://www.llamaindex.ai/blog/building-a-better-liteparse-skill-with-evals) | A LiteParse skill for PDF parsing was refined through trace analysis and evals, cutting per-question cost by 37% while improving LLM-judged answer quality versus raw PDF reading.
- 2026-06-02 | [Designing a Visual Document Intelligence Workflow with LlamaParse](https://www.llamaindex.ai/blog/designing-a-visual-document-intelligence-workflow-with-llamaparse) | Parse-Flow is an open-source workflow designer that puts four core primitives (parsing, extraction, classification, and splitting) on a visual canvas, backed by an async worker and a live event dashboard. This post walks through how it's built and why getting
- 2026-05-27 | [LiteParse v2.0 Runs Everywhere](https://www.llamaindex.ai/blog/liteparse-v2-0-runs-everywhere) | Up to 100x faster and adds to Typescript with Rust, Python, Node, and even Edge support.
- 2026-05-19 | [Building a Financial Due Diligence Agent with LiteParse](https://www.llamaindex.ai/blog/building-a-financial-due-diligence-agent-with-liteparse) | In this post, I walk through a demo app: an AI agent that ingests SEC filings, answers questions, and highlights the exact source text on the original PDF page. The whole thing is ~600 lines of Next.js code, no vector database required, just LiteParse, keywor
- 2026-05-12 | [LiteParse Server: Self-Hostable Document Parsing](https://www.llamaindex.ai/blog/liteparse-server-self-hostable-document-parsing) | liteparse-server is a self-hosted HTTP backend for document parsing that sits between naive extraction tools and expensive cloud APIs. It aims to be fast, local, and accurate, preserving the spatial layout of text rather than just dumping raw content, which ma
- 2026-04-29 | [LlamaParse MCP: Agentic OCR tools for your AI agents](https://www.llamaindex.ai/blog/llamaparse-mcp-the-tooling-layer-for-your-document-agents) | We refactored the LlamaParse MCP around agentic document processing, Parse, Classify, and Split. Here's a guide on how how to connect Claude, Cursor, or Copilot in under a minute to give your agent the ability to read complex documents.
- 2026-04-27 | [Build Automated Loan Income Verification with LlamaParse + Claude Agent SDK](https://www.llamaindex.ai/blog/build-automated-loan-income-verification-with-llamaparse-claude-agent-sdk) | A working pipeline for mortgage income verification: LlamaParse Extract pulls structured data from the 1003, W-2, pay stub, and bank statement, then Claude cross-validates it for income consistency, employer name matching, and deposit patterns. Same pattern wo
- 2026-04-09 | [Beyond Raw Text: How LlamaParse and LiteParse Give Agents Real Document Understanding](https://www.llamaindex.ai/blog/beyond-raw-text-how-llamaparse-and-liteparse-give-agents-real-document-understanding) | AI agents are only as good as the context they receive, and most document tools feed them garbled text stripped of structure, images, and layout. LlamaParse and LiteParse give agents a structured, semantically rich document understanding layer, turning comple
- 2026-03-19 | [LiteParse: Local Document Parsing for AI Agents](https://www.llamaindex.ai/blog/liteparse-local-document-parsing-for-ai-agents) | The core processing engine behind LlamaParse is now open source. LiteParse runs entirely locally, has zero Python dependencies, and is built around how agents actually iterate on documents: parse text fast, fall back to screenshots when you need visual reasoni
- 2026-03-12 | [Parsing the Unreadable: How LlamaParse Handles Legal Discovery Documents](https://www.llamaindex.ai/blog/parsing-the-unreadable-how-llamaparse-handles-legal-discovery-documents) | Discovery documents are designed to be difficult. Scanned at low resolution, black and white, sometimes intentionally degraded, and lawyers are expected to search through hundreds of thousands of them. Traditional OCR breaks on exactly these documents, and an
- 2026-03-03 | [LlamaIndex is more than a RAG Framework. It is Agentic Document Processing.](https://www.llamaindex.ai/blog/llamaindex-is-more-than-a-rag-framework) | LlamaIndex started as a RAG framework. It's evolved into something more focused: best-in-class document infrastructure for agentic work automation. As agent reasoning and coding tools advanced, framework abstractions became less critical. What hasn't changed i
- 2026-02-26 | [Creating a Deal Sourcing Agent with LlamaAgents Builder](https://www.llamaindex.ai/blog/creating-a-deal-sourcing-agent-with-llamaagents-builder) | LlamaAgents Builder lets you go from a plain-language description to a deployed document processing agent. We walk through building a private equity deal-sourcing agent that classifies deal memos into investment strategies and extracts key financial metrics, a
- 2026-02-03 | [Skills vs MCP tools for agents: when to use what](https://www.llamaindex.ai/blog/skills-vs-mcp-tools-for-agents-when-to-use-what) | A somewhat heated debate has been going on recently: whether you should use skills or MCPs to allow your agents to interact with tools or access domain-specific knowledge. While the two options overlap, there are important differences around setup, execution a
- 2026-01-28 | [LlamaAgents Builder: Idea To Deployed Agent in Minutes](https://www.llamaindex.ai/blog/llamaagents-builder-idea-to-deployed-agent-in-minutes) | Introducing the LlamaAgents Builder: describe what you need in natural language, and let us generate the appropriate agent workflow with coding agents. Need to classify financial statements and extract key metrics? Want to split resumes by section and pull str
- 2026-01-27 | [Building Back Office Agents with LlamaParse & LlamaAgents](https://www.llamaindex.ai/blog/building-back-office-agents-with-llamacloud-and-llamaagents) | A lot of admin work is repetitive, multi-step document workflows. Invoice processing, resume screening, contract management. The challenge is that documents are designed by humans, for humans, with fancy layouts and complex structures. This article shows how t
- 2026-01-22 | [Announcing New LlamaParse SDKs and Parse API v2](https://www.llamaindex.ai/blog/announcing-new-llamacloud-sdks-and-parse-api-v2) | LlamaParse v2 is now available through our new API v2 and redesigned llama-cloud SDKs for Python and TypeScript. We've rebuilt the API with structured configuration objects that replace the flat parameter lists of v1, making it easier to find and understand pa
- 2026-01-15 | [Files Are All You Need](https://www.llamaindex.ai/blog/files-are-all-you-need) | Agents are converging on files and filesystems as their primary interface for context management. Instead of agents with 100+ MCP tools, we're seeing a shift toward agents with access to ~5-10 core tools and a filesystem. This pattern is emerging across coding
- 2025-11-18 | [Announcing LlamaAgents Open Preview: Build, Serve & Deploy Document Agents](https://www.llamaindex.ai/blog/llamaagents-build-serve-and-deploy-document-agents) | LlamaAgents is now in open preview, focusing on document extraction agents. It combines LlamaParse's document processing with Agent Workflows orchestration, build multi-step workflows and deploy to production with a single command. Get started with llamactl ini
- 2025-09-22 | [Adding Document Understanding to Claude Code](https://www.llamaindex.ai/blog/adding-document-understanding-to-claude-code) | Adding Document Understanding to Claude Code enhances its capabilities by enabling users to extract insights from unstructured data. This integration streamlines workflows and improves efficiency in processing documents across various formats.
- 2025-09-05 | [SemTools: Are Coding Agents all you Need?](https://www.llamaindex.ai/blog/semtools-are-coding-agents-all-you-need) | SemTools explores the evolving role of coding agents in software development, questioning whether they can fully replace traditional coding practices. This post delves into the strengths and limitations of these automated tools, highlighting the importance of
- 2025-09-03 | [Jeppesen (a Boeing Company) Saves ~2,000 Engineering Hours with Unified Chat Framework](https://www.llamaindex.ai/blog/jeppesen-a-boeing-company-saves-2-000-engineering-hours-with-unified-chat-framework-built-on) | Jeppesen, a Boeing Company, has successfully streamlined its operations by implementing a unified chat framework, resulting in an impressive savings of approximately 2,000 engineering hours. This innovative approach not only enhances communication but also boo
- 2025-08-20 | [StackAI Uses LlamaParse to Power High-Accuracy Retrieval for its Enterprise Document Agents](https://www.llamaindex.ai/blog/stackai-uses-llamacloud-to-power-high-accuracy-retrieval-for-its-enterprise-document-agents) | StackAI leverages LlamaParse to enhance its enterprise document agents, achieving high accuracy in information retrieval. This innovative integration empowers businesses to access and manage their documents more efficiently than ever before.
- 2025-08-12 | [How SkySQL Enables Smarter Text-to-SQL Agents with LlamaIndex](https://www.llamaindex.ai/blog/how-skysql-enables-smarter-text-to-sql-agents-with-llamaindex) | SkySQL enhances the capabilities of text-to-SQL agents powered by LlamaIndex, enabling them to interpret and execute complex queries more efficiently. This integration streamlines the process of transforming natural language into SQL commands, making data inte
- 2025-08-05 | [Data Ingestion Pipelines: Delphi + LlamaParse](https://www.llamaindex.ai/blog/clean-inputs-smarter-minds-how-delphi-uses-llamacloud-to-power-better-data-ingestion-pipelines) | no blurb on listing
- 2025-07-03 | [Context Engineering - What it is, and techniques to consider](https://www.llamaindex.ai/blog/context-engineering-what-it-is-and-techniques-to-consider) | Learn what context engineering is, how it differs from prompt engineering, and techniques for memory, tool selection, and context window optimization.
- 2025-06-30 | [Announcing Workflows 1.0: A Lightweight Framework for Agentic systems](https://www.llamaindex.ai/blog/announcing-workflows-1-0-a-lightweight-framework-for-agentic-systems) | Workflows 1.0 is here, introducing a lightweight framework designed specifically for agentic systems. This innovative tool streamlines processes, empowering users to create and manage complex workflows with ease.
- 2025-06-05 | [Introducing the Spreadsheet Agent, in private preview](https://www.llamaindex.ai/blog/introducing-the-spreadsheet-agent-in-private-preview) | Introducing the Spreadsheet Agent, a powerful new tool designed to enhance your data management experience. Currently in private preview, this innovative solution streamlines spreadsheet tasks, making it easier to analyze and manipulate data efficiently.
- 2025-05-02 | [Building Smarter AI SDRs with LlamaParse: How 11x.ai Shrinks Ramp Time to Days](https://www.llamaindex.ai/blog/building-smarter-ai-sdrs-with-llamaparse-how-11x-ai-shrinks-ramp-time-to-days) | 11x.ai leverages LlamaParse to revolutionize the onboarding process for AI sales development representatives (SDRs), significantly reducing ramp time from weeks to mere days. This innovative approach not only enhances efficiency but also empowers teams to achi
- 2025-04-25 | [Bending without breaking: optimal design patterns for effective agents](https://www.llamaindex.ai/blog/bending-without-breaking-optimal-design-patterns-for-effective-agents) | Effective agents thrive on flexible design patterns that allow them to adapt to changing environments without losing stability. This post explores innovative strategies for creating resilient agents that can bend under pressure while maintaining their core fun
- 2025-04-25 | [Condo Purchase Review: How CondoScan Works](https://www.llamaindex.ai/blog/case-study-how-condoscan-is-simplifying-condo-purchases-with-llamaindex-and-llamaparse) | no blurb on listing
- 2025-02-11 | [Case Study: How Caidera.ai Accelerates Life Sciences Marketing with LlamaIndex](https://www.llamaindex.ai/blog/case-study-how-caidera-ai-accelerates-life-sciences-marketing-with-llamaindex) | Caidera.ai revolutionizes life sciences marketing by leveraging LlamaIndex to enhance data organization and insights. This case study explores the innovative strategies and measurable outcomes that demonstrate the transformative impact of advanced AI tools in
- 2025-01-28 | [Case study: Tender RFP agent for Construction Sector with SoftIQ](https://www.llamaindex.ai/blog/case-study-tender-rfp-agent-for-construction-sector-with-softiq) | Discover how SoftIQ's innovative Tender RFP agent transformed the construction sector by streamlining the bidding process, enhancing efficiency, and reducing costs. This case study highlights the significant impact of technology on traditional industry practic
- 2025-01-27 | [Revolutionizing Medical Insurance Analysis with Agentic claim estimation](https://www.llamaindex.ai/blog/revolutionizing-medical-insurance-analysis-with-agentic-claim-estimation) | Agentic claim estimation is transforming the way medical insurance analysis is conducted by leveraging advanced technologies to enhance accuracy and efficiency. This innovative approach not only streamlines the claims process but also improves decision-making
- 2025-01-22 | [Introducing AgentWorkflow: A Powerful System for Building AI Agent Systems](https://www.llamaindex.ai/blog/introducing-agentworkflow-a-powerful-system-for-building-ai-agent-systems) | AgentWorkflow is a groundbreaking platform designed to simplify the creation of AI agent systems, empowering developers to streamline their workflows and enhance productivity. With its intuitive interface and robust features, AgentWorkflow transforms the way A
- 2024-12-20 | [The Year in LlamaIndex: 2024](https://www.llamaindex.ai/blog/the-year-in-llamaindex-2024) | 2024 marks a pivotal year for LlamaIndex, showcasing innovative advancements and exciting new features that enhance user experience. As we reflect on the past year's achievements, we look forward to a future filled with growth and community engagement.
- 2024-12-17 | [LlamaReport Preview: Transform any Documents into Structured Reports](https://www.llamaindex.ai/blog/llamareport-preview-transform-any-documents-into-structured-reports) | LlamaReport offers an innovative solution for converting unstructured documents into organized, easy-to-read reports. This tool streamlines the reporting process, making it simpler for users to extract valuable insights from their documents.
- 2024-11-25 | [Case study: Streamlined Research Paper Analysis with LlamaParse at Arcee AI](https://www.llamaindex.ai/blog/case-study-streamlined-research-paper-analysis-with-llamaparse-at-arcee-ai) | LlamaParse has revolutionized the way Arcee AI conducts research paper analysis, significantly enhancing efficiency and accuracy. This case study explores the innovative methods employed and the impressive results achieved through this powerful tool.
- 2024-11-11 | [Case Study: Pursuit Transforms Public Sector Insights with LlamaParse](https://www.llamaindex.ai/blog/pursuit-transforms-public-sector-insights-with-llamaparse) | Pursuit is revolutionizing public sector data analysis through its innovative LlamaParse technology. This case study explores how LlamaParse enhances decision-making and drives efficiency in government operations.
- 2024-10-25 | [Developer Project Spotlight: Building an AI Sales Assistant with LlamaIndex and NVIDIA NIM](https://www.llamaindex.ai/blog/case-study-building-an-ai-sales-assistant-with-llamaindex-and-nvidia-nim) | Discover how developers are harnessing the power of LlamaIndex and NVIDIA NIM to create an innovative AI sales assistant that streamlines customer interactions and enhances sales strategies. This project showcases the potential of integrating advanced AI tools
- 2024-09-04 | [Case Study: Netchex: More Efficient HR Operations with LlamaIndex Powered AskHR + Netchex AI](https://www.llamaindex.ai/blog/case-study-netchex-more-efficient-hr-operations-with-llamaindex-powered-askhr-netchex-ai) | Netchex has transformed its HR operations by integrating LlamaIndex-powered AskHR with its systems, resulting in increased efficiency and streamlined processes. This case study explores the innovative solutions that have enhanced employee experience and produc
- 2024-08-29 | [Case Study: GymNation Revolutionizes Fitness with AI Agents Powering Member Experiences](https://www.llamaindex.ai/blog/case-study-gymnation-revolutionizes-fitness-with-ai-agents-powering-member-experiences) | GymNation is transforming the fitness industry by leveraging AI agents to enhance member experiences, providing personalized support and engagement like never before. This case study explores the innovative strategies that set GymNation apart in a competitive
- 2024-08-01 | [Introducing workflows beta: a new way to create complex AI applications with LlamaIndex](https://www.llamaindex.ai/blog/introducing-workflows-beta-a-new-way-to-create-complex-ai-applications-with-llamaindex) | Introducing workflows beta revolutionizes the way developers create complex AI applications using LlamaIndex. This new feature streamlines the development process, allowing users to build sophisticated workflows with ease and efficiency.
- 2024-07-30 | [Dynamic Retrieval with LlamaParse](https://www.llamaindex.ai/blog/dynamic-retrieval-with-llamacloud) | LlamaParse revolutionizes data access with its innovative dynamic retrieval system, enabling users to efficiently query vast datasets in real-time. This cutting-edge approach enhances decision-making and streamlines operations across various industries.
- 2024-07-17 | [Case Study: How Scaleport.ai Accelerated Development and Improved Sales with LlamaParse](https://www.llamaindex.ai/blog/case-study-how-scaleport-ai-accelerated-development-and-improved-sales-with-llamacloud) | Scaleport.ai experienced a remarkable transformation in its development processes and sales performance through the innovative solutions offered by LlamaParse. This case study highlights the strategic partnership that enabled Scaleport.ai to streamline operati
- 2024-07-10 | [Case study: Lyzr: Taking autonomous AI agents to $1M+ ARR with LlamaIndex](https://www.llamaindex.ai/blog/case-study-lyzr-taking-autonomous-ai-agents-to-usd1m-arr-with-llamaindex) | Lyzr has successfully harnessed the power of LlamaIndex to propel its autonomous AI agents to over $1 million in annual recurring revenue. This case study explores the innovative strategies and technologies that fueled their remarkable growth.
- 2024-03-18 | [One-click Open Source RAG Observability with Langfuse](https://www.llamaindex.ai/blog/one-click-open-source-rag-observability-with-langfuse) | Langfuse revolutionizes observability in open-source Retrieval-Augmented Generation (RAG) systems by offering a seamless one-click solution. This innovative tool empowers developers to track and optimize their RAG implementations effortlessly.

## Claims to treat with care

- Every ParseBench, ParseBench-2, ExtractBench and ExtractBench Pro number is produced by LlamaIndex, which also sells the top-ranked product. No independent replication is cited in any post.
- Numbers disagree between posts or within one post: ParseBench-2 top score is 89.8 in the launch post, 88.4 in its cost comparison, and 90.1 in the Dec 3 post (different snapshots); "Best OCR Models" gives two different Chandra gaps on olmOCR-bench; ExtractBench top score 95.6 vs Codex 93.6 vs 93.5 across posts; LlamaParse Agentic Plus is 45 credits in the v2 post but 25 in the model ranking post (pricing changed).
- Model names in late 2026 posts (Opus 5.5, GPT-6.1 Terra, Gemini 4 Argon) were taken from the posts as written; not checked.
- Single-document demos (24-field loan form, one bank statement, one fund filing) are illustrations, not accuracy rates. The 24/24 form result used clean digital renders.
- Accuracy-jump claims without a method: "10-20% to 99-100%" (deep-extraction), "5%+ higher" (LLM APIs post), "40% error reduction from synthetic data" (ocr-accuracy), CER and WER ranges and "open source 88 to 94%, enterprise 96 to 98%" (ocr-accuracy), cost per invoice $10 to $20 vs under $1 (ocr-for-invoices), straight-through rates 60-80% vs 90-95% (review-queues).
- The 98% field accuracy gives 38% bad forms arithmetic and the 97% gives 54% clean documents assume independent errors; real errors correlate.
- Confidence scores: computation not disclosed; calibration shown on one benchmark and one tier; recall was only about two thirds at the 97% precision cutoff.
- Almost nothing is measured on receipts. Benchmarks use financial reports, insurance filings, government forms, SEC filings, so cost and tier conclusions may not transfer to thermal-paper phone photos.
- Max effort cost rose about 56x on one category with only 7 documents; small category samples are unstable.
- Latency and throughput figures are single-GPU or single-laptop, undisclosed page mix.
- WebFetch digests were model-written; a figure could be mis-transcribed. Check the post before quoting a number.

## C: skipped (collapsed)

<details>
<summary>C titles (293 posts)</summary>

- 2026-09-04 | [Au Revoir, Stainless](https://www.llamaindex.ai/blog/au-revoir-stainless)
- 2026-08-26 | [Exploring Static Embedding Retrieval](https://www.llamaindex.ai/blog/exploring-static-embedding-retrieval)
- 2026-07-15 | [LlamaIndex Newsletter 7-15-26](https://www.llamaindex.ai/blog/llamaindex-newsletter-26-07-15)
- 2026-07-08 | [LlamaIndex Newsletter 7-8-26](https://www.llamaindex.ai/blog/llamaindex-newsletter-26-07-08)
- 2026-06-29 | [Announcing Retrieval Harness](https://www.llamaindex.ai/blog/announcing-retrieval-harness)
- 2026-06-10 | [LlamaIndex Newsletter 6-10-26](https://www.llamaindex.ai/blog/llamaindex-newsletter-6-10-26)
- 2026-05-26 | [LlamaIndex Newsletter 5-26-26](https://www.llamaindex.ai/blog/llamaindex-newsletter-5-26-26)
- 2026-05-26 | [Is grep all you need? Lexical VS Sematic Search for Agents](https://www.llamaindex.ai/blog/is-grep-all-you-need-lexical-vs-sematic-search-for-agents)
- 2026-05-19 | [LlamaIndex Newsletter 5-19-26](https://www.llamaindex.ai/blog/llamaindex-newsletter-5-19-26)
- 2026-04-21 | [LlamaIndex Newsletter 2026-04-21](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-04-21)
- 2026-04-14 | [LlamaIndex Newsletter 2026-04-14](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-04-14)
- 2026-03-31 | [LlamaIndex Newsletter 2026-03-31](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-03-31)
- 2026-03-24 | [LlamaIndex Newsletter 2026-03-24](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-03-24)
- 2026-03-17 | [LlamaIndex Newsletter 2026-03-17](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-03-17)
- 2026-03-10 | [Build a Searchable Audio Knowledge Base with Gemini Embedding 2 and LlamaParse](https://www.llamaindex.ai/blog/build-a-searchable-audio-knowledge-base-with-gemini-embedding-2-and-llamaparse)
- 2026-03-10 | [LlamaIndex Newsletter 2026-03-10](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-03-10)
- 2026-02-24 | [LlamaIndex Newsletter 2026-02-24](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-02-24)
- 2026-02-17 | [LlamaIndex Newsletter 2026-02-17](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-02-17)
- 2026-02-11 | [On the Incoming Slopocalypse and the Death(?) of Open Source](https://www.llamaindex.ai/blog/on-the-incoming-slopocalypse-and-the-death-of-open-source)
- 2026-02-10 | [LlamaIndex Newsletter 2026-02-10](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-02-10)
- 2026-02-03 | [LlamaIdnex Newsletter 2026-02-03](https://www.llamaindex.ai/blog/llamaidnex-newsletter-2026-02-03)
- 2026-01-27 | [LlamaIndex Newsletter 2026-01-27](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-01-27)
- 2026-01-20 | [LlamaIndex Newsletter 2026-01-20](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-01-20)
- 2026-01-13 | [LlamaIndex Newsletter 2026-01-13](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-01-13)
- 2026-01-13 | [Did Filesystem Tools Kill Vector Search?](https://www.llamaindex.ai/blog/did-filesystem-tools-kill-vector-search)
- 2026-01-06 | [LlamaIndex Newsletter 2026-01-06](https://www.llamaindex.ai/blog/llamaindex-newsletter-2026-01-06)
- 2025-12-30 | [LlamaIndex Newsletter - Looking Back on 2025](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-12-30)
- 2025-12-23 | [LlamaIndex Newsletter 2025-12-23](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-12-23)
- 2025-12-16 | [LlamaIndex Newsletter 2025-12-16](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-12-16)
- 2025-12-15 | [Making Coding Agents Safe: Using LlamaIndex to Secure Filesystem Access](https://www.llamaindex.ai/blog/making-coding-agents-safe-using-llamaindex)
- 2025-12-09 | [LlamaIndex Newsletter 2025-12-09](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-12-09)
- 2025-12-02 | [LlamaIndex Newsletter 2025-12-02](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-12-02)
- 2025-11-25 | [LlamaIndex Newsletter 2025-11-25](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-11-25)
- 2025-11-18 | [LlamaIndex Newsletter 2025-11-18](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-11-18)
- 2025-11-11 | [LlamaIndex Newsletter 2025-11-11](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-11-11)
- 2025-11-04 | [LlamaIndex Newsletter 2025-11-04](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-11-04)
- 2025-10-31 | [Adding Native MCP to LlamaIndex Docs](https://www.llamaindex.ai/blog/adding-native-mcp-to-llamaindex-docs)
- 2025-10-28 | [LlamaIndex Newsletter 2025-10-28](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-10-28)
- 2025-10-21 | [LlamaIndex Newsletter 2025-10-21](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-10-21)
- 2025-10-14 | [LlamaIndex Newsletter 2025-10-14](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-10-14)
- 2025-10-07 | [LlamaIndex Newsletter 2025-10-07](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-10-07)
- 2025-09-30 | [LlamaIndex Newsletter 2025-09-30](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-09-30)
- 2025-09-23 | [LlamaIndex Newsletter 2025-09-23](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-09-23)
- 2025-09-16 | [LlamaParse One Year Later: The Complete Document Automation Platform](https://www.llamaindex.ai/blog/llamacloud-one-year-later-the-complete-document-automation-platform)
- 2025-09-09 | [LlamaIndex Newsletter 2025-09-09](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-09-09)
- 2025-09-02 | [LlamaIndex Newsletter 2025-09-02](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-09-02)
- 2025-08-26 | [LlamaIndex Newsletter 2025-08-26](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-08-26)
- 2025-08-25 | [The Future of Vibe-Coding Agents](https://www.llamaindex.ai/blog/the-future-of-vibe-coding-agents)
- 2025-08-19 | [LlamaIndex Newsletter 2025-08-19](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-08-19)
- 2025-08-14 | [Give AI Agents Web Access with Bright Data and LlamaIndex](https://www.llamaindex.ai/blog/give-ai-agents-web-access-with-bright-data-and-llamaindex)
- 2025-08-12 | [LlamaIndex Newsletter 2025-08-12](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-08-12)
- 2025-08-07 | [Automate Workflows with Document Agents: A Complete Tutorial to Building Context-Aware AI with LlamaParse](https://www.llamaindex.ai/blog/automate-workflows-with-document-agents-a-complete-tutorial-to-building-context-aware-AI)
- 2025-08-05 | [LlamaIndex Newsletter 2025-08-05](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-08-05)
- 2025-07-31 | [The Future of Autonomous Agents Needs to Be Reliable](https://www.llamaindex.ai/blog/the-future-of-autonomous-agents-needs-to-be-reliable-mongodb)
- 2025-07-29 | [LlamaIndex Newsletter 2025-07-29](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-07-29)
- 2025-07-28 | [Build Smarter AI Agents with Oxylabs and LlamaIndex](https://www.llamaindex.ai/blog/build-smarter-ai-agents-with-oxylabs-and-llamaindex)
- 2025-07-22 | [LlamaIndex Newsletter 2025-07-22](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-07-22)
- 2025-07-15 | [LlamaIndex Newsletter 2025-07-15](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-07-15)
- 2025-07-08 | [LlamaIndex Newsletter 2025-07-08](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-07-08)
- 2025-07-03 | [Evaluating RAG with DeepEval and LlamaIndex](https://www.llamaindex.ai/blog/evaluating-rag-with-deepeval-and-llamaindex)
- 2025-07-02 | [4 Ways LlamaParse Scales Enterprise RAG](https://www.llamaindex.ai/blog/4-ways-llamacloud-scales-enterprise-rag)
- 2025-07-01 | [LlamaIndex Newsletter 2025-07-01](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-07-01)
- 2025-06-25 | [Create a Meeting Notetaker Agent for Notion with LlamaIndex and Zoom RTMS](https://www.llamaindex.ai/blog/create-a-meeting-notetaker-agent-for-notion-with-llamaindex-and-zoom-rtms)
- 2025-06-24 | [LlamaIndex Newsletter 2025-06-24](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-06-24)
- 2025-06-18 | [Announcing easy agentic frontends with AG-UI and CopilotKit](https://www.llamaindex.ai/blog/announcing-easy-agentic-frontends-with-ag-ui-and-copilotkit)
- 2025-06-18 | [Does MCP Kill Vector Search?](https://www.llamaindex.ai/blog/does-mcp-kill-vector-search)
- 2025-06-17 | [LlamaIndex Newsletter 2025-06-17](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-06-17)
- 2025-06-10 | [LlamaIndex Newsletter 2025-06-10](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-06-10)
- 2025-06-03 | [LlamaIndex Newsletter 2025-06-03](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-06-03)
- 2025-05-29 | [RAG is dead, long live agentic retrieval](https://www.llamaindex.ai/blog/rag-is-dead-long-live-agentic-retrieval)
- 2025-05-27 | [LlamaIndex Newsletter 2025-05-27](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-05-27)
- 2025-05-21 | [Python Tooling at Scale: LlamaIndex’s Monorepo Overhaul](https://www.llamaindex.ai/blog/python-tooling-at-scale-llamaindex-s-monorepo-overhaul)
- 2025-05-20 | [LlamaIndex Newsletter 2025-05-20](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-05-20)
- 2025-05-13 | [Improved Long & Short-Term Memory for LlamaIndex Agents](https://www.llamaindex.ai/blog/improved-long-and-short-term-memory-for-llamaindex-agents)
- 2025-05-13 | [LlamaIndex Newsletter 2025-05-13](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-05-13)
- 2025-05-06 | [LlamaIndex Newsletter 2025-05-06](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-05-06)
- 2025-05-01 | [LlamaIndex Welcomes Investments from Databricks and KPMG](https://www.llamaindex.ai/blog/llamaindex-welcomes-investments-from-databricks-and-kpmg)
- 2025-04-29 | [LlamaIndex Newsletter 2025-04-29](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-04-29)
- 2025-04-28 | [Configuring Solace as LlamaDeploy's Event Broker](https://www.llamaindex.ai/blog/configuring-solace-as-llamadeploy-s-event-broker)
- 2025-04-22 | [LlamaIndex Newsletter 2025-04-22](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-04-22)
- 2025-04-15 | [LlamaIndex Newsletter 2025-04-15](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-04-15)
- 2025-03-25 | [LlamaIndex Newsletter 2025-03-25](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-03-25)
- 2025-03-18 | [LlamaIndex Newsletter 2025-03-18](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-03-18)
- 2025-03-11 | [LlamaIndex Newsletter 2025-03-11](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-03-11)
- 2025-03-04 | [LlamaIndex Newsletter 2025-03-04](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-03-04)
- 2025-03-04 | [Announcing our Series A and LlamaParse General Availability](https://www.llamaindex.ai/blog/announcing-our-series-a-and-llamacloud-general-availability)
- 2025-02-25 | [LlamaIndex Newsletter 2025-02-25](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-02-25)
- 2025-02-19 | [Announcing early access to LlamaParse EU](https://www.llamaindex.ai/blog/announcing-early-access-to-llamacloud-eu)
- 2025-02-18 | [LlamaIndex Newsletter 2025-02-18](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-02-18)
- 2025-02-11 | [LlamaIndex Newsletter 2025-02-11](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-02-11)
- 2025-02-04 | [LlamaIndex Newsletter 2025-02-04](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-02-04)
- 2025-01-28 | [LlamaIndex Newsletter 2025-01-28](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-01-28)
- 2025-01-21 | [LlamaIndex Newsletter 2025-01-21](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-01-21)
- 2025-01-15 | [Building knowledge graph agents with LlamaIndex Workflows](https://www.llamaindex.ai/blog/building-knowledge-graph-agents-with-llamaindex-workflows)
- 2025-01-14 | [LlamaIndex Newsletter 2025-01-14](https://www.llamaindex.ai/blog/llamaindex-newsletter-2025-01-14)
- 2025-01-06 | [Document Research Assistant for Blog Creation with NVIDIA NIM microservices](https://www.llamaindex.ai/blog/document-research-assistant-for-blog-creation-with-nvidia-nim-microservices)
- 2024-12-24 | [LlamaIndex Newsletter 2024-12-24](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-12-24)
- 2024-12-17 | [LlamaIndex Newsletter 2024-12-17](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-12-17)
- 2024-12-10 | [LlamaIndex Newsletter 2024-12-10](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-12-10)
- 2024-12-06 | [Permissions-aware content retrieval with SharePoint and LlamaParse](https://www.llamaindex.ai/blog/permissions-aware-content-retrieval-with-sharepoint-and-llamacloud)
- 2024-12-03 | [LlamaIndex Newsletter 2024-12-03](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-12-03)
- 2024-11-26 | [LlamaIndex Newsletter 2024-11-26](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-11-26)
- 2024-11-21 | [Constructing a Knowledge Graph with LlamaIndex and Memgraph](https://www.llamaindex.ai/blog/constructing-a-knowledge-graph-with-llamaindex-and-memgraph)
- 2024-11-19 | [Announcing the LlamaIndex integration with Azure AI](https://www.llamaindex.ai/blog/announcing-the-llamaindex-integration-with-azure-ai)
- 2024-11-19 | [LlamaIndex Newsletter 2024-11-19](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-11-19)
- 2024-11-14 | [Automatically generating cloud configurations: Introducing RAGformation](https://www.llamaindex.ai/blog/automatically-generating-cloud-configurations-introducing-ragformation)
- 2024-11-11 | [PureML: automated data clean up and refactoring](https://www.llamaindex.ai/blog/pureml-automated-data-clean-up-and-refactoring)
- 2024-11-08 | [Using NVIDIA NIM for Agent-Enhanced AI Query Engines with LlamaIndex](https://www.llamaindex.ai/blog/using-nvidia-nim-for-agent-enhanced-ai-query-engines-with-llamaindex)
- 2024-11-07 | [RAG Context Refinement Agent](https://www.llamaindex.ai/blog/rag-context-refinement-agent)
- 2024-11-05 | [Building Blocks of LLM Report Generation: Beyond Basic RAG](https://www.llamaindex.ai/blog/building-blocks-of-llm-report-generation-beyond-basic-rag)
- 2024-11-05 | [LlamaIndex Newsletter 2024-11-05](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-11-05)
- 2024-11-01 | [OilyRAGs: Building a RAG-powered mechanic's assistant with AI](https://www.llamaindex.ai/blog/oilyrags-building-a-rag-powered-mechanic-assistant-with-ai)
- 2024-10-29 | [LlamaIndex Newsletter 2024-10-29](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-10-29)
- 2024-10-24 | [Gift Genie: an agent that doesn't save you time](https://www.llamaindex.ai/blog/hackathon-winner-gift-genie-an-agent-that-doesn-t-save-you-time)
- 2024-10-22 | [LlamaIndex Newsletter 2024-10-22](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-10-22)
- 2024-10-17 | [Agentic RAG-a-thon 2: winners and recap](https://www.llamaindex.ai/blog/agentic-rag-a-thon-2-winners-and-recap)
- 2024-10-15 | [LlamaIndex Newsletter 2024-10-15](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-10-15)
- 2024-10-08 | [LlamaIndex Newsletter 2024-10-08](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-10-08)
- 2024-10-01 | [LlamaIndex Newsletter 2024-10-01](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-10-01)
- 2024-09-24 | [LlamaIndex Newsletter 2024-09-24](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-09-24)
- 2024-09-18 | [LlamaIndex Newsletter 2024-09-18](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-09-18)
- 2024-09-17 | [Multimodal RAG Guide: Index Text + Images](https://www.llamaindex.ai/blog/multimodal-rag-in-llamacloud)
- 2024-09-10 | [LlamaIndex Newsletter 2024-09-10](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-09-10)
- 2024-09-05 | [Introducing llama-deploy, a microservice-based way to deploy LlamaIndex Workflows](https://www.llamaindex.ai/blog/introducing-llama-deploy-a-microservice-based-way-to-deploy-llamaindex-workflows)
- 2024-09-03 | [LlamaIndex Newsletter 2024-09-03](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-09-03)
- 2024-08-27 | [Building a serverless RAG application with LlamaIndex and Azure OpenAI](https://www.llamaindex.ai/blog/building-a-serverless-rag-application-with-llamaindex-and-azure-openai)
- 2024-08-27 | [LlamaIndex Newsletter 2024-08-27](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-08-27)
- 2024-08-22 | [Introducing LlamaIndex 0.11](https://www.llamaindex.ai/blog/introducing-llamaindex-0-11)
- 2024-08-21 | [Efficient Chunk Size Optimization for RAG Pipelines with LlamaParse](https://www.llamaindex.ai/blog/efficient-chunk-size-optimization-for-rag-pipelines-with-llamacloud)
- 2024-08-20 | [LlamaIndex Newsletter 2024-08-20](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-08-20)
- 2024-08-13 | [LlamaIndex Newsletter 2024-08-13](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-08-13)
- 2024-08-06 | [LlamaIndex Newsletter 2024-08-06](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-08-06)
- 2024-07-31 | [Jamba-Instruct's 256k context window on LlamaIndex](https://www.llamaindex.ai/blog/jamba-instruct-s-256k-context-window-on-llamaindex)
- 2024-07-30 | [LlamaIndex Newsletter 2024-07-30](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-07-30)
- 2024-07-23 | [LlamaIndex Newsletter 2024-07-23](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-07-23)
- 2024-07-19 | [Improving Vector Search - Reranking with PostgresML and LlamaIndex](https://www.llamaindex.ai/blog/improving-vector-search-reranking-with-postgresml-and-llamaindex)
- 2024-07-19 | [The latest updates to LlamaParse](https://www.llamaindex.ai/blog/the-latest-updates-to-llamacloud)
- 2024-07-17 | [Building a multi-agent concierge system](https://www.llamaindex.ai/blog/building-a-multi-agent-concierge-system)
- 2024-07-16 | [LlamaIndex Newsletter 2024-07-16](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-07-16)
- 2024-07-11 | [Arize AI and LlamaIndex Roll Out Joint Platform for Evaluating LLM Applications](https://www.llamaindex.ai/blog/arize-ai-and-llamaindex-roll-out-joint-platform-for-evaluating-llm-applications)
- 2024-07-09 | [LlamaParse - Built for Enterprise LLM App Builders](https://www.llamaindex.ai/blog/llamacloud-built-for-enterprise-llm-app-builders)
- 2024-07-09 | [LlamaIndex Newsletter 2024-07-09](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-07-09)
- 2024-07-02 | [LlamaIndex Newsletter 2024-07-02](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-07-02)
- 2024-06-26 | [Introducing llama-agents: A Powerful Framework for Building Production Multi-Agent AI Systems](https://www.llamaindex.ai/blog/introducing-llama-agents-a-powerful-framework-for-building-production-multi-agent-ai-systems)
- 2024-06-25 | [LlamaIndex Newsletter 2024-06-25](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-06-25)
- 2024-06-18 | [LlamaIndex Newsletter 2024-06-18](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-06-18)
- 2024-06-11 | [Customizing property graph index in LlamaIndex](https://www.llamaindex.ai/blog/customizing-property-graph-index-in-llamaindex)
- 2024-06-11 | [LlamaIndex Newsletter 2024-06-11](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-06-11)
- 2024-06-04 | [LlamaIndex Newsletter 2024-06-04](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-06-04)
- 2024-05-29 | [Introducing the Property Graph Index: A Powerful New Way to Build Knowledge Graphs with LLMs](https://www.llamaindex.ai/blog/introducing-the-property-graph-index-a-powerful-new-way-to-build-knowledge-graphs-with-llms)
- 2024-05-28 | [Simplify your RAG application architecture with LlamaIndex + PostgresML](https://www.llamaindex.ai/blog/simplify-your-rag-application-architecture-with-llamaindex-postgresml)
- 2024-05-28 | [LlamaIndex Newsletter 2024-05-28](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-05-28)
- 2024-05-23 | [Automate online tasks with MultiOn and LlamaIndex](https://www.llamaindex.ai/blog/automate-online-tasks-with-multion-and-llamaindex)
- 2024-05-22 | [Batch inference with MyMagic AI and LlamaIndex](https://www.llamaindex.ai/blog/batch-inference-with-mymagic-ai-and-llamaindex)
- 2024-05-21 | [Secure code execution in LlamaIndex with Azure Container Apps dynamic sessions](https://www.llamaindex.ai/blog/secure-code-execution-in-llamaindex-with-azure-container-apps-dynamic-sessions)
- 2024-05-21 | [LlamaIndex Newsletter 2024-05-21](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-05-21)
- 2024-05-14 | [Using LlamaIndex and llamafile to build a local, private research assistant](https://www.llamaindex.ai/blog/using-llamaindex-and-llamafile-to-build-a-local-private-research-assistant)
- 2024-05-14 | [LlamaIndex Newsletter 2024-05-14](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-05-14)
- 2024-05-07 | [LlamaIndex Newsletter 2024-05-07](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-05-07)
- 2024-04-30 | [LlamaIndex Newsletter 2024-04-30](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-04-30)
- 2024-04-29 | [Streamlining knowledge work with LlamaIndex, Fireworks and MongoDB](https://www.llamaindex.ai/blog/streamlining-knowledge-work-with-llamaindex-fireworks-and-mongodb)
- 2024-04-23 | [LlamaIndex Newsletter 2024-04-23](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-04-23)
- 2024-04-16 | [LlamaIndex Newsletter 2024-04-16](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-04-16)
- 2024-04-09 | [LlamaIndex Newsletter 2024-04-09](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-04-09)
- 2024-04-02 | [LlamaIndex Newsletter 2024-04-02](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-04-02)
- 2024-03-26 | [LlamaIndex Newsletter 2024-03-26](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-03-26)
- 2024-03-20 | [Secure RAG with LlamaIndex and LLM Guard by Protect AI](https://www.llamaindex.ai/blog/secure-rag-with-llamaindex-and-llm-guard-by-protect-ai)
- 2024-03-20 | [Retrieving Privacy-Safe Documents Over A Network](https://www.llamaindex.ai/blog/retrieving-privacy-safe-documents-over-a-network)
- 2024-03-19 | [Supercharge your LlamaIndex RAG Pipeline with UpTrain Evaluations](https://www.llamaindex.ai/blog/supercharge-your-llamaindex-rag-pipeline-with-uptrain-evaluations)
- 2024-03-19 | [LlamaIndex Newsletter 2024-03-19](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-03-19)
- 2024-03-18 | [LlamaIndex Accelerates Enterprise Generative AI with NVIDIA NIM](https://www.llamaindex.ai/blog/llamaindex-accelerates-enterprise-generative-ai-with-nvidia-nim)
- 2024-03-13 | [PII Detector: hacking privacy in RAG](https://www.llamaindex.ai/blog/pii-detector-hacking-privacy-in-rag)
- 2024-03-13 | [Launching the first GenAI-native document parsing platform](https://www.llamaindex.ai/blog/launching-the-first-genai-native-document-parsing-platform)
- 2024-03-12 | [LlamaIndex Newsletter 2024-03-12](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-03-12)
- 2024-03-05 | [LlamaIndex Newsletter 2024-03-05](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-03-05)
- 2024-03-05 | [LLM batch processing with MyMagic AI and LlamaIndex](https://www.llamaindex.ai/blog/llm-batch-processing-with-mymagic-ai-and-llamaindex)
- 2024-03-01 | [Towards Long Context RAG](https://www.llamaindex.ai/blog/towards-long-context-rag)
- 2024-02-29 | [Unlocking the 3rd Dimension for Generative AI (Part 1)](https://www.llamaindex.ai/blog/unlocking-the-3rd-dimension-for-generative-ai-part-1)
- 2024-02-27 | [Querying a network of knowledge with llama-index-networks](https://www.llamaindex.ai/blog/querying-a-network-of-knowledge-with-llama-index-networks-d784b4c3006f)
- 2024-02-27 | [LlamaIndex Newsletter 2024-02-27](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-02-27-4b9102a0f824)
- 2024-02-24 | [Bridging the Gap in Crisis Counseling: Introducing Counselor Copilot](https://www.llamaindex.ai/blog/bridging-the-gap-in-crisis-counseling-introducing-counselor-copilot-db42e26ab4f3)
- 2024-02-20 | [Introducing LlamaParse and LlamaParse](https://www.llamaindex.ai/blog/introducing-llamacloud-and-llamaparse-af8cedf9006b)
- 2024-02-20 | [LlamaIndex Newsletter 2024-02-20: introducing LlamaParse](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-02-20-introducing-llamacloud-30511f4662f4)
- 2024-02-17 | [MultiModal RAG for Advanced Video Processing with LlamaIndex & LanceDB](https://www.llamaindex.ai/blog/multimodal-rag-for-advanced-video-processing-with-llamaindex-lancedb-33be4804822e)
- 2024-02-13 | [LlamaIndex Newsletter 2023-02-13](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-02-13-26fa79601ba5)
- 2024-02-12 | [LlamaIndex v0.10](https://www.llamaindex.ai/blog/llamaindex-v0-10-838e735948f8)
- 2024-02-12 | [GenAI-Driven ADU Planning Guide For Homeowners](https://www.llamaindex.ai/blog/pioneering-the-future-of-housing-introducing-genai-driven-adu-planning-ea950be71e2f)
- 2024-02-08 | [How to build LLM Agents in TypeScript with LlamaIndex.TS](https://www.llamaindex.ai/blog/how-to-build-llm-agents-in-typescript-with-llamaindex-ts-a88ed364a7aa)
- 2024-02-06 | [LlamaIndex Newsletter 2024-02-06](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-02-06-9a303130ad9f)
- 2024-02-02 | [RAGArch: Building a No-Code RAG Pipeline Configuration & One-Click RAG Code Generation Tool Powered by LlamaIndex](https://www.llamaindex.ai/blog/ragarch-building-a-no-code-rag-pipeline-configuration-one-click-rag-code-generation-tool-powered-b6e8eeb70089)
- 2024-01-31 | [LlamaIndex: Enhancing Retrieval Performance with Alpha Tuning in Hybrid Search in RAG](https://www.llamaindex.ai/blog/llamaindex-enhancing-retrieval-performance-with-alpha-tuning-in-hybrid-search-in-rag-135d0c9b8a00)
- 2024-01-30 | [Agentic RAG With LlamaIndex](https://www.llamaindex.ai/blog/agentic-rag-with-llamaindex-2721b8a49ff6)
- 2024-01-30 | [LlamaIndex Newsletter 2024-01-30](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-01-30-0d01eb0d8cef)
- 2024-01-30 | [Open Source Retriever Guide: Nomic Embed + LlamaIndex](https://www.llamaindex.ai/blog/building-a-fully-open-source-retriever-with-nomic-embed-and-llamaindex-fc3d7f36d3e4)
- 2024-01-26 | [Tonic Validate x LlamaIndex: Implementing integration tests for LlamaIndex](https://www.llamaindex.ai/blog/tonic-validate-x-llamaindex-implementing-integration-tests-for-llamaindex-43db50b76ed9)
- 2024-01-26 | [Introducing the LlamaIndex retrieval-augmented generation command-line tool](https://www.llamaindex.ai/blog/introducing-the-llamaindex-retrieval-augmented-generation-command-line-tool-a973fa519a41)
- 2024-01-25 | [Building Scalable RAG Applications with LlamaIndex and Zilliz Cloud Pipelines](https://www.llamaindex.ai/blog/building-scalable-rag-applications-with-llamaindex-and-zilliz-cloud-pipelines-4879e9768baf)
- 2024-01-25 | [Building a Slack bot that learns with LlamaIndex, Qdrant and Render](https://www.llamaindex.ai/blog/building-a-slack-bot-that-learns-with-llamaindex-qdrant-and-render-c88d4aa72840)
- 2024-01-23 | [LlamaIndex Newsletter 2024-01-23](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-01-23-11ee2c211bab)
- 2024-01-16 | [LlamaIndex Newsletter 2024-01-16](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-01-16-752195bed96d)
- 2024-01-15 | [Building Multi-Tenancy RAG System with LlamaIndex](https://www.llamaindex.ai/blog/building-multi-tenancy-rag-system-with-llamaindex-0d6ab4e0c44b)
- 2024-01-14 | [AI Voice Assistant: Enhancing Accessibility in AI with LlamaIndex and GPT3.5 (Deployed in Prod on Vercel and Render)](https://www.llamaindex.ai/blog/ai-voice-assistant-enhancing-accessibility-in-ai-with-llamaindex-and-gpt3-5-f5509d296f4a)
- 2024-01-11 | [Free Advanced RAG Certification course with Activeloop and LlamaIndex](https://www.llamaindex.ai/blog/join-thousands-in-our-free-advanced-rag-certification-created-with-activeloop-ad63f24f27bb)
- 2024-01-09 | [LlamaIndex Newsletter 2024-01-09](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-01-09-6209000da2e6)
- 2024-01-08 | [Introducing Query Pipelines](https://www.llamaindex.ai/blog/introducing-query-pipelines-025dc2bb0537)
- 2024-01-07 | [LlamaIndex Newsletter 2024-01-07](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-01-07)
- 2024-01-05 | [A Cheat Sheet and Some Recipes For Building Advanced RAG](https://www.llamaindex.ai/blog/a-cheat-sheet-and-some-recipes-for-building-advanced-rag-803a9d94c41b)
- 2024-01-03 | [Building An Intelligent Query-Response System with LlamaIndex and OpenLLM](https://www.llamaindex.ai/blog/building-an-intelligent-query-response-system-with-llamaindex-and-openllm-ff253a200bdf)
- 2024-01-02 | [Scaling LlamaIndex with AWS and Hugging Face](https://www.llamaindex.ai/blog/scaling-llamaindex-with-aws-and-hugging-face-e2c71aa64716)
- 2024-01-02 | [LlamaIndex Newsletter 2024-01-02](https://www.llamaindex.ai/blog/llamaindex-newsletter-2024-01-02-f349db8c1842)
- 2023-12-21 | [Running Mixtral 8x7 locally with LlamaIndex and Ollama](https://www.llamaindex.ai/blog/running-mixtral-8x7-locally-with-llamaindex-e6cebeabe0ab)
- 2023-12-20 | [Two new llama-datasets and a Gemini vs. GPT showdown](https://www.llamaindex.ai/blog/two-new-llama-datasets-and-a-gemini-vs-gpt-showdown-9770302c91a5)
- 2023-12-19 | [LlamaIndex Newsletter 2023-12-19](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-12-19-2965a2d03726)
- 2023-12-18 | [Multimodal RAG pipeline with LlamaIndex and Neo4j](https://www.llamaindex.ai/blog/multimodal-rag-pipeline-with-llamaindex-and-neo4j-a2c542eb0206)
- 2023-12-17 | [Transforming Natural Language to SQL and Insights for E-commerce with LlamaIndex, GPT3.5, and Streamlit](https://www.llamaindex.ai/blog/transforming-natural-language-to-sql-and-insights-for-e-commerce-with-llamaindex-gpt3-5-e08edefa21f9)
- 2023-12-15 | [LlamaIndex: RAG Evaluation Showdown with GPT-4 vs. Open-Source Prometheus Model](https://www.llamaindex.ai/blog/llamaindex-rag-evaluation-showdown-with-gpt-4-vs-open-source-prometheus-model-14cdca608277)
- 2023-12-14 | [How to train a custom GPT on your data with EmbedAI + LlamaIndex](https://www.llamaindex.ai/blog/how-to-train-a-custom-gpt-on-your-data-with-embedai-llamaindex-8a701d141070)
- 2023-12-13 | [LlamaIndex + Gemini](https://www.llamaindex.ai/blog/llamaindex-gemini-8d7c3b9ea97e)
- 2023-12-12 | [LlamaIndex Newsletter 2023-12-12](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-12-12-4a5d542fbb1e)
- 2023-12-08 | [Bridging the Language Gap in Programming: Introducing AutoTranslateDoc](https://www.llamaindex.ai/blog/bridging-the-language-gap-in-programming-introducing-autotranslatedoc-ccc93fbcd3a8)
- 2023-12-06 | [LlamaIndex + Waii: Combining Structured Data from your Database with PDFs for Enhanced Data Analysis](https://www.llamaindex.ai/blog/llamaindex-waii-combining-structured-data-from-your-database-with-pdfs-for-enhanced-data-647a9e66be82)
- 2023-12-05 | [LlamaIndex Newsletter 2023-12-05](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-12-05-faf5ab930264)
- 2023-12-04 | [Introducing Llama Datasets 🦙📝](https://www.llamaindex.ai/blog/introducing-llama-datasets-aadb9994ad9e)
- 2023-11-28 | [OpenAI Cookbook: Evaluating RAG systems](https://www.llamaindex.ai/blog/openai-cookbook-evaluating-rag-systems-fe393c61fb93)
- 2023-11-28 | [LlamaIndex Newsletter 2023-11-28](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-11-28-a31be430a786)
- 2023-11-27 | [Multimodal RAG: Building ‘AInimal Go!’, a Pokémon Go-Inspired App with ResNet, Cohere and Llamaindex](https://www.llamaindex.ai/blog/multimodal-rag-building-ainimal-go-fecf8404ed97)
- 2023-11-22 | [Introducing Llama Packs](https://www.llamaindex.ai/blog/introducing-llama-packs-e14f453b913a)
- 2023-11-21 | [Introducing RAGs: Your Personalized ChatGPT Experience Over Your Data](https://www.llamaindex.ai/blog/introducing-rags-your-personalized-chatgpt-experience-over-your-data-2b9d140769b1)
- 2023-11-21 | [LlamaIndex Newsletter 2023-11-21](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-11-21-aa3a71e339f8)
- 2023-11-20 | [Becoming Proficient in Document Extraction](https://www.llamaindex.ai/blog/becoming-proficient-in-document-extraction-32aa13046ed5)
- 2023-11-20 | [Shipping your Retrieval-Augmented Generation app to production with create-llama](https://www.llamaindex.ai/blog/shipping-your-retrieval-augmented-generation-app-to-production-with-create-llama-7bbe43b6287d)
- 2023-11-17 | [GPT4-V Experiments with General, Specific questions and Chain Of Thought prompting(COT) techniques.](https://www.llamaindex.ai/blog/gpt4-v-experiments-with-general-specific-questions-and-chain-of-thought-prompting-cot-techniques-49d82e6ddcc9)
- 2023-11-16 | [Evaluating Multi-Modal Retrieval-Augmented Generation](https://www.llamaindex.ai/blog/evaluating-multi-modal-retrieval-augmented-generation-db3ca824d428)
- 2023-11-16 | [Improving Retrieval Performance by Fine-tuning Cohere Reranker with LlamaIndex](https://www.llamaindex.ai/blog/improving-retrieval-performance-by-fine-tuning-cohere-reranker-with-llamaindex-16c0c1f9b33b)
- 2023-11-15 | [Announcing LlamaIndex 0.9](https://www.llamaindex.ai/blog/announcing-llamaindex-0-9-719f03282945)
- 2023-11-14 | [create-llama, a command line tool to generate LlamaIndex apps](https://www.llamaindex.ai/blog/create-llama-a-command-line-tool-to-generate-llamaindex-apps-8f7683021191)
- 2023-11-14 | [LlamaIndex Newsletter 2023-11-14](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-11-14-dad06ae4284a)
- 2023-11-13 | [LlamaIndex turns 1!](https://www.llamaindex.ai/blog/llamaindex-turns-1-f69dcdd45fe3)
- 2023-11-10 | [Multi-Modal RAG](https://www.llamaindex.ai/blog/multi-modal-rag-621de7525fea)
- 2023-11-08 | [Building My Own ChatGPT Vision with PaLM, KOSMOS-2 and LlamaIndex](https://www.llamaindex.ai/blog/building-my-own-chatgpt-vision-with-palm-kosmos-2-and-llamaindex-9f9fdd13e566)
- 2023-11-08 | [LlamaIndex Newsletter 2023-11-07](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-11-07-cf20b9a833aa)
- 2023-11-07 | [LlamaIndex news special edition: OpenAI developer day!](https://www.llamaindex.ai/blog/llamaindex-news-special-edition-openai-developer-day-e955f16db4e2)
- 2023-11-06 | [LongLLMLingua: Bye-bye to Middle Loss and Save on Your RAG Costs via Prompt Compression](https://www.llamaindex.ai/blog/longllmlingua-bye-bye-to-middle-loss-and-save-on-your-rag-costs-via-prompt-compression-54b559b9ddf7)
- 2023-11-03 | [Boosting RAG: Picking the Best Embedding & Reranker models](https://www.llamaindex.ai/blog/boosting-rag-picking-the-best-embedding-reranker-models-42d079022e83)
- 2023-10-31 | [LlamaIndex Newsletter 2023-10-31](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-10-31-36244e2b3f0c)
- 2023-10-27 | [NewsGPT: News Article Summaries With LlamaIndex](https://www.llamaindex.ai/blog/newsgpt-neotice-summarize-news-articles-with-llamaindex-hackathon-winning-app-9d7c8bcf9f11)
- 2023-10-24 | [LlamaIndex newsletter 2023-10-24](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-10-24-4a76204eeaa3)
- 2023-10-22 | [NVIDIA Research: RAG with Long Context LLMs](https://www.llamaindex.ai/blog/nvidia-research-rag-with-long-context-llms-7d94d40090c4)
- 2023-10-18 | [Mastering PDFs: Extracting Sections, Headings, Paragraphs, and Tables with Cutting-Edge Parser](https://www.llamaindex.ai/blog/mastering-pdfs-extracting-sections-headings-paragraphs-and-tables-with-cutting-edge-parser-faea18870125)
- 2023-10-18 | [Improving RAG effectiveness with Retrieval-Augmented Dual Instruction Tuning (RA-DIT)](https://www.llamaindex.ai/blog/improving-rag-effectiveness-with-retrieval-augmented-dual-instruction-tuning-ra-dit-01e73116655d)
- 2023-10-17 | [LlamaIndex Newsletter 2023-10-17](https://www.llamaindex.ai/blog/llamaindex-newsletter-2023-10-17-33514cbc04a2)
- 2023-10-17 | [Streamlit LLM Hackathon App: FinSight How-To](https://www.llamaindex.ai/blog/how-i-built-the-streamlit-llm-hackathon-winning-app-finsight-using-llamaindex-9dcf6c46d7a0)
- 2023-10-10 | [LlamaIndex update 2023-10-10](https://www.llamaindex.ai/blog/llamaindex-update-2023-10-10-3718a3d19fb9)
- 2023-10-05 | [Evaluating the Ideal Chunk Size for a RAG System using LlamaIndex](https://www.llamaindex.ai/blog/evaluating-the-ideal-chunk-size-for-a-rag-system-using-llamaindex-6207e5d3fec5)
- 2023-10-02 | [LlamaIndex + Laurie Voss: an alpaca joins the llamas](https://www.llamaindex.ai/blog/llamaindex-laurie-voss-an-alpaca-joins-the-llamas-9cae1081adff)
- 2023-09-27 | [Timescale Vector x LlamaIndex: Making PostgreSQL a Better Vector Database for AI Applications](https://www.llamaindex.ai/blog/timescale-vector-x-llamaindex-making-postgresql-a-better-vector-database-for-ai-applications-924b0bd29f0)
- 2023-09-21 | [LlamaIndex Update, 20/09/2023](https://www.llamaindex.ai/blog/llamaindex-update-20-09-2023-86ed66f78bac)
- 2023-09-12 | [LlamaIndex + Vectara](https://www.llamaindex.ai/blog/llamaindex-vectara-7a3889cd34cb)
- 2023-09-06 | [LlamaIndex Update, 09/03/2023](https://www.llamaindex.ai/blog/llamaindex-update-09-03-2023-4a7c21c0f60b)
- 2023-09-06 | [Fine-Tuning a Linear Adapter for Any Embedding Model](https://www.llamaindex.ai/blog/fine-tuning-a-linear-adapter-for-any-embedding-model-8dd0a142d383)
- 2023-09-01 | [ChatGPT’s Knowledge is Two Years Old: What to do if you’re building applications?](https://www.llamaindex.ai/blog/chatgpts-knowledge-is-two-year-s-old-what-to-do-if-you-re-building-applications-72ceacde135c)
- 2023-08-29 | [Introducing Airbyte sources within LlamaIndex](https://www.llamaindex.ai/blog/introducing-airbyte-sources-within-llamaindex-42209071722f)
- 2023-08-29 | [LlamaIndex: Automatic Knowledge Transfer (KT) Generation for Code Bases](https://www.llamaindex.ai/blog/llamaindex-automatic-knowledge-transfer-kt-generation-for-code-bases-f3d91f21b7af)
- 2023-08-25 | [Fine-Tuning Embeddings for RAG with Synthetic Data](https://www.llamaindex.ai/blog/fine-tuning-embeddings-for-rag-with-synthetic-data-e534409a3971)
- 2023-08-21 | [LlamaIndex + Metaphor: Towards Automating Knowledge Work with LLMs](https://www.llamaindex.ai/blog/llamaindex-metaphor-towards-automating-knowledge-work-with-llms-5520a32efa2f)
- 2023-08-17 | [Easily Finetune Llama 2 for Your Text-to-SQL Applications](https://www.llamaindex.ai/blog/easily-finetune-llama-2-for-your-text-to-sql-applications-ecd53640e10d)
- 2023-08-12 | [LlamaIndex: Harnessing the Power of Text2SQL and RAG to Analyze Product Reviews](https://www.llamaindex.ai/blog/llamaindex-harnessing-the-power-of-text2sql-and-rag-to-analyze-product-reviews-204feabdf25b)
- 2023-08-11 | [Zep and LlamaIndex: A Vector Store Walkthrough](https://www.llamaindex.ai/blog/zep-and-llamaindex-a-vector-store-walkthrough-564edb8c22dc)
- 2023-08-01 | [LlamaIndex Update, 08/01/2023](https://www.llamaindex.ai/blog/llamaindex-update-08-01-2023-185514d9b897)
- 2023-07-25 | [Data Agents + Zapier NLA](https://www.llamaindex.ai/blog/data-agents-zapier-nla-67146395ce1)
- 2023-07-24 | [Introducing LlamaIndex.TS](https://www.llamaindex.ai/blog/introducing-llamaindex-ts-89f41a1f24ab)
- 2023-07-17 | [Building Better Tools for LLM Agents](https://www.llamaindex.ai/blog/building-better-tools-for-llm-agents-f8c5a6714f11)
- 2023-07-12 | [Data Agents](https://www.llamaindex.ai/blog/data-agents-eed797d7972f)
- 2023-07-10 | [LlamaIndex Update, 07/11/2023](https://www.llamaindex.ai/blog/llamaindex-update-07-10-2023-4ceebdab96cb)
- 2023-07-04 | [LlamaIndex 0.7.0: Better Enabling Bottoms-Up LLM Application Development](https://www.llamaindex.ai/blog/llamaindex-0-7-0-better-enabling-bottoms-up-llm-application-development-959db8f75024)
- 2023-06-30 | [Special Feature: Berkeley Hackathon Projects (LlamaIndex Prize Winners)](https://www.llamaindex.ai/blog/special-feature-berkeley-hackathon-projects-llamaindex-prize-winners-c135681bb6f0)
- 2023-06-30 | [Enriching LlamaIndex Models with GraphQL and Graph Databases](https://www.llamaindex.ai/blog/enriching-llamaindex-models-from-graphql-and-graph-databases-bcaecec262d7)
- 2023-06-27 | [Build and Scale a Powerful Query Engine with LlamaIndex and Ray](https://www.llamaindex.ai/blog/build-and-scale-a-powerful-query-engine-with-llamaindex-and-ray-bfb456404bc4)
- 2023-06-26 | [LlamaIndex Update, 06/26/2023](https://www.llamaindex.ai/blog/llamaindex-update-6-26-2023-ed30a9d45f84)
- 2023-06-23 | [Build and Evaluate LLM Apps with LlamaIndex and TruLens](https://www.llamaindex.ai/blog/build-and-evaluate-llm-apps-with-llamaindex-and-trulens-6749e030d83c)
- 2023-06-23 | [Llama Index & Prem AI Join Forces](https://www.llamaindex.ai/blog/llama-index-prem-ai-join-forces-51702fecedec)
- 2023-06-22 | [LlamaIndex and Weaviate](https://www.llamaindex.ai/blog/llamaindex-and-weaviate-ba3ff1cbf5f4)
- 2023-06-08 | [LlamaIndex and Transformers Agents](https://www.llamaindex.ai/blog/llamaindex-and-transformers-agents-67042ee1d8d6)
- 2023-06-06 | [Building the data framework for LLMs](https://www.llamaindex.ai/blog/building-the-data-framework-for-llms-bca068e89e0e)
- 2023-06-05 | [Vellum <> LlamaIndex Integration](https://www.llamaindex.ai/blog/vellum-llamaindex-integration-58b476a1e33f)
- 2023-05-28 | [Combining Text-to-SQL with Semantic Search for Retrieval Augmented Generation](https://www.llamaindex.ai/blog/combining-text-to-sql-with-semantic-search-for-retrieval-augmented-generation-c60af30ec3b)
- 2023-05-23 | [Dumber LLM Agents Need More Constraints and Better Tools](https://www.llamaindex.ai/blog/dumber-llm-agents-need-more-constraints-and-better-tools-17a524c59e12)
- 2023-05-18 | [Build a ChatGPT with your Private Data using LlamaIndex and MongoDB](https://www.llamaindex.ai/blog/build-a-chatgpt-with-your-private-data-using-llamaindex-and-mongodb-b09850eb154c)
- 2023-05-17 | [Using LLM’s for Retrieval and Reranking](https://www.llamaindex.ai/blog/using-llms-for-retrieval-and-reranking-23cf2d3a14b6)
- 2023-05-12 | [Testing Anthropic Claude’s 100k-token window on SEC 10-K Filings](https://www.llamaindex.ai/blog/testing-anthropic-claudes-100k-token-window-on-sec-10-k-filings-473310c20dba)
- 2023-05-10 | [LlamaIndex on TWIML AI: A Distilled Summary (using LlamaIndex)](https://www.llamaindex.ai/blog/llamaindex-on-twiml-ai-a-distilled-summary-using-llamaindex-de2a88551595)
- 2023-05-08 | [A New Document Summary Index for LLM-powered QA Systems](https://www.llamaindex.ai/blog/a-new-document-summary-index-for-llm-powered-qa-systems-9a32ece2f9ec)
- 2023-05-07 | [Building and Evaluating a QA System with LlamaIndex](https://www.llamaindex.ai/blog/building-and-evaluating-a-qa-system-with-llamaindex-3f02e9d87ce1)

</details>
