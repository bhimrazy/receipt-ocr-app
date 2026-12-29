# Product research: a public "try it" page (on-device, free server read, sign-up)

2026-12-04. Owner's question: one public page where anyone can try receipt OCR without an account, with three tiers
(on-device tiny model, a few free server reads, sign-up), plus an on-device photo check for the public page and the
app. Read-only research. Nothing was installed, run or changed in the repo. Competitor facts come from vendor pages
fetched today through a summariser, so treat each one as a claim and check it again before quoting it on our site.

Repo facts are from `main` at `2dc1d11`.

## Verdict

1. **Build the free server read. Do not build the on-device OCR tier now.** The page should show our real product:
   fields, line items, checks and a CSV. Raw text lines would look weak next to the free tools that already rank
   (FormX, Pelcro, CleanTably, Veryfi and WaveSpeed all show fields, not text). The earlier verdict in
   `docs/research/2026-12-04-tiny-ocr-models-playground.md` stands.
2. **Ship the on-device photo check first, in the app, then reuse it on the public page.** No model, no dependency.
   It gives the "instant feedback" that was the best argument for the on-device tier.
3. **Use a zero-cost "sample receipt" button instead of the on-device tier** for visitors who do not want to upload
   anything. It shows the full result from a stored example, sends nothing and costs nothing.
4. **URL: `/receipt-to-csv`.** One tool page, indexed, linked from the landing hero.
5. **Limits: 3 reads a day per IP, a public pool of 100 reads a day, Turnstile required (fail closed), images only,
   no storage.** Public reads stop when the day's total passes 70% of `OCR_DAILY_CAP`, so signed-in users keep their
   headroom. Expected cost: a few US dollars a month at most.
6. **The CSV download is free and needs no email.** That is our honest edge over Pelcro (email gate) and Veryfi
   (account for most formats). The sign-up pitch is about keeping receipts, history, batches and higher limits.

## 1. Competitors: free tools, demos and gates

Checked 2026-12-04. "Gate" is what a visitor must give before seeing a result or downloading it.

| Vendor                                       | Free tool or demo                                                                                                          | Output                                             | Limits                                                                        | Gate                                                                                        | Data statement                                                                       | Source                                                                                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Veryfi**                                   | "Free Online OCR Tools", Receipt Scanner page                                                                              | CSV by default; JSON and XLS "with a free account" | No caps stated; "infinite scanning" with a free account                       | Main CTA is "Create a free Veryfi account"; it is unclear whether one scan works without it | Only "does not sell or share your data"; no retention period. Claims ">98% accuracy" | https://www.veryfi.com/ocr-tools/receipt-scanner                                                                                                         |
| **Docsumo**                                  | No receipt tool. Its "free tool" page is a trial pitch and lists other vendors' free OCR                                   | JSON fields with confidence (trial)                | Trial: 1,000 pages over 14 days                                               | Trial sign-up                                                                               | SOC 2, HIPAA, GDPR claims; trial retention not stated                                | https://docsumo.com/free-tool/online-ocr-scanner                                                                                                         |
| **LlamaIndex / LlamaParse**                  | Web app (formerly LlamaCloud)                                                                                              | Parse and extract                                  | 10,000 free credits a month; 402 when used up                                 | Account                                                                                     | Per its terms                                                                        | https://developers.llamaindex.ai/llamaparse/general/pricing/ , https://www.llamaindex.ai/signup                                                          |
| **Taggun**                                   | No public upload demo found. API trial                                                                                     | JSON                                               | Third-party listings disagree (30-day trial, or $4 minimum)                   | Account and API key                                                                         | n/a                                                                                  | https://www.capterra.com/p/163510/Taggun/                                                                                                                |
| **Mindee**                                   | Live interface for account holders; docs show a video demo                                                                 | JSON                                               | Free plan 250 receipts a month (one page) or 14-day trial (another): conflict | Account (Google or GitHub sign-in offered)                                                  | n/a                                                                                  | https://mindee.com/product/receipt-ocr-api , https://docs.mindee.com/use-cases/extraction-models/receipt                                                 |
| **Nanonets**                                 | "Live Demo: upload your own receipts" on the receipt OCR page                                                              | JSON, header fields and line items                 | Not stated                                                                    | Not stated; nearby CTAs are sign-up and "Book a demo"                                       | n/a                                                                                  | https://nanonets.com/ocr-api/receipt-ocr                                                                                                                 |
| **Klippa**                                   | "Try it yourself" live demo: a sample or your own JPG, PNG, PDF                                                            | JSON with line items, VAT, totals                  | Not stated; "0.5 to 4 seconds"                                                | Not stated                                                                                  | "GDPR-compliant", "Hosted in EU"                                                     | https://www.klippa.com/en/ocr/financial-documents/receipts                                                                                               |
| **Dext**                                     | No free tool. 14-day trial, no card                                                                                        | App                                                | Trial                                                                         | Account                                                                                     | n/a                                                                                  | https://dext.com/en/business/product/receipts-scanner-tracker-app                                                                                        |
| **Expensify**                                | No web tool. Free SmartScan in the app; caps unclear (unlimited for personal accounts vs 25 a month on "Submit"): conflict | App                                                | See left                                                                      | Account                                                                                     | n/a                                                                                  | https://help.expensify.com/articles/new-expensify/getting-started/Free-Features-in-Expensify , https://pricingsaas.com/companies/expensify/diffs/2026W35 |
| **Microsoft** (Document Intelligence Studio) | Receipt model with a sample or your own file                                                                               | Fields, JSON                                       | F0 free tier, 500 pages a month (market review)                               | Azure subscription and a resource                                                           | Azure terms                                                                          | https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/quickstarts/get-started-studio                                                 |
| **Google** (Document AI)                     | Product page links a "Try it"; expense parser in the console                                                               | Fields                                             | $300 new-customer credit                                                      | Could not confirm a no-sign-in demo; console needs an account                               | Google Cloud terms                                                                   | https://cloud.google.com/document-ai                                                                                                                     |

