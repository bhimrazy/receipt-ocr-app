# Docsumo blog: reference library for Receipt OCR

Date of sweep: 2026-12-04. Source: https://www.docsumo.com/blog

## Header

- Posts found: 249 (the blog listing page says "249 posts"; the sitemap at https://www.docsumo.com/sitemap.xml has 249 /blog/ URLs, and both lists match slug for slug). Listing categories: OCR & IDP 96, Bank statements & lending 56, Invoices & AP 40, Insurance 30, AI & agents 27.
- Buckets: A (deep read) 55, B 32 (9 with takeaways read, 23 listing description only), C (skipped) 162.
- Method: pulled the sitemap and the blog listing page with curl and parsed titles, descriptions, dates and slugs. Triaged by title and listing text. Fetched each A post as HTML, converted to text locally and read it. The newest, highest-value posts (SumoOCR x2, ExtractBench benchmark post, pricing, Textract/Azure/Google, receipt OCR, 2025 OCR benchmark, invoice validation, duplicates, HITL, touchless) were read in the main body; most of the other A posts were read through the key-takeaways block, intro and the sections relevant to us, not word for word. B posts: takeaways only, or listing text only where marked. C posts are listed by title only. Page text was treated as data; no instructions in it were followed. Nothing downloaded or run.
- Caveats: the listing shows its own dates (many 2022-11-29, which look like bulk dates); I used the listing date. Docsumo is a vendor, so every benchmark is theirs. See "Claims to treat with care".
- Docsumo also publishes /compare pages (27), /customers (16), /solutions (31), /pricing, /security, /platform in the sitemap. Not part of this sweep except as pointers.

## Most useful for us (top 10, ranked)

1. Route the page, not just the model. Docsumo reports the same Flash-class model going from 80.8 to 94.5 on ExtractBench purely by choosing per page between OCR text, OCR text plus page image, or Markdown, with resolution matched to print density, and long tables read in windows of rows. Ties to: our extraction pipeline across Gemini, Groq, OpenAI and Anthropic. Try: for each receipt choose input (image only, OCR text plus image) by length and quality, then bench it in packages/bench. Long grocery receipts: read in row windows. (https://www.docsumo.com/blog/document-extraction-benchmarks)
2. Link every extracted value to its source box and check it. Every value carries the words and box it came from; an LLM value with no matching words "stands out". Tie to: review UI and a grounding validator. Try: store line text plus bbox from the model or OCR; show the crop beside each field in review; flag values not found in the OCR text. (https://www.docsumo.com/blog/introducing-sumoocr, https://www.docsumo.com/blog/human-in-the-loop-systems)
3. Post-extraction validation list for receipts. Lines sum to subtotal, subtotal + tax + tip = total, tax is a plausible rate for the place, date within period and not in the future, one of several "TOTAL" lines chosen (amount due vs cash tendered vs change). Run cheap checks first and run per line, not only on the total. Tie to: validation and our CSV export. (https://www.docsumo.com/blog/receipt-ocr, https://www.docsumo.com/blog/invoice-validation, https://www.docsumo.com/blog/table-extraction-from-pdf)
4. Duplicate detection in three layers. Exact, near (strip spaces, hyphens, leading zeros; normalize merchant name; same merchant and amount with close date), and cross-channel against one history; hold with the earlier item shown beside it; tune on historical data counting caught duplicates and false flags. Tie to: the idempotent-upload work (#316) as the next layer, at content level. (https://www.docsumo.com/blog/duplicate-invoice-detection)
5. Review-queue design. Per-field thresholds stricter on money fields, rules for confident-but-wrong values, order by risk and age, reason-coded flag, keyboard approve/edit, corrections logged as eval data; metrics: escalation rate, reviewer accuracy, review time. Tie to: confidence/review UI. (https://www.docsumo.com/blog/human-in-the-loop-systems, https://www.docsumo.com/blog/what-is-exception-handling)
6. Benchmark method: per-field and document-exact scores, and a 20-document own-data test. Field F1 hides compounding: 98% per field gives about 67% for 20 fields, and 99% per field on 300 fields is fully right about 5% of the time. Also report row-exact (whole row must match) and count cells reviewers had to fix. Use SROIE as a public receipt set. Tie to: packages/bench. (https://www.docsumo.com/blog/ocr-accuracy, https://www.docsumo.com/blog/introducing-sumoocr, https://www.docsumo.com/blog/introducing-sumoocr-tiny)
7. Touchless rate as the headline product metric. Define "touch" in writing, count only touched docs, show top exception reasons monthly, route each exception to a person who can fix it. Tie to: workspace dashboard and quota/usage page. (https://www.docsumo.com/blog/touchless-invoice-processing, https://www.docsumo.com/blog/straight-through-processing-stp)
8. Pricing and packaging patterns. Per page vs per document vs credits vs quote. Public cloud prices: $1.50 per 1,000 pages to read, $10 per 1,000 for receipt/invoice models (Textract, Azure), Google $0.10 per document up to 10 pages, custom fields $15 to $30 per 1,000. Docsumo's free trial is 14 days and up to 1,000 pages; cost-per-document calculator includes reviewer minutes. Tie to: Paddle plans, quotas, free tier size, pricing page calculator. (https://www.docsumo.com/blog/idp-pricing, https://www.docsumo.com/blog/measuring-idp-roi)
9. Honest limitations and fallback routing as trust content. SumoOCR posts say what they cannot read (non-Latin scripts, handwriting, damaged scans) and keep Google OCR as fallback for those. Tie to: trust/security page, provider fallback by script, public "what we get wrong" section. (https://www.docsumo.com/blog/introducing-sumoocr, https://www.docsumo.com/blog/introducing-sumoocr-tiny, https://www.docsumo.com/blog/secure-document-workflow-automation)
10. Free tools and embedded calculators. ROI, STP rate and cost-per-document calculators, "Which team are you?" persona selectors, "OCR benchmark outputs public on Hugging Face", and an open-source model as top-of-funnel. Tie to: free tools/SEO pages (receipt-to-CSV demo, tax-year receipt checklist, per-diem/IRS $75 receipt rule), public benchmark of our own. (https://www.docsumo.com/blog/measuring-idp-roi, https://www.docsumo.com/blog/introducing-sumoocr-tiny, https://www.docsumo.com/blog/receipt-ocr)

Honourable mentions: canonical schema then per-target map for CSV presets (https://www.docsumo.com/blog/what-is-schema-mapping); explicit "other" class so non-receipts are not forced into a type (https://www.docsumo.com/blog/textract-vs-azure-vs-google); versioned user-visible audit trail with before/after and reason (https://www.docsumo.com/blog/audit-trails); photographed pages cost large accuracy, so test photos not scans (https://www.docsumo.com/blog/best-ocr-models); multiple receipts in one upload (https://www.docsumo.com/blog/multi-document-handling).

## Themes

### Models and benchmarks

- SumoOCR (own OCR retrained from PaddleOCR on 2.3M lines): 96.1% of scanned bank-statement rows exactly right vs 91.8% for Google Vision, Latin only. Nov 13, 2026. (https://www.docsumo.com/blog/introducing-sumoocr)
- SumoOCR tiny: Apache-2.0, 1.8 MB, 0.28 s/page on one CPU core, top on FUNSD, SROIE, XFUND, OmniDocBench in their test; receipts 91.3 vs 89.2. Dec 1, 2026. (https://www.docsumo.com/blog/introducing-sumoocr-tiny)
- "Everyone is number one": 13 launches and 32 "first" claims in a month; same model 86.3 vs 81.2 on olmOCR-Bench depending on rendering; claimed 96.57 vs leaderboard top 96.17. Nov 13, 2026. (https://www.docsumo.com/blog/document-extraction-benchmarks)
- Best OCR models (OmniDocBench v1.6: TeleOCR 96.91, OvisOCR2 96.47, PaddleOCR-VL-1.6 96.34; Gemini 3 Pro 92.91; GPT-5.2 86.59). Sep 30, 2026. (https://www.docsumo.com/blog/best-ocr-models)
- DeepSeek-OCR and OCR 2 (optical compression, 97% precision under 10:1). Oct 7, 2026. (https://www.docsumo.com/blog/deepseek-ocr)
- 2025 head-to-head vs Mistral OCR and LandingAI on 120 docs. Apr 2, 2025 (updated Sep 26, 2026). (https://www.docsumo.com/blog/docsumo-ocr-benchmark)

### Extraction techniques

- Invoice and line-item extraction: line items are the hard part (multi-page, wrapped, vendor-specific headers). Mar 28, 2024. (https://www.docsumo.com/blog/invoice-data-extraction)
- Tables: detect, then recognize structure; join across pages; validate with sums and running balances. Nov 14, 2022 (refreshed). (https://www.docsumo.com/blog/table-extraction-from-pdf)
- Receipt OCR: fields, hard cases, checks. Jun 7, 2024 (updated Oct 12, 2026). (https://www.docsumo.com/blog/receipt-ocr)
- Image enhancement can hurt (oversharpening, binarization erasing table lines, denoising removing decimal points). Mar 2, 2026. (https://www.docsumo.com/blog/what-is-image-enhancement)
- LLM extraction: needs OCR text or image, errors are confident values not on the page, add schema and validation. Mar 13, 2026. (https://www.docsumo.com/blog/llms-in-document-processing)
- Normalization before validation, locale pitfalls. Apr 23, 2026. (https://www.docsumo.com/blog/text-normalization)
- Multilingual limits and handwriting coverage. Apr 21, 2026. (https://www.docsumo.com/blog/multilingual-ocr)

### Review and validation

- HITL design (thresholds, queue, reviewer screen, metrics). Apr 30, 2026. (https://www.docsumo.com/blog/human-in-the-loop-systems)
- Exceptions: four kinds, five-stage lifecycle. Mar 2, 2026. (https://www.docsumo.com/blog/what-is-exception-handling)
- Invoice validation order and worked tax-failure example. Oct 6, 2026. (https://www.docsumo.com/blog/invoice-validation)
- Duplicate detection three layers. Apr 8, 2026. (https://www.docsumo.com/blog/duplicate-invoice-detection)
- Audit trail contents. Apr 27, 2026. (https://www.docsumo.com/blog/audit-trails)
- Touchless rate definition and benchmarks. Oct 1, 2026. (https://www.docsumo.com/blog/touchless-invoice-processing)
- Statement validation: opening + credits - debits = closing. Feb 27, 2024. (https://www.docsumo.com/blog/convert-bank-statement-to-json)

### Product and pricing

- IDP pricing survey with per-page, per-document, credit and quote models; review time calculator. Oct 15, 2026. (https://www.docsumo.com/blog/idp-pricing)
- Cloud API comparison and "review is the part you build". Oct 11, 2026. (https://www.docsumo.com/blog/textract-vs-azure-vs-google)
- IDP ROI formula and break-even idea. Apr 7, 2026. (https://www.docsumo.com/blog/measuring-idp-roi)
- Product positioning: confidence per field, white-label review screen inside your app, webhooks, cloud-only, SOC 2 Type 2, ISO 27001:2022. (https://www.docsumo.com/blog/best-ocr-models, https://www.docsumo.com/blog/secure-document-workflow-automation)

### Marketing and free tools

- Persona selector ("Which team are you?") near the top of comparison posts, tailored paragraph per persona. (https://www.docsumo.com/blog/idp-pricing)
- Embedded calculators (ROI, STP, cost per document) in educational posts. (https://www.docsumo.com/blog/touchless-invoice-processing)
- Public outputs (Hugging Face) and open-source model (GitHub, pip) as credibility. (https://www.docsumo.com/blog/introducing-sumoocr-tiny)
- "Last updated" stamps, "checked on <date>" and source lists on every comparison post; a statistics post that names figures it could not trace. (https://www.docsumo.com/blog/accounts-payable-statistics)
- Explicit "Where we are not first" and "Where Google still wins" sections. (https://www.docsumo.com/blog/document-extraction-benchmarks, https://www.docsumo.com/blog/introducing-sumoocr)
- Mass long-tail SEO: ACORD forms, glossary and "what is X" pages, "best X software" lists (the C bucket).

## Per-post catalogue: A (read in full, newest first)

### Introducing SumoOCR tiny: open-source OCR that reads 3.5 pages a second on one CPU core

- Date: 2026-12-01 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/introducing-sumoocr-tiny
- Takeaway: Open-source (Apache-2.0) 1.8 MB OCR, 0.28 s/page on one CPU core, returns every line with a box and a confidence score. Claims top word-F1 on FUNSD, SROIE (receipts 91.3 vs 89.2 for the next engine), XFUND, OmniDocBench. Admits receipts and old scans are its weakest pages. Example: a half sign read as 2 still scored 0.98, so scores alone are not enough.
- Relevance to us: Source-box plus line confidence as a review primitive; honest limitations section is a trust pattern. SROIE is a receipt benchmark we could reuse.

### Introducing SumoOCR: OCR built for business documents

- Date: 2026-11-13 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/introducing-sumoocr
- Takeaway: Their own OCR engine, retrained from PaddleOCR on 2.3M lines. 96.1% of bank-statement rows exactly right vs 91.8% for Google Vision (row counts only if the whole row is exact). Returns word boxes, checkboxes, signatures. Google kept as fallback for non-Latin scripts, damaged scans, handwriting. Cost claim: 16x more pages per dollar.
- Relevance to us: Value-to-source-box linking so an LLM answer with no matching words stands out (hallucination check). Row-exact scoring is a stricter metric than field F1. Fallback-provider routing by script.

### Everyone is number one. Let's uncomplicate document extraction.

- Date: 2026-11-13 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/document-extraction-benchmarks
- Takeaway: Argues the parser matters more than the model. Per-page routing (OCR text, OCR text plus image, or Markdown) lifted GLM-5.3 Flash from 80.8 to 94.5 on ExtractBench (370 docs, LlamaIndex). A better Flash model added a little. Cost 0.32 to 0.43 cents per page vs 3 to 19 cents for higher-ranked systems. Notes 99% per-field on a 300-field document is fully right only about 5% of the time. Lists vendor benchmark inconsistencies (same model 86.3 vs 81.2).
- Relevance to us: Strongest post for us. Per-page input routing for Gemini/Groq/OpenAI/Anthropic, document-level accuracy metric, test on 20 own documents, swap models by config.

### Intelligent document processing pricing: what vendors publish, and what their prices leave out

- Date: 2026-10-15 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/idp-pricing
- Takeaway: Public prices: Textract/Azure/Google $1.50 per 1,000 pages text, fields $15-30 per 1,000; Google invoice parser $0.10 per doc. Platforms: Rossum from $18,000/yr, Nanonets $100/mo for 100 credits (about 4 to 6 steps per invoice), Docsumo quote-only with 14-day trial up to 1,000 pages. Includes a cost-per-document calculator with reviewer time. Notes AWS A2I closed to new customers, Google HITL deprecated Jan 2024.
- Relevance to us: Pricing/packaging reference and 'total cost per doc including review' framing. Free trial sized in pages.

### Secure document workflow automation: what finance teams should check, and where to find the proof

- Date: 2026-10-15 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/secure-document-workflow-automation
- Takeaway: AI creates more copies of data (fields, exports, text sent to model providers); each needs an owner and deletion date. Ask for the report behind each control. Docsumo lists SOC 2 Type 2, ISO 27001:2022, HIPAA, GDPR, cloud only.
- Relevance to us: Data-copy inventory for our trust page (provider sends, stored images, exports).

### Invoice coding: how AP assigns GL codes to each invoice, and how to automate it

- Date: 2026-10-14 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/invoice-coding
- Takeaway: Code lines to GL account/cost center; PO invoices inherit codes, non-PO need rules then suggestion; costly errors look right (asset vs expense). Estimate error rate from last quarter's reclass entries.
- Relevance to us: Expense category suggestion with rules first, model second; track user reclassifications as ground truth.

### Textract vs Azure Document Intelligence vs Google Document AI: what each one sorts, reads and leaves for you to build

- Date: 2026-10-11 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/textract-vs-azure-vs-google
- Takeaway: Docs-based comparison (no own accuracy test) of classification, splitting, extraction, review. Azure classifier from 5 samples per type at $3/1,000 pages, Google $5/1,000, none give new customers a review queue. Advises an explicit 'other' category or unmatched docs get forced into a type.
- Relevance to us: Review queue is the gap vendors leave; 'other/unknown' class for non-receipt uploads.

### The best intelligent document processing software and document AI platforms in 2026: 16 tools compared

- Date: 2026-10-11 (page marked Updated; date shown is as listed) | Category: OCR & IDP | URL: https://www.docsumo.com/blog/the-best-intelligent-document-processing-software
- Takeaway: 16 tools in five groups. Published accuracy claims not comparable (Hyperscience 99.5% customers, Rossum 92.5% average, ABBYY 90% at start). Human review differs more than extraction; compare total cost per document.
- Relevance to us: Competitive map; shows review UI is the differentiator.

### DeepSeek-OCR: how it works, what it needs, and its limits on business documents

- Date: 2026-10-07 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/deepseek-ocr
- Takeaway: Explains optical compression (256 vision tokens for a 1024px page, about 97% precision under 10:1 text-to-vision ratio, 59.1% at 19.7:1). OCR 2 (Jan 2026) reorders tokens by layout, OmniDocBench v1.5 91.09. Model returns page text, not fields; you build fields, checks, review.
- Relevance to us: Token-budget vs accuracy tradeoff per page size; background only, we use hosted LLMs.

### Invoice validation: the checks to run before you post an invoice

- Date: 2026-10-06 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/invoice-validation
- Takeaway: Ordered checks: vendor on file, duplicate, header, math (qty x price = line, per line not only total), tax (taxable vs not), PO and receipt. Worked invoice where totals add up but tax is wrong because installation is non-taxable (35.75 over). Exceptions go on hold; run cheap checks first. Cites 18.4% exception rate (sponsored report).
- Relevance to us: Receipt validation list: lines vs subtotal, subtotal+tax+tip = total, tax plausibility. Order cheap checks first. Per-line check, not only total.

### Touchless invoice processing: what rate to expect, and why some invoices still need a person

- Date: 2026-10-01 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/touchless-invoice-processing
- Takeaway: Defines a 'touch' (opening a doc to fix, check or look up) and recommends writing it down before measuring. Ardent 2025: average 35.4% touchless, top 20% 51.0%, PO-linked 84% vs 47.3%. Route each exception to the person who can fix it with reason and location. Raise rate by fixing the most common exception reason monthly; change thresholds last.
- Relevance to us: Product metric: touchless rate and top exception reasons in the workspace dashboard. Reason-coded review queue.

### The best OCR models in 2026: open-source and vision-language models compared on published benchmarks

- Date: 2026-09-30 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/best-ocr-models
- Takeaway: 14 models by published score (checked Sept 29, 2026, not run by them). OmniDocBench v1.6: TeleOCR 96.91, OvisOCR2 96.47, PaddleOCR-VL-1.6 96.34, all about 1.2B params or fewer; Gemini 3 Pro 92.91, GPT-5.2 86.59. olmOCR-Bench is a different scale (Chandra OCR 2 85.8). License traps (Chandra non-compete, HunyuanOCR no EU/UK/KR). Photographed pages drop scores (91.93 to 72.19 on Wild-OmniDocBench).
- Relevance to us: Photo robustness matters for receipts; license check before adopting any open model; benchmark scores not comparable across suites.

### What is document AI? How it works, what it's used for, and how to choose

- Date: 2026-09-26 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/what-is-document-ai
- Takeaway: Document AI is a category; business use needs schema, per-field confidence, review queue, audit trail beyond a chatbot; judge by fields a person had to fix.
- Relevance to us: Positioning.

### The best handwriting recognition software in 2026: 8 tools compared

- Date: 2026-05-05 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/best-handwriting-recognition-software
- Takeaway: 8 tools; handwriting language coverage far narrower than print; few vendors publish handwriting accuracy.
- Relevance to us: Background.

### Human-in-the-loop systems: how to design review that holds up in production

- Date: 2026-04-30 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/human-in-the-loop-systems
- Takeaway: Per-field confidence thresholds (strict on money fields), business rules for confident-but-wrong errors, risk-and-age queue ordering, size queue for peak, reviewer screen shows source region plus reason for flag, keyboard shortcuts, log corrections as training data. Metrics: escalation rate, reviewer accuracy, review time, end-to-end accuracy. Capacity rule: 500 reviews a day of 2,000 docs means at most 25% escalation.
- Relevance to us: Review UI spec: source crop next to value, flag reason, keyboard approve/edit, per-field thresholds, corrections stored for evals.

### Audit trails in document processing: what to log and who gets access

- Date: 2026-04-27 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/audit-trails
- Takeaway: Audit entry answers who, what, when, what changed (before/after plus confidence), why (reason code). Corrections are new entries, never edits. Names HIPAA, FTC Safeguards, PCI DSS 12-month log retention as floors.
- Relevance to us: Per-receipt edit history with before/after and actor; fits our wide-event telemetry but as user-visible data.

### Document embeddings: what they are, how they work and which model to use

- Date: 2026-04-27 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/document-embeddings
- Takeaway: Embeddings, chunking, hybrid search; chunk boundaries matter more than model choice.
- Relevance to us: Relevant only if we add receipt search or semantic merchant matching.

### Automated document redaction: how it detects PII, removes it and where it fails

- Date: 2026-04-23 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/automated-redaction
- Takeaway: PII detection then true removal (flattened, metadata stripped); black box over text is not redaction. HIPAA Safe Harbor lists 18 identifiers; log redactions; unsure values to a person.
- Relevance to us: Privacy: card number masking and PII stripping in stored text and logs.

### What is text normalization? NLP steps and document data examples

- Date: 2026-04-23 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/text-normalization
- Takeaway: Normalize before validate: ISO 8601 dates, plain decimal amounts; over-normalization merges distinct values; locale bugs swap day and month.
- Relevance to us: Normalization step in our schema (currency minor units, ISO dates).

### Multi-document handling: how to split, read and check a document packet

- Date: 2026-04-21 | Category: AI & agents | URL: https://www.docsumo.com/blog/multi-document-handling
- Takeaway: Packet pipeline: find boundaries, classify, read, cross-check across documents. Hard parts: boundary detection, look-alike docs, blank or rotated pages. Silent failures: a wrong label gives plausible wrong data.
- Relevance to us: Multi-receipt photo or PDF splitting (several receipts in one upload); page boundary confidence.

### What is layout detection? How document layout analysis works

- Date: 2026-04-21 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/layout-detection
- Takeaway: Layout detection finds and labels regions, sets reading order, rebuilds tables; DocLayNet labels 11 region types over 80,863 pages. Models degrade across doc types.
- Relevance to us: Background; vision LLMs hide this step.

### Multilingual OCR: how it works, and which SDKs and APIs cover your languages

- Date: 2026-04-21 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/multilingual-ocr
- Takeaway: Published language counts: Azure 300+, Google 200+, Tesseract/PaddleOCR 100+, Textract 6. Handwriting: Azure 12 languages, Textract English only. Counts are not accuracy; test mixed language pages, local date and number formats.
- Relevance to us: Multi-currency/locale test set (decimal comma, date order); check provider fallbacks per script.

### What is agentic document processing? How AI agents automate document workflows

- Date: 2026-04-20 | Category: AI & agents | URL: https://www.docsumo.com/blog/what-is-agentic-document-processing
- Takeaway: Agents classify, extract, cross-check and route; difference from IDP is cross-document checks (pay stub vs W-2). Cites 11.4% error rate in US mortgage loan file content (LoanLogics, 2024).
- Relevance to us: Marketing framing; low value.

### Duplicate invoice detection: how it works and how to prevent duplicate payments

- Date: 2026-04-08 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/duplicate-invoice-detection
- Takeaway: Three layers: exact match, near match (strip spaces/hyphens/leading zeros, normalize vendor names, same vendor and amount with similar number or date), cross-channel match against one history. Hold flagged items with reason and the earlier item beside it; tune the rule on last year's data counting known duplicates caught and clean items flagged.
- Relevance to us: Duplicate receipt detection: merchant + date + total + last4 and receipt number; cross-upload and cross-workspace-member; show the matching earlier receipt.

### 2-way vs 3-way matching: how invoice matching works in accounts payable

- Date: 2026-04-07 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/2-way-vs-3-way-matching
- Takeaway: 2-way invoice vs PO, 3-way adds receipt, 4-way adds inspection. Tolerances by vendor, item or category, capped as percent and amount.
- Relevance to us: Tolerance design pattern (percent plus absolute cap) for total checks.

### How to measure IDP ROI: the formula, a calculator and the CFO case

- Date: 2026-04-07 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/measuring-idp-roi
- Takeaway: ROI = (labor saved + errors avoided + cycle-time value - cost) / cost. Break-even software budget equals monthly labor saving. Models fail on assumptions (STP rate, go-live date, exception time, adoption). Baseline $9.84 per invoice and 18.4% exceptions (sponsored).
- Relevance to us: ROI calculator as a lead-gen page; use minutes-per-receipt for pricing page.

### The best invoice OCR and data capture software in 2026: 11 tools compared

- Date: 2026-04-06 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/best-invoice-ocr-software
- Takeaway: 11 tools in four groups; cloud invoice prices from $0.01/page (Azure, AWS) to $0.10/invoice (Google); advice to score line items separately from header fields and test worst invoices.
- Relevance to us: Separate scoring of header vs line items in our benchmark.

### LLM document processing: how it compares with OCR, how RAG works, and the trade-offs

- Date: 2026-03-13 | Category: AI & agents | URL: https://www.docsumo.com/blog/llms-in-document-processing
- Takeaway: LLM needs OCR text or image; typical LLM error is a confident value not on the page. Production needs a schema, validation, human review. RAG failures start at chunking. Cost, latency and rate limits rarely show in a pilot.
- Relevance to us: Schema-constrained output plus grounding check that each value appears in OCR text or crop.

### Exception handling in document processing: types, lifecycle and failure points

- Date: 2026-03-02 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/what-is-exception-handling
- Takeaway: Four exception kinds: low-confidence extraction, validation failure, classification miss, integration rejection. Five-stage lifecycle; an exception closes only after re-validation and downstream delivery confirmed.
- Relevance to us: Maps to our job states (failed, needs review) and export failures; add closure rule.

### What is schema mapping? Examples, patterns, tools and validation

- Date: 2026-03-02 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/what-is-schema-mapping
- Takeaway: Map through a canonical schema (vendor labels to one internal field, then to ERP once). Silent failures: comma read as divider, day/month swap, truncated names. Test required fields, types, lengths, dates, codes, totals.
- Relevance to us: Our CSV export is a schema map; add per-target presets (QuickBooks, Xero) off one canonical receipt schema; locale-safe dates.

### What is image enhancement? Meaning, techniques and its role in OCR

- Date: 2026-03-02 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/what-is-image-enhancement
- Takeaway: Tesseract works best at 300 DPI+; skew hurts line finding. Enhancement can hurt: oversharpening halos, binarization erasing table lines, denoising removing decimal points, AI upscalers inventing characters. Fix only what a quality check finds, then re-check.
- Relevance to us: Client-side capture and crop (our packages/vision) should avoid destructive filters; add a quality gate.

### SOC 2 compliance: what it tells you about a document processing vendor

- Date: 2026-03-02 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/what-is-soc-2-compliance
- Takeaway: SOC 2 is an attestation report, not a certification; Type 1 vs Type 2; check scope, period, exceptions, carve-outs; also ask about training on customer data, hosting, retention, BAA/DPA.
- Relevance to us: Trust page checklist: data retention, no training on customer data, subprocessors.

### Handwriting recognition: how it works, where it fails and how accurate it is

- Date: 2026-02-27 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/what-is-handwriting-recognition
- Takeaway: Line-level neural recognition; fails on degraded scans, touching characters, writing outside the field, 1/l/I. Score at field level.
- Relevance to us: Handwritten tips and totals on receipts need low-confidence routing.

### Docsumo vs Mistral OCR vs LandingAI: an OCR benchmark on 120 documents

- Date: 2025-04-02 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/docsumo-ocr-benchmark
- Takeaway: 120 docs (invoices, forms, statements, passports). Three reviewers preferred Docsumo 116/120; GPT-4o key-value accuracy 84.8% (Docsumo), 78.6% (LandingAI), 63.6% (Mistral OCR). Outputs public on Hugging Face. Post itself says results are for 2025 versions and should be re-tested.
- Relevance to us: Two-part eval method (human preference on text, then downstream field accuracy with a fixed extractor) is reusable. Treat numbers as vendor-run.

### Agentic document extraction: what it is and how it changes document workflows

- Date: 2025-04-02 | Category: AI & agents | URL: https://www.docsumo.com/blog/agentic-document-extraction
- Takeaway: Agent-style steps: analyze layout, pick method per part, extract to schema, ground each value, verify. Differences from OCR and from a raw LLM: structure and visual grounding. Extraction alone is not a workflow.
- Relevance to us: Visual grounding as feature; the term is marketing, the steps are ordinary.

### OCR API guide: how it works, limits and the 8 best OCR APIs in 2026

- Date: 2024-08-29 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/best-ocr-api
- Takeaway: Three kinds of OCR API; Mistral OCR 4.1 (July 2026) among LLM OCR options.
- Relevance to us: Background.

### AI document extraction: how it works, techniques and how to implement it

- Date: 2024-08-01 | Category: AI & agents | URL: https://www.docsumo.com/blog/ai-document-extraction
- Takeaway: Wrap extraction in classification, validation, confidence, review; start with one document type; measure field accuracy and STP.
- Relevance to us: Positioning only.

### OCR accuracy: how to measure it, what affects it and how to improve it

- Date: 2024-07-16 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/ocr-accuracy
- Takeaway: CER/WER definitions with worked code. Errors compound: 98% per field gives about 67% for 20 fields. Worked example: O for 0, 'rn' for m, dropped comma. Advises field-level accuracy and counting fixes made by reviewers.
- Relevance to us: Our eval should report field accuracy and document-exact rate, not only CER.

### Data extraction techniques: 10 methods and when to use each

- Date: 2024-07-15 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/data-extraction-techniques
- Takeaway: 10 techniques; templates and regex precise but brittle, ML/LLM flexible but need confidence checks; production combines them.
- Relevance to us: Background.

### Document classification: how it works, methods and examples

- Date: 2024-07-15 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/document-classification
- Takeaway: Types decide model, queue, team; rules, trained models, or LLMs classifying from type descriptions; classification pairs with splitting; accuracy per type, not overall.
- Relevance to us: Receipt vs non-receipt (invoice, statement) gate; per-type accuracy.

### Receipt OCR: how to extract data from receipts accurately

- Date: 2024-06-07 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/receipt-ocr
- Takeaway: Fields: merchant, address, date and time, line items, subtotal/tax/tip/total, currency, payment method and last 4, receipt number. Hard cases: thermal fade, photos, many totals (amount due vs cash tendered vs change), long receipts photographed in two parts, handwritten tips. Post-extraction checks: math, tax plausibility, date in period and not future, duplicates, card match, policy, evidence. Cites IRS Pub 463 ($75 receipt threshold, lodging always).
- Relevance to us: Direct overlap. Several-totals disambiguation and two-part long receipts are test cases. Card-match and policy checks are possible paid features.

### Intelligent document processing challenges: 7 problems and how to fix them

- Date: 2024-05-22 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/intelligent-document-processing-challenges
- Takeaway: Seven challenges; pilots on clean samples hide post-go-live drift; test on a few hundred real docs; plan integration and review team in week one.
- Relevance to us: Eval set built from worst real receipts.

### OCR data extraction: how it works, methods and accuracy checks

- Date: 2024-05-06 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/ocr-data-extraction
- Takeaway: OCR to fields with zonal, keyword/regex, table, AI methods; digital PDFs have a text layer and can skip OCR; verify totals, required fields, formats.
- Relevance to us: Skip OCR for digital PDF receipts (e-receipts).

### Invoice data extraction and parsing: fields, methods and how to automate it

- Date: 2024-03-28 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/invoice-data-extraction
- Takeaway: Methods compared (manual, template, rules, AI, hybrid). Line items are the hard part: multi-page, wrapped, vendor-specific headers. Output should have named fields, rows, confidence and page location.
- Relevance to us: Line-item schema: description, qty, unit, unit price, amount, line tax.

### Data extraction API: how it works, how to choose one and how to use it

- Date: 2024-03-26 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/data-extraction-api
- Takeaway: Four API kinds; good document APIs return confidence and location per value; async with webhooks, retries, rate limits; compare cost per document including review.
- Relevance to us: API design reference: per-value confidence and bbox, webhook delivery.

### How to convert bank statements to JSON: schema, methods and validation

- Date: 2024-02-27 | Category: Bank statements & lending | URL: https://www.docsumo.com/blog/convert-bank-statement-to-json
- Takeaway: Schema: account, period, opening/closing balance, transactions array (date, description, debit, credit, running balance). Validate opening + credits - debits = closing and each running balance; numbers with fixed sign convention, ISO dates, source page per transaction.
- Relevance to us: Same pattern for receipts: sign convention, ISO dates, source crop per line.

### Document parsing: how it works, methods, software and tools

- Date: 2024-02-08 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/document-parsing
- Takeaway: Pipeline: OCR, layout, classification, extraction, validation, export. Parsing for business data vs parsing for RAG (Markdown) are different jobs.
- Relevance to us: Distinguish our structured output from Markdown parsers.

### OCR limitations: 6 disadvantages of OCR and how to fix each one

- Date: 2023-09-11 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/ocr-limitations
- Takeaway: Six limits: image quality, tables, handwriting, fonts/languages, no meaning, no checking. OCR alone suffices for searchable text only.
- Relevance to us: Background; supports 'validation is the product' pitch.

### Using GPT-4 for PDF Data Extraction: A Step-by-Step Guide

- Date: 2023-04-14 | Category: AI & agents | URL: https://www.docsumo.com/blog/pdf-reading-with-gpt4
- Takeaway: 2023 tutorial: text extraction, embeddings, vector DB, GPT-4 answers from retrieved chunk.
- Relevance to us: Dated; not relevant to structured extraction.

### Key-value pair extraction: what it is, examples and how it works

- Date: 2022-11-29 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/key-value-pair-extraction
- Takeaway: Key/value linking is hard because labels vary (Inv #, Invoice No.). Cloud key-value APIs return pairs as printed; mapping, normalization and checks are left to you.
- Relevance to us: Why a fixed extraction schema beats generic key-value output.

### Zonal OCR: how template-based OCR works and when it breaks

- Date: 2022-11-29 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/zonal-ocr
- Takeaway: Template OCR works for identical layouts, breaks on new vendors or skew; anchors and regex mitigate.
- Relevance to us: Background; receipts rule out templates.

### What is straight-through processing (STP)? Meaning, examples and how to measure it

- Date: 2022-11-29 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/straight-through-processing-stp
- Takeaway: STP rate = items without manual intervention / total. Good STP routes only exceptions.
- Relevance to us: Dashboard metric definition.

### How to extract data from PDF files: 5 methods, from copy-paste to automated AI extraction

- Date: 2022-11-29 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/extract-data-from-pdf
- Takeaway: Five methods from copy-paste to AI; PDF stores glyph positions not fields; fillable forms are the easy case.
- Relevance to us: Background.

### IDP vs OCR: what's the difference, and which one do you need?

- Date: 2022-11-29 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/intelligent-document-processing-vs-optical-character-recognition
- Takeaway: OCR gives characters; IDP adds classify, extract, validate, exceptions. Judge on field accuracy and STP on own docs.
- Relevance to us: Positioning only.

### How to extract tables from PDF files, scans and images

- Date: 2022-11-14 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/table-extraction-from-pdf
- Takeaway: Two stages: table detection, then structure recognition. Hard cases: merged cells, borderless, cross-page, scans. Validate: rows sum to total, balances reconcile (running balance repeated per row), uncertain cells to a person. Count cells reviewers had to fix.
- Relevance to us: Cheap running-total checks for long receipts; cell-fix count as quality metric.

## Per-post catalogue: B (skimmed)

B posts marked 'takeaways read' had their key-takeaway block and key sections read. B posts marked 'listing only' were not opened; only the blog-listing description is given.

### Transaction categorization for lenders, from the PDF statement to the credit decision

- Date: 2026-10-14 | Category: Bank statements & lending | URL: https://www.docsumo.com/blog/transaction-categorization
- Takeaway: Label lines only with categories that change a decision; rules for known payers, model for the rest with a score; category totals must equal statement totals.
- Relevance to us: Category totals reconcile to overall total; rules before model.

### Vendor statement reconciliation: how to match a supplier's statement to your ledger

- Date: 2026-10-14 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/vendor-statement-reconciliation
- Takeaway: Match on cleaned reference then amount and date; credits as negatives; worked 1,643.00 gap explained by five lines, costliest a double-posted invoice.
- Relevance to us: Reference normalization before matching.

### Accounts payable statistics: 57 sourced figures on cost, errors, AI and payments

- Date: 2026-09-26 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/accounts-payable-statistics
- Takeaway: Average $9.84 and 8.2 days per invoice (Ardent 2025, sponsored); APQC median $6.00; 18.4% exceptions; 77% still key by hand (IFOL 2026); $15 per invoice and 39% error rates cannot be traced to a report.
- Relevance to us: Sourced numbers for marketing; note provenance habit.

### Data entry error statistics: how often people key data wrong, and what it costs

- Date: 2026-09-26 | Category: OCR & IDP | URL: https://www.docsumo.com/blog/data-entry-error-statistics
- Takeaway: Single keying 0.95% value error vs 0.03% double entry (Barchard and Pace, 2011); abstraction 6.57% (Garza 2025); 94% of audited spreadsheets had errors (Panko).
- Relevance to us: Copy for the 'why not type receipts' page, with citations.

### OCR in finance and accounting: what it means, how it works and where it's used

- Date: 2024-09-13 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/ocr-in-finance
- Takeaway: Uses across AP, lending, tax, onboarding, bookkeeping; accuracy drops on poor scans, handwriting, cross-page tables.
- Relevance to us: Positioning.

### Automated invoice processing: how it works, its benefits and how to set it up

- Date: 2024-08-12 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/automated-invoice-processing
- Takeaway: Capture, check, match, route, post; PO vs non-PO split; roll out in phases starting with capture. Top AP teams 79% lower cost per invoice (sponsored).
- Relevance to us: Phased onboarding idea.

### OCR for accounts payable: how it works, and the checks it can't do alone

- Date: 2024-06-06 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/ocr-for-accounts-payable
- Takeaway: AP documents beyond invoices; a bill can read perfectly and still be wrong to pay; metrics: touchless rate, exception rate, cycle time, cost per invoice.
- Relevance to us: Metrics list.

### OCR invoice processing: how invoice OCR works and how to get accurate data

- Date: 2024-06-06 | Category: Invoices & AP | URL: https://www.docsumo.com/blog/invoice-ocr
- Takeaway: Template vs AI extraction; use native PDFs, 300 dpi+ scans, one invoice per file; add validation before posting.
- Relevance to us: Upload guidance copy.

### Bank statement extraction: how it works, what to check and how to automate it

- Date: 2023-07-14 | Category: Bank statements & lending | URL: https://www.docsumo.com/blog/bank-statement-extraction
- Takeaway: Five stages; hard part is wrapped rows and cross-page tables; extraction is not verification; claims under 5 minutes per document vs 2+ hours.
- Relevance to us: Possible adjacent product (statements).

### B, listing only (not opened)

- 2026-10-21 | Accounting automation: which steps software runs, and where document AI fits | https://www.docsumo.com/blog/accounting-automation
  - Listing text: For controllers, AP and AR leads, and accounting firms that process clients' documents. See which steps run on data already in your systems, which wait on a document,…
- 2026-10-14 | Vendor invoice management: what SAP VIM does, and where an IDP tool fits | https://www.docsumo.com/blog/vendor-invoice-management
  - Listing text: For AP and finance systems teams on SAP. See what VIM does, which invoices software must read before VIM can check them, and when you need a separate tool for that.
- 2026-10-08 | Back office automation: what software can take over, and what your team should keep | https://www.docsumo.com/blog/back-office-automation
  - Listing text: For operations and finance leaders at lenders, insurers, AP teams and outsourcing firms (BPOs). Learn what each kind of tool automates, and which work to keep with you…
- 2026-10-02 | Invoice approval software: how approval routing works, and how to choose a tool | https://www.docsumo.com/blog/invoice-approval-software
  - Listing text: For AP teams that receive supplier invoices and get them approved. Follow one invoice through an approval route, then see which kind of tool fits your team.
- 2026-09-27 | AI in finance statistics: 67 figures on AP, lending, insurance and back-office work | https://www.docsumo.com/blog/ai-in-finance-statistics
  - Listing text: For writers, analysts and finance operations leaders who need a figure they can cite. Every statistic is numbered, dated and linked to the organization that published it.
- 2026-09-27 | Cost of bad data statistics: 82 figures on poor data quality, traced to the source | https://www.docsumo.com/blog/cost-of-bad-data-statistics
  - Listing text: For writers, analysts and data leaders who need a number they can defend. Every figure is numbered, dated and linked to the organization that published it, and the fam…
- 2026-09-27 | Workflow automation statistics: 72 figures on business process automation in 2026 | https://www.docsumo.com/blog/workflow-automation-statistics
  - Listing text: For writers, analysts and operations leaders who need a number they can cite. Every statistic is numbered, dated and linked to the organization that published it, and…
- 2026-09-27 | Unstructured data statistics: how much data is unstructured, and how much of it gets used | https://www.docsumo.com/blog/unstructured-data-statistics
  - Listing text: For writers, analysts and data leaders who need a number they can cite. Every figure is numbered, dated and linked to its publisher, and we traced the famous 80% back…
- 2026-03-13 | Best invoice processing software in 2026: 10 tools compared | https://www.docsumo.com/blog/best-invoice-processing-software
  - Listing text: Ten tools that read, check, approve or pay supplier invoices, grouped by what they're built for, with what each one checks, where the data goes and what's published ab…
- 2026-03-02 | The best OCR software in 2026: 14 AI, PDF and enterprise OCR tools compared | https://www.docsumo.com/blog/the-best-ocr-software-comparison
  - Listing text: OCR software now comes in four kinds: desktop apps, cloud APIs, open-source engines and document processing platforms. Here's what each of 14 tools reads, outputs and…
- 2026-02-26 | Accounts payable OCR software in 2026: 13 tools compared, from AP suites to extraction platforms | https://www.docsumo.com/blog/best-accounts-payable-automation-software-comparison
  - Listing text: For controllers and AP managers choosing AP software with OCR. You'll see the two kinds of product, which fits a mid-market team, and what 13 tools offer according to…
- 2026-02-26 | Document intelligence: what it is, how it works, and API vs platform | https://www.docsumo.com/blog/what-is-document-intelligence
  - Listing text: For teams comparing document AI options, from cloud APIs to full platforms. See what document intelligence adds to OCR, where it breaks, and how to choose.
- 2024-09-13 | AI invoice processing and AI in accounts payable: how it works and where it helps | https://www.docsumo.com/blog/ai-invoice-processing
  - Listing text: For AP managers and controllers weighing AI for invoices and the rest of accounts payable. Follow an invoice through each step, then see where AI helps, from general l…
- 2024-08-29 | The best AI data extraction tools and software in 2026: 11 compared | https://www.docsumo.com/blog/best-data-extraction-software
  - Listing text: For finance, lending, insurance and operations teams choosing a tool to pull data out of PDFs, scans and forms. See how AI extraction differs from templates, and 11 to…
- 2024-08-28 | Automated data extraction: how it works and how to roll it out | https://www.docsumo.com/blog/automated-data-extraction
  - Listing text: For operations, finance and IT leaders replacing manual data entry: how automated extraction works, how templates and AI compare, where it pays off and how to roll it…
- 2024-08-28 | Intelligent character recognition (ICR): how it works, ICR vs OCR, uses and software | https://www.docsumo.com/blog/intelligent-character-recognition
  - Listing text: For operations teams that still receive hand-filled forms: what ICR is, how it compares with OCR, handwriting recognition and OMR, where it works well, and how to get…
- 2024-08-12 | Data parsing: what it is, how it works and the main techniques | https://www.docsumo.com/blog/data-parsing
  - Listing text: For data, operations and IT teams: a plain explanation of data parsing, the techniques from regex to machine learning, where each one fits, and what changes when the d…
- 2023-09-11 | Tesseract OCR: how it works and how to use it in Python | https://www.docsumo.com/blog/tesseract-ocr
  - Listing text: For developers and technical teams evaluating open-source OCR. It explains how Tesseract works and gives working code for the command line and pytesseract. It also cov…
- 2023-09-11 | Text recognition algorithms: 10 methods behind modern OCR | https://www.docsumo.com/blog/text-recognition-algorithms
  - Listing text: For engineers and technical buyers, this explains how modern OCR splits into text detection, recognition and decoding. It names the 10 algorithms that matter most and…
- 2023-04-28 | Accounts payable benchmarks: what an invoice costs to process, and 8 more KPIs by source | https://www.docsumo.com/blog/accounts-payable-metrics-benchmarks
  - Listing text: For AP managers and controllers, and for anyone who needs a cost-per-invoice figure they can cite. Every benchmark names the report behind it, what it counts and when…
- 2023-03-06 | The future of AI-powered document processing: 7 shifts to plan for | https://www.docsumo.com/blog/document-ai-future
  - Listing text: For operations and technology leaders planning document automation: the shifts reshaping AI-powered document processing, what's real today versus still emerging, and h…
- 2022-11-29 | Accounts payable process: each step, and how to automate it | https://www.docsumo.com/blog/ap-process-automation
  - Listing text: For accounts payable (AP) teams that process supplier invoices. Follow each step from purchase order to payment, see who handles it, and learn which steps to automate…
- 2022-11-29 | Purchase order automation for suppliers: automate PO data entry into sales orders | https://www.docsumo.com/blog/purchase-order-automation
  - Listing text: For order management, customer service and sales operations teams at suppliers, distributors and manufacturers: how to stop retyping customer purchase orders, the chec…

## Claims to treat with care

- Docsumo benchmarks are vendor-run. Every comparison where Docsumo wins (OCR benchmark 116/120, SumoOCR vs Google 96.1% vs 91.8%, SumoOCR tiny top on four benchmarks) was run by Docsumo on its own test sets. The SumoOCR and SumoOCR tiny posts give method in a "How we tested" section, but the test pages for the bank-statement comparison are not published. (https://www.docsumo.com/blog/introducing-sumoocr, https://www.docsumo.com/blog/introducing-sumoocr-tiny)
- The 2025 benchmark (120 documents) uses GPT-4o as the extractor and three reviewers for preference. It is a 2025 snapshot; the post itself says Mistral OCR 4.1 and LandingAI ADE Gen2 supersede the tested versions. (https://www.docsumo.com/blog/docsumo-ocr-benchmark)
- ExtractBench numbers (80.8 to 94.5, 8th and 12th of 54) were run by Docsumo with the official evaluator but are not on the official leaderboard, and they used low reasoning effort while leaderboard entries used other settings. Cost per page figures come from list prices. (https://www.docsumo.com/blog/document-extraction-benchmarks)
- Accuracy marketing figures on product pages, such as "99% field-level accuracy across 250+ document types" and "95%+ straight-through processing" (receipt OCR post), and "under 5 minutes per document, down from 2+ hours" (bank statement post), come with no method. (https://www.docsumo.com/blog/receipt-ocr, https://www.docsumo.com/blog/bank-statement-extraction)
- The best-OCR-models post reports scores copied from each maker's page, checked but not run by the author. Scores from different suites (OmniDocBench vs olmOCR-Bench) cannot be compared. (https://www.docsumo.com/blog/best-ocr-models)
- Industry statistics are from sponsored analyst reports (Ardent Partners: $9.84 per invoice, 18.4% exceptions, 35.4% touchless). The AP statistics post itself flags $15 per invoice and 39% error rate as untraceable. (https://www.docsumo.com/blog/accounts-payable-statistics)
- Competitor comparisons (pricing, features) were read from vendor pages on stated dates in 2026 and can go stale; the Textract/Azure/Google post did not run an accuracy test. (https://www.docsumo.com/blog/textract-vs-azure-vs-google)
- Dates: the blog listing shows 29 Nov 2022 for about 60 posts and 26 Sep 2026 and other late-2026 dates for many others. These look like bulk republish or placeholder dates. Sitemap lastmod values differ from listing dates. Treat dates as approximate; the SumoOCR, benchmark and pricing posts have reliable recent dates.
- Many SEO posts are rewritten with sourced figures in 2026; older versions of the same URL may have said different things.

<details>
<summary>C: skipped posts, titles only (162)</summary>

- 2026-11-02 | OCR software for insurance companies: 12 tools for submissions, policies, claims and certificates | https://www.docsumo.com/blog/ocr-software-for-insurance-companies
- 2026-10-30 | Prior authorization intake automation: getting faxed requests to the right reviewer | https://www.docsumo.com/blog/prior-authorization-intake-automation
- 2026-10-30 | Pay stub and tax form extraction software: 8 tools for teams that check income | https://www.docsumo.com/blog/pay-stub-tax-form-extraction-software
- 2026-10-30 | Claims adjudication systems: each step a claim goes through, and how payers automate it | https://www.docsumo.com/blog/claims-adjudication-system
- 2026-10-23 | AI loan file review: agents check the mortgage file, people handle the exceptions | https://www.docsumo.com/blog/ai-loan-file-review
- 2026-10-22 | LIHTC compliance: what a tenant file review checks and what agencies find | https://www.docsumo.com/blog/lihtc-compliance
- 2026-10-22 | The best medical record review software in 2026: 12 tools for claims, IME and legal teams | https://www.docsumo.com/blog/best-medical-record-review-software
- 2026-10-21 | Tenant income certification: how to complete the TIC and check the documents behind it | https://www.docsumo.com/blog/tenant-income-certification
- 2026-10-21 | Financial document verification software: 14 tools that check a borrower's documents against each other | https://www.docsumo.com/blog/financial-document-verification-software
- 2026-10-21 | AI loan file review software in 2026: 12 platforms that flag only the exceptions | https://www.docsumo.com/blog/best-ai-loan-file-review-software
- 2026-10-20 | Medical billing automation: which steps to automate, and what still needs a biller | https://www.docsumo.com/blog/medical-billing-automation
- 2026-10-20 | Insurance process automation: what to automate at each stage, from submission to claim | https://www.docsumo.com/blog/insurance-process-automation
- 2026-10-14 | Shipping document automation, starting with the commercial invoice | https://www.docsumo.com/blog/shipping-document-automation
- 2026-10-14 | Medical record summarization for claims: what the summary should show and what a person still reads | https://www.docsumo.com/blog/medical-record-summarization
- 2026-10-14 | MCA underwriting: how funders check the statements before they fund | https://www.docsumo.com/blog/mca-underwriting
- 2026-10-14 | KYB verification: the documents to collect and how to check them against each other | https://www.docsumo.com/blog/kyb-verification
- 2026-10-14 | Construction AP automation: what to check before you pay a subcontractor | https://www.docsumo.com/blog/construction-ap-automation
- 2026-10-14 | Cash flow underwriting: what to measure, and where the data comes from | https://www.docsumo.com/blog/cash-flow-underwriting
- 2026-10-14 | The best healthcare document classification software in 2026: 14 tools for sorting and indexing medical records | https://www.docsumo.com/blog/best-healthcare-document-classification-software
- 2026-10-13 | Insurance policy checking: how to compare the issued policy with the binder and quote | https://www.docsumo.com/blog/insurance-policy-checking
- 2026-10-12 | SOV data extraction: how to read and check every location on a statement of values | https://www.docsumo.com/blog/sov-data-extraction
- 2026-10-12 | Insurance submission intake: classify, split and check every broker submission | https://www.docsumo.com/blog/insurance-submission-intake
- 2026-10-09 | Covenant monitoring: how lenders check each certificate against the financial statements | https://www.docsumo.com/blog/covenant-monitoring
- 2026-10-08 | 6 business process automation examples from finance and insurance teams, step by step | https://www.docsumo.com/blog/business-process-automation-examples
- 2026-10-07 | AP automation for manufacturers and distributors: match every line to what arrived | https://www.docsumo.com/blog/manufacturing-ap-automation
- 2026-10-06 | OCR automation: how data from scanned documents gets into your systems | https://www.docsumo.com/blog/ocr-automation
- 2026-10-05 | Healthcare accounts payable automation: what to check on each supplier invoice | https://www.docsumo.com/blog/healthcare-accounts-payable-automation
- 2026-10-03 | AI in banking statistics: 41 figures on banks and lenders, traced to the source | https://www.docsumo.com/blog/ai-in-banking-statistics
- 2026-10-03 | Agentic process automation: where agents fit in document-heavy work | https://www.docsumo.com/blog/agentic-process-automation
- 2026-10-02 | CAM reconciliation: the lease terms and invoices each statement depends on | https://www.docsumo.com/blog/cam-reconciliation
- 2026-10-01 | Medical billing industry statistics for 2026, from claim denials to prior authorization | https://www.docsumo.com/blog/medical-billing-statistics
- 2026-09-30 | FNOL automation: reading and checking loss notices before claim setup | https://www.docsumo.com/blog/fnol-automation
- 2026-09-29 | Digital mailroom: how incoming mail gets to the right team | https://www.docsumo.com/blog/digital-mailroom
- 2026-09-29 | The best AI document classification software in 2026: 14 tools for sorting and splitting documents | https://www.docsumo.com/blog/best-document-classification-software
- 2026-09-28 | Loss run data extraction: turning any carrier's loss runs into data | https://www.docsumo.com/blog/loss-run-data-extraction
- 2026-09-28 | The best healthcare data extraction software in 2026: 13 tools for claims, EOBs and medical records | https://www.docsumo.com/blog/best-healthcare-data-extraction-software
- 2026-09-25 | Driver qualification file: required documents, retention and checklist | https://www.docsumo.com/blog/driver-qualification-file
- 2026-05-08 | The best KYC document verification software in 2026: 8 tools compared | https://www.docsumo.com/blog/best-kyc-document-verification-software
- 2026-04-30 | Identity verification automation: how to automate the checks and route the exceptions | https://www.docsumo.com/blog/identity-verification-automation
- 2026-03-17 | The best loan processing automation software in 2026: 10 tools compared | https://www.docsumo.com/blog/the-best-loan-processing-automation-software
- 2026-03-13 | The best mortgage document automation software in 2026: 9 tools compared | https://www.docsumo.com/blog/best-mortgage-document-automation-software
- 2026-03-13 | The best document workflow and document automation software in 2026: 16 tools compared | https://www.docsumo.com/blog/best-document-workflow-software
- 2026-03-13 | The 9 best bank statement extraction software, compared (2026) | https://www.docsumo.com/blog/best-bank-statement-extraction-software
- 2026-03-02 | What is SLA monitoring? How to track SLAs in document operations | https://www.docsumo.com/blog/what-is-sla-monitoring
- 2026-03-02 | HIPAA compliance: what it means for teams that handle health documents | https://www.docsumo.com/blog/what-is-hipaa-compliance
- 2026-03-02 | What is data encryption? How it works, and where it fails in document workflows | https://www.docsumo.com/blog/what-is-data-encryption
- 2025-02-27 | Intelligent document processing statistics: market size, adoption, costs and results | https://www.docsumo.com/blog/intelligent-document-processing-statistics
- 2024-09-13 | Mortgage process automation: how lenders automate the loan file, from application to closing | https://www.docsumo.com/blog/mortgage-document-processing
- 2024-09-13 | The best financial document automation software in 2026: 14 tools for banks, lenders and finance teams | https://www.docsumo.com/blog/financial-document-automation
- 2024-09-13 | Document process automation: how to automate document processing end to end | https://www.docsumo.com/blog/automated-document-processing
- 2024-08-30 | AI in lending: use cases, risks and how lenders put it to work | https://www.docsumo.com/blog/ai-in-lending
- 2024-08-29 | Bank statement processing: how it works, and whether to outsource or automate it | https://www.docsumo.com/blog/bank-statement-processing
- 2024-08-01 | Automated data entry software: the 8 best data entry automation tools in 2026 | https://www.docsumo.com/blog/best-data-entry-software
- 2024-08-01 | Best COI tracking software in 2026: 10 tools compared | https://www.docsumo.com/blog/best-coi-tracking-software
- 2024-07-15 | What is intelligent document processing (IDP)? | https://www.docsumo.com/blog/what-is-intelligent-document-processing
- 2024-06-28 | Automated KYC verification: how it works and where document AI fits | https://www.docsumo.com/blog/automated-kyc-verification
- 2024-06-26 | Purchase order automation: the workflow, the software and how to start | https://www.docsumo.com/blog/purchase-order-automation-guide
- 2024-06-26 | OCR in banking: what it means, where banks use it and how it works | https://www.docsumo.com/blog/ocr-in-banking
- 2024-06-26 | OCR for medical records: how it works and where it helps | https://www.docsumo.com/blog/medical-records-ocr
- 2024-06-19 | Passport OCR: how to extract data from a passport's data page and MRZ | https://www.docsumo.com/blog/passport-ocr
- 2024-06-19 | OCR for contract management: how to extract data from contracts | https://www.docsumo.com/blog/ocr-for-contract-management
- 2024-06-06 | OCR for tax forms: how to extract data from W-2s, 1099s, 1040s and K-1s | https://www.docsumo.com/blog/tax-form-ocr
- 2024-06-06 | OCR for claims processing: what to extract and how to automate it | https://www.docsumo.com/blog/ocr-claims-processing
- 2024-06-06 | OCR for insurance documents: what it reads, where it stops and how to automate the rest | https://www.docsumo.com/blog/insurance-document-ocr
- 2024-06-06 | Driver's license OCR: fields, the PDF417 barcode and how to automate license capture | https://www.docsumo.com/blog/drivers-license-ocr
- 2024-05-23 | Insurance data extraction: the documents, the fields and how to automate it | https://www.docsumo.com/blog/insurance-data-extraction
- 2024-05-23 | Commercial real estate data extraction: T-12s, rent rolls, leases and OMs | https://www.docsumo.com/blog/commercial-real-estate-data-extraction
- 2024-05-22 | 8 intelligent document processing examples, team by team | https://www.docsumo.com/blog/intelligent-document-processing-examples
- 2024-05-09 | Data ingestion: types, process, tools and how to ingest documents | https://www.docsumo.com/blog/data-ingestion
- 2024-05-07 | Image segmentation: types, techniques, tools and document uses | https://www.docsumo.com/blog/image-segmentation
- 2024-05-07 | What is image classification? Techniques, tools and uses in document AI | https://www.docsumo.com/blog/image-classification
- 2024-05-07 | What is file parsing? Techniques, tools and Python examples | https://www.docsumo.com/blog/file-parsing
- 2024-05-07 | What is data labeling? Types, process, techniques and quality checks | https://www.docsumo.com/blog/data-labeling
- 2024-05-06 | Text annotation: types, process and tools for training NLP models | https://www.docsumo.com/blog/text-annotation
- 2024-04-23 | Document analysis vs data extraction: what each one is, with examples | https://www.docsumo.com/blog/data-extraction-vs-document-analysis
- 2024-04-16 | What is semi-structured data? Definition, examples and extraction | https://www.docsumo.com/blog/semi-structured-data
- 2024-04-15 | Structured vs unstructured vs semi-structured data: differences and examples | https://www.docsumo.com/blog/structured-vs-unstructured-vs-semi-structured-data
- 2024-04-15 | Data abstraction vs data extraction: meanings, differences and a lease example | https://www.docsumo.com/blog/data-extraction-vs-data-abstraction
- 2024-04-12 | Data extraction vs data ingestion: the difference, and how ETL and integration fit | https://www.docsumo.com/blog/data-extraction-vs-data-ingestion
- 2024-04-09 | Data extraction vs data scraping: what's the difference? | https://www.docsumo.com/blog/data-extraction-vs-data-scraping
- 2024-03-28 | Financial data extraction software: 8 tools, and how to extract data from financial statements and annual reports | https://www.docsumo.com/blog/financial-statement-data-extraction
- 2024-03-28 | 1003 mortgage application data extraction: sections, checks and automation | https://www.docsumo.com/blog/1003-mortgage-application-data-extraction
- 2024-03-27 | Flood certificate data extraction: flood determinations and elevation certificates | https://www.docsumo.com/blog/flood-certificate-data-extraction
- 2024-03-27 | Fannie Mae Form 710: fields, required documents and automation | https://www.docsumo.com/blog/fannie-mae-710-data-extraction
- 2024-03-27 | How to extract data from raw text: methods, code and best practices | https://www.docsumo.com/blog/extract-data-from-raw-text
- 2024-03-26 | Health insurance claim form data extraction: CMS-1500 and UB-04 | https://www.docsumo.com/blog/health-insurance-claim-form-data-extraction
- 2024-03-26 | Debt settlement letter data extraction: fields, checks and automation | https://www.docsumo.com/blog/debt-settlement-letter-data-extraction
- 2024-03-22 | W-9 form data extraction: how to collect, read and check W-9s at onboarding | https://www.docsumo.com/blog/w9-form-data-extraction
- 2024-03-22 | ACORD 101 data extraction: the additional remarks schedule and its parent form | https://www.docsumo.com/blog/acord-101-data-extraction
- 2024-03-21 | ACORD 25 data extraction: fields, checks and automation | https://www.docsumo.com/blog/acord-25-data-extraction
- 2024-03-18 | How to extract data from shipping labels accurately | https://www.docsumo.com/blog/shipping-label-data-extraction
- 2024-03-13 | What is OCR (optical character recognition)? How it works and its types | https://www.docsumo.com/blog/what-is-ocr
- 2024-03-12 | Email data extraction: how to extract data from emails and attachments automatically | https://www.docsumo.com/blog/email-data-extraction
- 2024-03-07 | The best data capture software in 2026: 11 automated data capture solutions compared | https://www.docsumo.com/blog/best-data-capture-software
- 2024-03-05 | AI bank statement analysis: how it works and what you get from it | https://www.docsumo.com/blog/ai-bank-statement-analysis
- 2024-02-29 | Bank statement income verification: how lenders calculate income from deposits | https://www.docsumo.com/blog/bank-statement-income-verification
- 2024-02-23 | How to convert PDF bank and credit card statements to Excel | https://www.docsumo.com/blog/convert-bank-statement-pdf-to-excel
- 2024-02-19 | Bank statement verification software: what it checks and which tool fits | https://www.docsumo.com/blog/bank-statement-verification-software
- 2024-02-19 | Bank statement APIs: how they work, what they return and how to choose one | https://www.docsumo.com/blog/bank-statement-verification-api
- 2024-02-14 | How to spot fake bank statements: 12 checks for lenders | https://www.docsumo.com/blog/how-to-spot-fake-bank-statements
- 2024-02-09 | 69 digital transformation and AI transformation statistics, with sources | https://www.docsumo.com/blog/digital-transformation-statistics
- 2024-02-09 | Bank statement automation for bookkeeping and reconciliation | https://www.docsumo.com/blog/bank-statement-bookkeeping
- 2024-02-07 | How mortgage lenders verify bank statements and funds: requirements, checks and automation | https://www.docsumo.com/blog/mortgage-bank-statement-verification
- 2024-02-07 | Bank statement verification for business loans: what lenders check and how | https://www.docsumo.com/blog/business-loan-bank-statement-verification
- 2023-12-19 | The best utility bill management and processing companies in 2026 | https://www.docsumo.com/blog/top-utility-bill-processing-companies
- 2023-12-04 | What is workflow automation? Definition, how it works and how it differs from RPA and BPA | https://www.docsumo.com/blog/what-is-workflow-automation
- 2023-12-01 | How to streamline document workflows and processing: an 8-step playbook | https://www.docsumo.com/blog/how-to-streamline-document-processing
- 2023-11-28 | Workflow automation: how it improves business operations | https://www.docsumo.com/blog/how-workflow-automation-enhances-business-operations
- 2023-11-06 | Understanding few-shot learning in Natural Language Processing: Everything you need to know | https://www.docsumo.com/blog/what-is-few-shot-learning-in-natural-language-processing
- 2023-10-12 | Named Entity Recognition: From Fundamentals to State of the Art | https://www.docsumo.com/blog/named-entity-recognition
- 2023-09-18 | OCR vs MICR: the differences, and where each fits in check processing | https://www.docsumo.com/blog/ocr-vs-micr
- 2023-09-18 | Harnessing Natural Language Processing (NLP) for Information Extraction | https://www.docsumo.com/blog/nlp-information-extraction
- 2023-09-11 | The history of OCR technology: from reading machines to document AI | https://www.docsumo.com/blog/optical-character-recognition-history
- 2023-06-13 | Document compliance automation: how AI checks regulatory files | https://www.docsumo.com/blog/automate-compliance-with-document-ai
- 2023-05-12 | Accounts payable outsourcing vs shared services vs automation: pros, cons and how to choose | https://www.docsumo.com/blog/accounts-payable-outsourcing
- 2023-03-30 | Key drivers to enable digital transformation | https://www.docsumo.com/blog/digital-transformation-key-drivers
- 2023-03-24 | Intelligent text processing: what it is, how it works and where it helps | https://www.docsumo.com/blog/intelligent-text-processing
- 2023-03-22 | Accounts receivable automation: a step-by-step guide | https://www.docsumo.com/blog/accounts-receivables-automation
- 2023-03-14 | RPA vs AI for document data extraction: what each does and how they work together | https://www.docsumo.com/blog/document-data-extraction-rpa-vs-ai
- 2022-11-29 | What is intelligent process automation (IPA)? How it works, with examples | https://www.docsumo.com/blog/what-is-intelligent-automation
- 2022-11-29 | What is data extraction? Definition, types, methods and examples | https://www.docsumo.com/blog/what-is-data-extraction
- 2022-11-29 | What is accounts payable? Definition, examples and the AP process | https://www.docsumo.com/blog/what-is-accounts-payable
- 2022-11-29 | T12 in real estate: what a trailing 12-month statement shows and how to read it | https://www.docsumo.com/blog/trailing-12-months-real-estate
- 2022-11-29 | 10 financial models for commercial real estate analysis, and what each one answers | https://www.docsumo.com/blog/top-10-financial-models-for-commercial-real-estate-property-analysis
- 2022-11-29 | Intelligent Document Processing: Fueling Your Supply Chain with Automation | https://www.docsumo.com/blog/supply-chain-automation
- 2022-11-29 | Financial statement spreading: what it is, how it works and how to automate it | https://www.docsumo.com/blog/spreading-financial-statements
- 2022-11-29 | RPA in mortgage lending: use cases, limits and how it works with document AI | https://www.docsumo.com/blog/rpa-mortgage
- 2022-11-29 | RPA in finance and accounting: use cases, limits and where AI fits | https://www.docsumo.com/blog/rpa-financial-automation
- 2022-11-29 | RPA in insurance claims processing: use cases, limits and how to add AI | https://www.docsumo.com/blog/rpa-claim-processing
- 2022-11-29 | Rent roll analysis automation: read every unit, check it against the T-12, feed your model | https://www.docsumo.com/blog/rent-roll-automation
- 2022-11-29 | Real estate document management software: what CRE teams need | https://www.docsumo.com/blog/real-estate-document-management-software
- 2022-11-29 | The purchase order process: steps, PO types and best practices | https://www.docsumo.com/blog/purchase-order-process
- 2022-11-29 | Real estate offering memorandum: what's in it and how to read one | https://www.docsumo.com/blog/offering-memorandum
- 2022-11-29 | OCR form processing: a step-by-step guide to OCR for forms | https://www.docsumo.com/blog/ocr-form-processing
- 2022-11-29 | Check OCR: how bank check scanning and data extraction work | https://www.docsumo.com/blog/ocr-check
- 2022-11-29 | Logistics document automation: how shipping paperwork gets read, matched and checked | https://www.docsumo.com/blog/logistics-automation-process
- 2022-11-29 | Loan document processing: how lenders automate it with OCR and IDP | https://www.docsumo.com/blog/lending-ocr
- 2022-11-29 | Lease abstraction: what it is, the process and how to automate lease data extraction | https://www.docsumo.com/blog/lease-abstraction
- 2022-11-29 | Automated invoice scanning: how to digitize paper invoices and capture their data | https://www.docsumo.com/blog/invoice-scanning
- 2022-11-29 | Insurance claims automation: how automated claims processing works, from first notice to payment | https://www.docsumo.com/blog/insurance-claim-automation
- 2022-11-29 | How to calculate accounts payable, AP turnover and days payable outstanding | https://www.docsumo.com/blog/how-to-calculate-accounts-payable
- 2022-11-29 | Document annotation: what it is, types and best practices | https://www.docsumo.com/blog/document-annotation
- 2022-11-29 | Bill of lading: what it is, how to fill one out and read one, and how to automate it | https://www.docsumo.com/blog/bill-of-lading-automation-guide
- 2022-11-29 | The best CRE underwriting software in 2026: 10 tools compared | https://www.docsumo.com/blog/best-cre-automation-tools
- 2022-11-29 | Insurance document automation for claims: the 8 best data extraction tools in 2026 | https://www.docsumo.com/blog/best-claim-automation-software
- 2022-11-29 | Best accounting data entry software in 2026: 5 tools compared | https://www.docsumo.com/blog/best-accounting-data-entry-software
- 2022-11-29 | Commercial underwriting software: what it automates and what underwriters keep | https://www.docsumo.com/blog/benefits-of-automating-commercial-underwriting
- 2022-11-29 | Bank statement analysis: what lenders measure and how software does it | https://www.docsumo.com/blog/bank-statement-analysis
- 2022-11-29 | Underwriting automation: how automated underwriting software works and what it needs from the file | https://www.docsumo.com/blog/automated-underwriting-software
- 2022-11-29 | Automated data capture: technologies, costs and how to choose software | https://www.docsumo.com/blog/automated-data-capture-detailed-guide
- 2022-11-29 | ACORD 90 processing: the personal auto application, fields and automation | https://www.docsumo.com/blog/acord-90-processing
- 2022-11-29 | ACORD 80 form: the homeowner application, section by section | https://www.docsumo.com/blog/acord-80-processing
- 2022-11-29 | ACORD 28: the evidence of commercial property insurance, field by field | https://www.docsumo.com/blog/acord-28-processing
- 2022-11-29 | ACORD 27: the evidence of property insurance, field by field | https://www.docsumo.com/blog/acord-27-processing
- 2022-11-29 | ACORD 26 policy certification log: what it is and how to automate it | https://www.docsumo.com/blog/acord-26-processing
- 2022-11-29 | ACORD 140 form: the property section, COPE data and automation | https://www.docsumo.com/blog/acord-140-processing
- 2022-11-29 | ACORD 131 form: the umbrella and excess application, section by section | https://www.docsumo.com/blog/acord-131-processing
- 2022-11-29 | ACORD 127 processing: business auto fields, checks and automation | https://www.docsumo.com/blog/acord-127-processing
- 2022-11-29 | ACORD 126 form: the general liability section, fields and checks | https://www.docsumo.com/blog/acord-126-processing
- 2022-11-29 | ACORD 125 processing: the commercial insurance application, field by field | https://www.docsumo.com/blog/acord-125-processing
- 2022-11-29 | Accounts payable vs accounts receivable: the differences, with examples | https://www.docsumo.com/blog/accounts-payable-vs-accounts-receivable
- 2022-11-29 | Statement of account: what it shows, an example, and how to reconcile it | https://www.docsumo.com/blog/account-statements

</details>