The no-signup tools that actually own the "do it now" queries:

| Tool                                                         | What it gives                                                                                                   | Limit                                                                                         | Gate                                                 | Data statement                                                                                                            | Source                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Pelcro Receipt Scanner** (a billing company's lead magnet) | XLSX or CSV, plus QuickBooks and Xero CSV layouts. Header fields only, **no line items**                        | 50 files a batch, 50 an hour, 10 MB a file                                                    | **Email before download**                            | "Processed in memory and are not stored or logged"; one-hour cache by file fingerprint; opt-in 12-month keep for training | https://www.get.pelcro.com/tools/receipt-scanner                            |
| **FormX**                                                    | Fields and line items; Excel, CSV, JSON                                                                         | One receipt at a time, no daily cap stated                                                    | None for single receipts; batch and API need a trial | "Does not store or share your receipt data unless explicitly requested"                                                   | https://www.formx.ai/tools/shopping-mall-receipt-converter/                 |
| **CleanTably**                                               | XLSX with header fields and line items                                                                          | **10 pages per "anonymous network key" per rolling 24 h** (was 20 a day in the market review) | None                                                 | Not stated on the page                                                                                                    | https://cleantably.pages.dev/blog/receipt-to-excel                          |
| **WaveSpeed Receipt Scanner**                                | **On-device** text recognition; Excel, CSV, JSON with fields and items, amber and red flags for doubtful fields | "No limit"                                                                                    | None                                                 | "The photos are never uploaded"                                                                                           | https://wavespeed.ai/free-tools/receipt-scanner                             |
| **Aspose Receipt OCR**                                       | Plain text (DOCX, PDF, TXT)                                                                                     | Not stated                                                                                    | None                                                 | Terms link only                                                                                                           | https://products.aspose.app/ocr/scan-receipt                                |
| **OCReceipts**                                               | Fields                                                                                                          | 5 free scans                                                                                  | None                                                 | n/a                                                                                                                       | https://alternativeto.net/software/ocreceipts/about/                        |
| **StubToCSV**                                                | CSV from receipt PDFs                                                                                           | 3 a month                                                                                     | None                                                 | n/a                                                                                                                       | https://stubtocsv.pages.dev/blog/receipt-to-csv-expense-tracking            |
| **wildandfreetools**                                         | Plain text, in the browser                                                                                      | n/a                                                                                           | None                                                 | "Processed entirely in your browser, never uploaded"; tells users to check the Network tab                                | https://wildandfreetools.com/blog/receipt-scanner-private-no-upload-secure/ |

### Who shows up for the target queries

The search tool is US-only and is not Google, and there is still no volume data (the market review's gap). Treat
this as a view of the competition, not as rankings.

| Query                             | Results seen (top of page)                                                                                                                   | Read                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| "receipt to csv free online"      | Product Hunt pages (Receipts to CSV, ReceiptCSV.com, ReceiptJar), a GitHub tool on Textract, Parseur, Pelcro, Klippa blog, StubToCSV, Veryfi | Thin, indie-heavy. **Our best target.** Exact intent match with what we already export |
| "receipt ocr online free"         | Aspose, Nanonets, Pelcro, Veryfi tools, Evernote, Mindee, DocuClipper, SparkReceipt, Parseur                                                 | Mixed: free tools plus API vendors. Medium                                             |
| "receipt scanner online"          | QuickBooks article, Pelcro, Veryfi, Zoho, FreshBooks, Aspose, DocuClipper, app stores, listicles                                             | Head term with app intent. Low chance; do not target first                             |
| "receipt to excel free no signup" | CleanTably, ScanToExcel, Pelcro, Lido, DocuClipper, Taskade, app-store apps                                                                  | Medium. We export CSV only, so claim "opens in Excel", not XLSX                        |

Sources: the searches above, and https://www.producthunt.com/products/receipts-to-csv ,
https://parseur.com/convert/ocr/to-csv , https://www.lido.app/documents/receipt-to-excel .

### What the table tells us

- **Every free tool that ranks shows fields, not text.** Only Aspose and wildandfreetools show plain text, and they
  are general OCR tools.
- **The privacy angle is already taken by on-device tools,** and WaveSpeed claims on-device fields and items too.
  A tiny-model text demo would not even win the privacy niche.
- **Gates are the common weakness:** Veryfi pushes an account, Pelcro asks for an email, API vendors need accounts.
  "No account, no email, CSV in one click" is a real, honest difference.
- **Line items separate the tools:** Pelcro has none; FormX, CleanTably, WaveSpeed and the API vendors do. We have
  items, tax, service charge, discount, checks, multi-currency and Bikram Sambat dates. Show all of them.
- **Limits in the niche are 3 to 10 a day** for anonymous use (CleanTably 10 per 24 h, StubToCSV 3 a month,
  OCReceipts 5 total). Our 3 a day per IP is in range, and our free account (20 a day, 50 a month) is clearly better.

## 2. Who lands on this page and what they want

| Visitor                                                 | Arrives from                                 | Job to be done                                                        | What "done" looks like                                         | Our fit                                                              |
| ------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------- |
| **One-off converter**                                   | "receipt to csv", "receipt to excel"         | "Get the numbers from these 1 to 3 receipts into my sheet now"        | A CSV that opens cleanly in Excel or Sheets, in under a minute | High. Our CSV export exists (`apps/web/lib/csv.ts`)                  |
| **Evaluator** (freelancer, sole trader, small business) | Landing page, use-case pages, Reddit answers | "Is this accurate on my own, messy receipt before I make an account?" | Their hardest receipt read correctly, with items and tax       | High. This is the CEO review's "magic moment is gated" fix           |
| **Developer**                                           | "receipt OCR API", HN                        | "What does the JSON look like? How good is it?"                       | Fields and items they can inspect                              | Medium. A "Copy JSON" link helps; no API yet, so no API pitch        |
| **Privacy-cautious visitor**                            | Any                                          | "I want to see output without sending my receipt anywhere"            | A result without an upload                                     | Met by the **sample receipt** button, not by a weaker on-device read |
| **Nepal and multi-currency users**                      | Word of mouth, local search                  | "Does it read NPR bills and BS dates?"                                | Correct currency and BS date                                   | High on the server path; **not met** by a Latin-only tiny model      |

Search intent captured: transactional, "do it now". These visitors want a file, not an account. So the page must
deliver the file first and pitch the account second, at the moment the file is in hand.

## 3. Does the on-device tier help or hurt?

**Answer: no, not now.** It hurts more than it helps.

Reasons:

1. **It demos less than we sell.** SumoOCR tiny gives text lines and boxes. Competitors' free tools give fields and
   items. A visitor's first impression would be our weakest output. Its own report calls receipts its weakest pages,
   and about 1 in 10 numbers on clean scans is wrong or missing (vendor's SROIE numbers).
2. **The privacy claim is real but not unique.** WaveSpeed and wildandfreetools already say "never uploaded", and
   WaveSpeed claims fields as well. We would be the weaker on-device tool.
3. **It fails our own users.** Latin script only: no Devanagari, so Nepal receipts read badly. That is a bad first
   impression for a market we serve.
4. **The upsell copy becomes awkward.** "This is the free tier; the real thing is one button away" makes tier 1 feel
   crippled on purpose. Honest copy can say it, but the honest message is "this is not our product".
5. **The useful part, instant feedback, comes cheaper from the photo check.** Sharpness, darkness and outline need no
   model, work on every browser and help both the app and the public page.
6. **Real cost and risk:** 1.8 MB of model plus the onnxruntime-web WASM runtime (several MB, size unmeasured), a
   TypeScript port of detection post-processing and CTC decoding, `'wasm-unsafe-eval'` in the CSP the day `script-src`
   is enforced (`apps/web/lib/csp.ts` is report-only today), CPU time on low-end Android, and a dependency to vet and
   keep current under the 7-day cooldown.

What would change the answer: the one-day spike in the earlier research note shows (a) under 1.5 s a receipt on a
mid-range Android phone in WASM, and (b) line confidence that predicts our failed reads. Even then, use it as a
quality signal inside the photo check, not as a visible tier.

**If the owner still wants it, the minimum it must show to be useful alone:**

- Every text line in reading order, with copy-all and "Download .txt".
- A toggle to draw the detected boxes over the photo, with low-confidence lines shaded.
- A "Numbers found" list (amounts and dates found by pattern), labelled "Found in the text, not checked".
- A plain notice: "Reads English and other Latin-script receipts. Not Devanagari."
- Runtime: WASM backend only, so WebGPU does not matter. If WASM is missing, hide the tier with one line: "Private
  mode isn't available in this browser."
- One button to the server read: "Get the fields and CSV (sends this photo to our server)".
- Label it "Private mode" in a secondary tab, never as the default view, and never call it "receipt OCR" on its own.

## 4. Page design

### URL and slugs

- **Tool page: `/receipt-to-csv`** (`apps/web/app/receipt-to-csv/page.tsx`). Indexed, in `sitemap.ts`, with its own
  title and description from `lib/seo.ts`.
  - Title: "Receipt to CSV: Free, No Account · ReceiptOCR"
  - Description: "Turn a receipt photo into a CSV with merchant, date, line items, tax and total. Free, no account,
    no email. We don't keep your photo."
- **API: `POST /api/public/extract`**, a thin handler that calls a new `packages/core` service.
- **Not now:** `/receipt-to-excel` (we export CSV only; a second page would be thin, near-duplicate content). Add it
  only when XLSX export ships, or make it a 308 redirect to `/receipt-to-csv`.
- Links in: a second hero button on the landing page ("Try it on a receipt", replacing "See how it works" or next to
  it), the use-case pages, `llms.txt`, and the site footer.

### Information architecture (top to bottom)

1. **H1 and one line.** "Receipt to CSV" / "Drop a receipt photo. Get the merchant, date, line items, tax and total
   as a CSV. No account, no email."
2. **The tool**, above the fold at 390 px: dropzone (with "Take a photo" on phones through `accept="image/*"`),
   "Use a sample receipt", a mono line with the limit ("3 free reads a day on this page"), and one privacy line with
   a link to section 4.
3. **Result area** (replaces the dropzone after a read; the dropzone returns with "Read another").
4. **"What happens to your photo"**: four short lines (see copy).
5. **"Free tool or free account"**: an honest two-column table with real numbers from `getPlanTable()`.
6. **FAQ** (FAQPage structured data): accuracy, languages and currencies, file types, what is kept, limits.
7. **Links** to use-case pages and pricing.

Server-render everything except the tool so the page has real content for search engines and for visitors without
JavaScript.

### Design system fit

- Emerald `primary` for the main action and the success marks only. Warnings use the existing warning tone, never red
  for "needs review".
- Amounts and the item table in `font-mono`, numbers right-aligned, the currency shown on every amount
  (product-standards).
- The hero's subtle grid and glow may sit behind the H1, not behind the tool.
- The processing state can use the brand's scan line (the logo mark) as its one animation; respect
  `prefers-reduced-motion`.
- Light and dark from the existing tokens (`border-hairline`, `bg-wash-subtle`, `text-muted-foreground`). Check both
  themes at 390 and 1440 px.
- Reuse the field layout of `components/receipt-result.tsx` where it is presentational; do not fork a second style.

### States

| State                                                   | What the visitor sees                                                                                                                                                                                                                                                                          | Notes                                                                                         |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **Empty**                                               | Dropzone, "Use a sample receipt", limit line ("3 free reads a day · resets 00:00 UTC"), privacy line                                                                                                                                                                                           | Turnstile loads in the background (managed mode), not as a visible box unless Cloudflare asks |
| **Photo check** (on device, about 50 ms)                | Nothing if the photo is fine. Otherwise one warning with the photo: "This photo looks blurry" / "This photo is dark" / "We can't find the receipt's edges", and two buttons: "Choose another photo" (primary) and "Read it anyway"                                                             | Warns, never blocks. "Read it anyway" still counts as a read                                  |
| **Processing**                                          | The photo with the scan-line animation; "Reading your receipt… usually 2 to 5 seconds"; a Cancel link                                                                                                                                                                                          | The browser has already shrunk and re-encoded the photo (`lib/upload-prep.ts`)                |
| **Result**                                              | Header fields (merchant, date with BS when printed in BS, currency, subtotal, tax, service charge, discount, total); the items table; the checks card ("Totals add up" or the review reasons in plain words); "Download CSV" (primary); "Copy JSON" (text link); "Read another · 2 left today" | All fields fully visible. No blur, no hidden rows, no email                                   |
| **Result, needs review**                                | Same, plus the review reasons ("The items don't add up to the subtotal")                                                                                                                                                                                                                       | Shows we check, which is a selling point                                                      |
| **Not a receipt**                                       | "This doesn't look like a receipt, so we couldn't read it. It counted as one of today's reads."                                                                                                                                                                                                | Counting failures stops probing; say so plainly                                               |
| **Sample receipt**                                      | The stored result of a synthetic receipt, marked "Sample receipt", with the same CSV download                                                                                                                                                                                                  | No server read, no Turnstile, no count                                                        |
| **Limit reached (this visitor)**                        | "You've used today's 3 free reads on this page. They reset at 00:00 UTC, in 5 hours. A free account reads 20 receipts a day and 50 a month, and keeps them." Button: "Create a free account". Secondary: "Use a sample receipt"                                                                | Numbers from the plan table, never hard-coded                                                 |
| **Pool used up (all visitors)**                         | "Free reads on this page are used up for today. They come back at 00:00 UTC, in 5 hours." Show the sign-up button only if the Free pool and the global fuse still have room; otherwise no sign-up pitch                                                                                        | A screen never offers an action that can't work (product-standards)                           |
| **Turnstile failed**                                    | "We couldn't check that you're a person. Reload the page and try again."                                                                                                                                                                                                                       | `turnstile_errors` goes to the wide event                                                     |
| **Provider error**                                      | "We couldn't read it right now. This one didn't count. Try again in a minute."                                                                                                                                                                                                                 | Failures caused by us do not count against the visitor                                        |
| **Too large or wrong type**                             | "Use a JPG, PNG, WebP or HEIC photo. PDFs need a free account."                                                                                                                                                                                                                                | Checked in the browser before anything is sent                                                |
| **Offline**                                             | "You're offline. Reconnect to read a receipt."                                                                                                                                                                                                                                                 | Reuse the existing offline pattern                                                            |
| **Tool off** (kill switch, or Turnstile not configured) | Page content stays; the tool area shows the sample receipt and "The free reader is paused. Create a free account to read your own receipts."                                                                                                                                                   | Fail closed: no Turnstile means no public reads                                               |
| **No JavaScript**                                       | `<noscript>` line: "The free reader needs JavaScript."                                                                                                                                                                                                                                         | The rest of the page still works                                                              |
| **No WebGPU**                                           | Not applicable: the photo check uses canvas 2D and the read runs on the server                                                                                                                                                                                                                 | Only relevant if the on-device tier is built (WASM, see section 3)                            |

### Upsell moments

Only three, each beside a working control:

1. **After a successful read**, under the result: a quiet card. "Keep this receipt? A free account saves your
   receipts, searches them, reads up to 20 at once and exports your whole history as one CSV." Button: "Create a
   free account". It does not interrupt the download.
2. **At the visitor's limit** (state above).
3. **After the second CSV download in a session**, the "Read another" line gains: "Doing this often? A free account
   is faster."

Never: a modal before the result, a blurred field, an email gate, a countdown, a fake "x people are using this".

### Copy drafts

- Privacy line under the dropzone: "Your photo goes to our server and our AI provider to be read. We don't keep it."
- "What happens to your photo":
  - "Your browser shrinks the photo and removes camera details such as location."
  - "We send it to an AI model (Claude by Anthropic, or Gemini by Google if Claude is busy) to read it."
  - "We don't save the photo or the result. The provider may keep a copy for a limited time to check for misuse,
    under its own terms."
  - "We count reads per IP address with a one-way hash, kept for two days."
- "Free tool or free account" table rows: Reads (3 a day on this page / 20 a day, 50 a month); Files (one photo at
  a time / photos and PDFs, many at once); Keeps receipts (no / yes, searchable); Export (this receipt as CSV / any
  selection or your whole history as CSV); Review and edit (no / yes); Price (free / free).
- FAQ "How accurate is it?": "It reads the receipt with the same AI models our app uses. It checks that items, tax
  and total add up and tells you when they don't. Check the fields before you file them."

## 5. Abuse and cost

### Cost per read

- Default chain: Claude Haiku 5.5, then Gemini 3.5 Flash-Lite (`docs/architecture/ai.md`). Prices in
  `packages/ai/src/models.ts`: Haiku 5.5 $0.10 input and $0.50 output per million tokens; Flash-Lite $0.30 and $2.50.
- Measured: about $0.0006 a receipt on Haiku and $0.0014 on Flash-Lite (31-receipt bench,
  `packages/bench/results/2026-11-07-real.md`). Extraction v3 added about 30% on Haiku, so plan on **about $0.0008**.
- Worst case per read (fallback to Flash-Lite, one retry): about $0.003.

| Scenario                                            | Reads a day | Cost a month |
| --------------------------------------------------- | ----------- | ------------ |
| Quiet launch                                        | 30          | about $0.70  |
| Pool full every day, Haiku                          | 100         | about $2.40  |
| Pool full every day, all on Flash-Lite with retries | 100         | about $9     |

Cost is not the risk. The risks are provider rate limits, the Free pool and signed-in users being crowded out, and
our site being used as a free extraction API.

### Limits, in the order they are checked

1. **Kill switch** (admin setting; env flag if a setting needs a migration).
2. **Turnstile**, required and fail closed. `checkTurnstile` in `apps/web/lib/turnstile.ts` passes through when
   Turnstile is not configured, so the public route must refuse instead. Check the token **before reading the body**.
3. **Global headroom:** refuse public reads when today's rounds reach 70% of `OCR_DAILY_CAP` (700 of 1,000 in
   production). The fuse stays the fuse; this keeps 300 rounds for signed-in users.
4. **Public pool:** 100 reads a UTC day across all visitors.
5. **Per IP:** 3 a UTC day, and 1 every 10 seconds. Key IPv6 on its /64 prefix. Store only an HMAC of the IP with a
   server secret in the existing rate-limit table (`hitRateLimit`, the same one-way-hash pattern as
   `apps/web/lib/email-limits.ts`). Use the trusted IP headers from `lib/env.ts`.

### Inputs

- Images only: JPEG, PNG, WebP, HEIC (re-encoded to JPEG in the browser). No PDFs, which cost more tokens and are
  more often statements.
- Server cap 1.5 MB (the browser encoder's hard cap) and the existing pixel bound (`packages/ai/src/image-size.ts`).
  Refuse before calling a model.
- One file a request.

### No storage

- Read the image in memory, call the chain, return the result. No R2 write, no `receipts` row, no job.
- Record cost in the ledger: one `ocr_rounds` row with no user and no workspace, a random `receipt_id` (the column
  has no foreign key) and `plan = 'public'`, plus its `ocr_calls`. Then the existing `roundsSince` query counts public
  reads toward `OCR_DAILY_CAP` with no new code, and a `planRoundsSince('public')` gives the pool.
- **This needs a migration:** `ocr_rounds_plan_check` allows only `('free', 'pro')`
  (`apps/web/drizzle/0001_billing.sql`). Widening a CHECK is small, but migrations need the owner's go.
- Public reads use only Anthropic and Google, never Groq or OpenAI, so the privacy text stays simple.

### Other abuse

- **Free extraction API:** the output is our fixed receipt schema, so it is of little use for anything else. Turnstile
  plus 3 a day per IP plus the pool cap the damage.
- **Prompt injection in the image:** the output is schema-constrained structured output; nothing else is returned.
- **Non-receipts and illegal images:** the model returns `bad-image`; we keep nothing; the provider's usage policy
  applies. Watch the `bad-image` share on the operations page.
- **Concurrency:** the pool takes no lock, so it can overshoot by the number of reads in flight. Acceptable at this
  size (same trade-off as the Free pool, STATUS decision 9).
- **Ops:** add "Public reads today: n of 100" and the 70% line to the admin operations page.

### Privacy policy wording (draft)

A new item under "What we collect":

> "Free receipt tool (no account): when you use the free tool at /receipt-to-csv, your photo is sent to Anthropic
> (Claude API), or to Google (Gemini API) if the first can't read it, to extract the receipt's data. We don't store
> the photo or the extracted data; both are discarded once the result is sent to your browser. Each provider handles
> the photo under the terms of its paid API: neither uses it to train its models, and each keeps a copy for a limited
> time only to check for misuse. We keep a usage record of each read (the model, token counts, estimated cost and
> time; no image, no receipt data, no IP address). To limit reads per visitor we keep a one-way hash of your IP
> address for two days. The tool runs a Cloudflare Turnstile check."

Also update the Turnstile bullet to list the free tool, and the PostHog bullet to say tool events use a random
per-visit ID and no account ID (section 6).

## 6. Metrics

### Wide event

One wide event per request, `event: "public.extract"`, `unit: "request"`, built from fields that already exist:
`route`, `status_code`, `duration_ms`, `outcome`, `plan` (`public`), `file.size_bytes`, `file.media_type`,
`file.width`, `file.height`, `ocr.model`, `ocr.calls`, `ocr.fallback`, `ocr.cost_micro_usd`, `ocr.items_count`,
`ocr.failure_kind`, `error.kind` (the limit hit: `ip`, `ip_burst`, `pool`, `global`), `turnstile_errors`,
`timings_ms`. No IP, no IP hash, no receipt content.

New fields (add to `packages/core/src/telemetry/schema.ts` and the PR's field audit):

| Field                   | Kind                     | Source                     | PII? |
| ----------------------- | ------------------------ | -------------------------- | ---- |
| `photo_check.sharpness` | number                   | browser, client-reported   | No   |
| `photo_check.exposure`  | number                   | browser                    | No   |
| `photo_check.outline`   | token (`found`, `none`)  | browser                    | No   |
| `photo_check.warned`    | bool                     | browser                    | No   |
| `photo_check.proceeded` | bool                     | browser ("Read it anyway") | No   |
| `entry`                 | token (`receipt_to_csv`) | sign-up URL parameter      | No   |

The `photo_check` group also goes on `receipt.upload`, so the app and the page share one measure.

### Product events (PostHog, server-sent)

`track()` in `apps/web/lib/telemetry/analytics.ts` needs a user id. Anonymous visitors get a **random per-page-load
UUID** made in the browser and sent in a header. No cookie and no localStorage, so no consent banner change. Send
with `$process_person_profile: false` so PostHog makes no person profiles.

| Event                   | Props                                                                              | Sent from                                                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `public_read`           | `outcome` (`ok`, `needs_review`, `not_receipt`, `failed`), `model`, `photo_warned` | the API route                                                                                                                |
| `public_limit_hit`      | `limit` (`ip`, `pool`, `global`)                                                   | the API route                                                                                                                |
| `public_sample_viewed`  | none                                                                               | a small beacon route                                                                                                         |
| `public_csv_downloaded` | `source` (`read`, `sample`)                                                        | beacon (the CSV is built in the browser)                                                                                     |
| `public_signup_clicked` | `surface` (`result`, `limit`, `repeat`)                                            | beacon                                                                                                                       |
| `signed_up` (existing)  | add `entry`                                                                        | existing sign-up hook; the button links to `/sign-up?from=receipt_to_csv` and the value rides the callback URL through OAuth |

Page views come from Vercel Web Analytics, which already counts public pages.

### Success criteria (first 8 weeks after the page is indexed)

- **Read success:** at least 85% of `public_read` end `ok` or `needs_review`.
- **Value:** at least 40% of successful reads lead to a CSV download.
- **Conversion:** sign-ups with `entry = receipt_to_csv` reach at least 5% of visitors who completed a read.
- **Activation:** at least 50% of those sign-ups upload a receipt in the app within 7 days.
- **Cost and safety:** public spend under $10 a month; the 70% headroom line never trips; Turnstile failures under
  10% of attempts.
- **Photo check:** reads that were warned and sent anyway fail at least twice as often as unwarned ones (otherwise
  the thresholds are wrong).

### Kill criterion

After 8 weeks indexed, or 500 public reads, whichever comes first: if attributed sign-ups are under 2% of completed
reads **and** under 10 in total, turn the server read off and keep the page with the sample receipt and the sign-up
button. Also turn it off at once if abuse pushes public spend over $30 in a month or trips the 70% line on three days
in one week.

## 7. Phasing

| Step | What                                                                                                                                                                                                                                                                                                                                                                                | Size            | Depends on                              |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | --------------------------------------- |
| 0    | **Measure.** Run sharpness and exposure over the bench fixtures and the private real set; pick warning thresholds with a false-warning rate on good receipts (faded thermal paper especially). `bench:ocr --dry-run` for the public model pair                                                                                                                                      | XS (half a day) | nothing                                 |
| 1    | **Photo check in the app.** `sharpness()` and `exposure()` in `packages/vision` (pure, tested), called next to `detectQuad` in `apps/web/lib/capture/`; warning in the capture review step; `photo_check` group on `receipt.upload`                                                                                                                                                 | S (1 to 2 days) | 0                                       |
| 2    | **Public tool MVP.** Page and content, `POST /api/public/extract`, core service for anonymous extraction, the `plan = 'public'` migration, limits and kill switch, Turnstile fail-closed, result and all states, client-side CSV, sample receipt, privacy policy text, sitemap, wide event and product events, ops counter, screenshots at 390 and 1440 px in both themes, e2e spec | M (4 to 6 days) | 1 for the photo check; the migration go |
| 3    | **Funnel wiring.** Landing hero button, `signed_up.entry`, links from use-case pages and `llms.txt`, a PostHog funnel                                                                                                                                                                                                                                                               | S (1 day)       | 2                                       |
| 4    | **Review at 4 weeks.** Read the metrics; tune limits and copy                                                                                                                                                                                                                                                                                                                       | XS              | 3                                       |
| 5    | **Only if step 4 is good:** sibling long-tail pages (`{currency}-receipt-to-csv`, country VAT pages) that reuse the tool, each with a real sample                                                                                                                                                                                                                                   | M               | 4                                       |
| 6    | **Only if wanted:** the one-day SumoOCR tiny spike from the earlier note. Ship nothing from it unless its numbers are good                                                                                                                                                                                                                                                          | XS (1 day)      | none                                    |

## 8. Owner decisions (recommended default first)

1. **On-device OCR tier:** not now; revisit only after the spike (step 6). Alternative: a "Private mode" tab built to
   the spec in section 3 (adds M).
2. **URL:** `/receipt-to-csv`. Alternative: `/receipt-to-excel` (only honest once XLSX ships).
3. **Per-IP limit:** 3 a UTC day, 1 every 10 seconds.
4. **Public pool:** 100 a day, and stop public reads at 70% of `OCR_DAILY_CAP`.
5. **Migration** to allow `plan = 'public'` in `ocr_rounds`: yes, so public spend is in the ledger and counts toward
   the fuse. Alternative without a migration: count in the rate-limit table only (public reads then do not count
   toward `OCR_DAILY_CAP`; not recommended).
6. **Models for public reads:** Haiku 5.5, then Flash-Lite. Never Groq or OpenAI.
7. **Do failed reads count?** Non-receipts count; our own or provider errors don't.
8. **File types:** images only, no PDFs.
9. **Anonymous product events** in PostHog with a per-page-load random id and no cookie: yes. Needs the privacy-policy
   line.
10. **Carry the result into the new account:** no. After sign-up, prompt to upload the receipt again. Anonymous data
    never enters a workspace.
11. **Attribution line inside the CSV:** no. It breaks imports. The file name is `receipt-YYYY-MM-DD.csv`.
12. **Landing hero:** add "Try it on a receipt" as the second button.
13. **Kill switch location:** an admin setting (Admin → Settings), with an env flag as the fallback if a setting would
    need a migration.
14. **Success and kill numbers:** as in section 6.

## Sources

Competitors and search:

- https://www.veryfi.com/ocr-tools/receipt-scanner
- https://docsumo.com/free-tool/online-ocr-scanner
- https://developers.llamaindex.ai/llamaparse/general/pricing/
- https://www.llamaindex.ai/signup
- https://www.capterra.com/p/163510/Taggun/
- https://mindee.com/product/receipt-ocr-api
- https://docs.mindee.com/use-cases/extraction-models/receipt
- https://nanonets.com/ocr-api/receipt-ocr
- https://www.klippa.com/en/ocr/financial-documents/receipts
- https://dext.com/en/business/product/receipts-scanner-tracker-app
- https://help.expensify.com/articles/new-expensify/getting-started/Free-Features-in-Expensify
- https://pricingsaas.com/companies/expensify/diffs/2026W35
- https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/quickstarts/get-started-studio
- https://cloud.google.com/document-ai
- https://www.get.pelcro.com/tools/receipt-scanner
- https://www.formx.ai/tools/shopping-mall-receipt-converter/
- https://cleantably.pages.dev/blog/receipt-to-excel
- https://wavespeed.ai/free-tools/receipt-scanner
- https://products.aspose.app/ocr/scan-receipt
- https://alternativeto.net/software/ocreceipts/about/
- https://stubtocsv.pages.dev/blog/receipt-to-csv-expense-tracking
- https://wildandfreetools.com/blog/receipt-scanner-private-no-upload-secure/
- https://www.producthunt.com/products/receipts-to-csv
- https://parseur.com/convert/ocr/to-csv
- https://www.lido.app/documents/receipt-to-excel

Repo: `docs/research/2026-12-04-tiny-ocr-models-playground.md`, `docs/research/README.md`, `docs/status.md`,
`docs/archive/reviews/2026-07-ceo-review.md`, `docs/archive/reviews/2026-11-06-market.md`, `docs/archive/reviews/2026-11-07-two-tier-ocr.md`,
`docs/product-standards.md`, `docs/architecture/ai.md`, `docs/decisions.md`, `apps/web/components/landing-page.tsx`,
`apps/web/app/privacy/page.tsx`, `apps/web/app/sitemap.ts`, `apps/web/lib/csp.ts`, `apps/web/lib/turnstile.ts`,
`apps/web/lib/email-limits.ts`, `apps/web/lib/telemetry/analytics.ts`, `packages/core/src/quota.ts`,
`packages/core/src/usage.ts`, `packages/core/src/upload-limits.ts`, `packages/core/src/telemetry/schema.ts`,
`packages/ai/src/models.ts`, `packages/db/src/index.ts`, `apps/web/drizzle/0001_billing.sql`,
`packages/bench/results/2026-11-07-real.md`.
