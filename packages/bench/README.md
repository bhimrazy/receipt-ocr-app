# Benchmarks

## OCR accuracy, latency and cost

```bash
GOOGLE_GENERATIVE_AI_API_KEY=... bun run bench:ocr [--models google:gemini-3.8-flash] [--only npr-lakh,idr-dot] [--concurrency 2]
ANTHROPIC_API_KEY=... bun run bench:ocr --models anthropic:claude-haiku-5-5,anthropic:claude-sonnet-5-5,anthropic:claude-opus-5-5
GROQ_API_KEY=... bun run bench:ocr --models groq:qwen/qwen3.8-27b --concurrency 1
OPENAI_API_KEY=... bun run bench:ocr --models openai:gpt-6-luna,openai:gpt-6.1-terra
bun run bench:ocr --models openai:gpt-6-luna --effort none,low,medium   # one row per level: model@level
bun run bench:ocr --dry-run --models anthropic:claude-haiku-5-5,anthropic:claude-sonnet-5-5   # cost estimate, no calls
# (a dry run costs reasoning at a fixed 1,000 tokens, whatever --effort says)
# Another fixture set, and a resolution sweep: every model runs once per prep mode.
bun run bench:ocr --fixtures ~/receipt-ocr-real-receipts/nepal --prep none,app,long:1568,long:2400,short:1000 --dry-run
# A/B of the extraction prompt (default: the app's PROMPT_VERSION).
bun run bench:ocr --prompt v1 --models anthropic:claude-haiku-5-5 --prep app --concurrency 1
# v4-short (v3 in fewer words) and v4-nepal (v3 plus South Asian bill context) are experiments: one run per version.
bun run bench:ocr --prompt v4-short --set tune --models anthropic:claude-haiku-5-5 --prep app --dry-run
```

Real provider calls, billed to the keys. `--models` takes any id in `OCR_MODELS`; a missing key for a chosen provider
exits with a message. `--dry-run` needs no key and prints an estimate from the fixture sizes (assumptions in
`printEstimate`, deliberately generous), so spend can be approved before a run. Fixtures without a `.json` (the load
test's receipt) are skipped.

- **Tune and holdout.** `--set tune|holdout` (default `all`) keeps one side of the frozen split in
  [`split.ts`](split.ts): `cord-000033`, `cord-000750` and `hk-seafood-bill-2026` are holdout, every other fixture is
  tune, and a new fixture is tune until it is added to the list on purpose. The set name goes into the result file
  names. **Never read holdout misses (the per-run `got`, the raw JSON, a failing field) while editing the prompt or
  field definitions**; use holdout only to report a number after a change. The current prompt was written looking at
  every fixture, so the holdout is clean only for changes made from now on. At 3 receipts a field's interval is wide;
  the table says so.
- **Reading the numbers.** Field columns are accuracy over **all** runs: a failed call counts as wrong on every
  field the key scores. The detail table per model gives n, a 95% Wilson interval, the old "of successful" figure,
  and **made up** (the key has no value, null or zero, and the model gave one) and **dropped** (the key has a value
  and the model gave none) counts, over successful runs. A wrong value is neither. Items F1 is a mean of fractions, so
  its interval treats the sum as successes and is approximate. A key of `null` is scored, so a merchant invented on a
  receipt that prints none now fails.
- Fixtures: `<dir>/<id>.{png,jpg,jpeg,webp,pdf}` plus `<id>.json` ground truth (same fields as the extraction; omit
  a field to skip it; `category` and `merchant` may list several acceptable values; `receiptDate` is the AD day the app
  should store, never a Bikram Sambat date; `receiptDateCalendar`, `invoiceNumber`, `merchantTaxId`, `discount`,
  `serviceCharge` and `reviewReasons` are optional keys for the v3 fields). `_meta` and `_notes` aren't scored;
  `_meta.uploadDay` fixes the upload day the date is resolved against (default: the run day), and
  `_meta.printedDates` lists the dates as printed, which a test uses to check the key against a perfect reading. `--fixtures <dir>` picks the
  set (default `packages/bench/fixtures`; relative paths resolve from `packages/bench`); its folder name goes into the result file names, so sets don't overwrite each other.
- **Real receipts are private and never committed.** The owner's set lives outside the repo
  (`~/receipt-ocr-real-receipts/`; some show customer names). Point `--fixtures` at it; don't copy it in.
  `packages/bench/fixtures-local/` is gitignored as a safety net. Raw results for a private set hold its extracted text and
  stay local (gitignored); summaries hold only scores and sizes. The six starters are synthetic, from `bun run bench:fixtures`: NPR lakh grouping, KWD three decimals, EUR comma
  decimals, IDR dot thousands, a tip, a 34-line receipt. Eight synthetic Nepal bills (`npr-*`, invented merchants and
  `9990000xx` PANs) cover extraction v3: BS only, AD only, AD and Miti agreeing and conflicting, an unmarked
  ambiguous DMY/MDY date, a PAN beside the bill, table and KOT numbers, service charge plus VAT with a fiscal-year
  bill number, and a discount with a rounded total. `bun run bench:fixtures <id>...` renders only those ids. The
  renderer has no Devanagari font, so they are Latin script only. Add real, PII-free receipts the same way (faded
  thermal, skewed phone shots, handwritten totals).
- Scoring (`score.ts`, unit-tested) is on what the app stores: `storedPrediction` runs the reply through core's
  `storedExtraction`, so the date is the resolved day, not the model's own reading. Exact currency, date and
  calendar; bill number and tax id equal after dropping spacing and punctuation (null must match null); review
  reasons as a set; category against the app's canonical list (a fixture may
  list several acceptable ones, and legacy labels are normalised with `parseCategory`; a test checks every fixture); total/tax/subtotal/tip/discount/serviceCharge within 0.01 (a missing
  tip equals zero); merchant by edit similarity >= 0.8 after NFC, lower case and dropping everything but letters, marks
  and digits (marks are kept: Devanagari vowel signs are marks); items F1 (name similarity >= 0.7 and the
  same total price).
- Output: `results/<date>[-<set>]-prompt-<version>.md` (summary, commit it) and
  `results/<date>[-<set>]-prompt-<version>-<model>-<prep>.json` (raw, gitignored, with the prompt version and each
  run's extraction so misses can be inspected). Latency is
  p50/p95 of successful calls, `cold` the first one to finish.
- Cost: the usage `extractReceipt` returns (or a failed call's `OcrCallError.usage`), priced with `costOf` from the
  model registry's effective-dated table in `packages/ai/src/models.ts`, the same prices the app stores per call.
  `n/a` when no call reported usage.
- **Prep** (`--prep`, comma-separated, default `none`; [`prep.ts`](prep.ts), unit-tested). Images are prepared in
  memory; sources are only read. PDFs are always sent as is, as in the app (`prepApplied: false`).
  - `none`: the file as is.
  - `app`: the app's own shrinking from [`apps/web/lib/upload-prep.ts`](../../apps/web/lib/upload-prep.ts) (`planSize`:
    ~3 MP budget, short edge kept at 1000 px or more, long edge at most 6000 px; `encodeToTarget`: ~500 KB target,
    quality steps 0.85 / 0.72 / 0.6, then scaling), with sharp 0.35 in place of the browser canvas. Differences from a
    browser: sharp resamples with Lanczos-3 where Chrome's canvas uses Skia's high-quality smoothing, and libvips'
    libjpeg-turbo at the same quality numbers gives slightly different bytes than the browser's encoder, so the size
    loop can stop one step earlier or later. Orientation (EXIF), the white background and stripped metadata match.
    Not modelled: browsers that can't decode a file (HEIC outside Safari) or fail to encode send the original.
  - `long:<px>`: longest edge at most px. `short:<px>[/<maxLong>]`: shortest edge brought down to px with the
    longest edge capped (default 6000), which keeps tall receipts readable where a long-edge cap alone would not.
    Both never upscale and re-encode as JPEG quality 85 with sharp.
  - Image steps go before the sizing, joined with `+` in this order: `crop-hand` or `crop-detect`, then `upright`,
    then `enhance` or `enhance-strong` (e.g. `crop-hand+upright+enhance+long:1200`).
    - `crop-hand` straightens to hand-placed corners (`warpQuad` from `packages/vision`, each side out by 0.5% of the
      long edge). `crop-detect` straightens to the app's `detectQuad` outline (found on a ~256 px copy, as in the
      app) when its level is `suggest` or `apply`, and sends the photo whole otherwise.
    - `upright` turns the photo by the labelled quarter turn; after `crop-hand` it is a no-op, as the corners start
      at the text's top left.
    - `enhance` is greyscale, CLAHE (tiles 1/8 of the long edge, slope cap 3) and a light unsharp mask, applied after
      resizing; `enhance-strong` adds a full-range stretch and slope cap 5.
    - Hand labels come from `--labels <file.json>` (`{ "<id>": { "corners": { "tl", "tr", "br", "bl" }, "rotation" } }`,
      corners normalised, rotation the clockwise turn to upright), else from each truth's `_meta`. A photo without
      a label goes uncropped or unturned, and the raw results say so.
  - Each run records the prep, what each step did (`prepSteps`), bytes, media type and pixel size sent, input tokens,
    latency and field scores; the summary has one row per model x prep and how often each crop step cropped. The dry
    run adds the Claude image tokens per variant (ceil(w/28) x ceil(h/28)), to read accuracy against cost.
- **OCR hint** (`--ocr-hint`). Runs the on-device OCR (`packages/ocr-local`, SumoOCR tiny, free) on each prepared
  image and sends its lines right after the image, wrapped as untrusted text (`ocrText` in `extractReceipt`; unset,
  the request is unchanged). Rows read `<prep>+ocr-hint`. Check first with
  `bun packages/bench/hint-check.ts --fixtures <dir>[,<dir>] --prep app[,...] [--labels f.json] [--out f.md]`, which
  scores how well that OCR reads each bill number; a hint that reads worse than the model is likely to mislead it.
- **Reading resolution results.** Claude Haiku, Sonnet and Opus 5.5 are on Anthropic's high-resolution tier ("Claude
  4.7 and later"): an image whose long edge is over **2576 px** or whose cost would exceed **4784 visual tokens** is
  downscaled by the API, and an image costs ceil(w/28) x ceil(h/28) tokens. Older models are on the standard tier,
  1568 px and 1568 tokens ([vision docs](https://platform.claude.com/docs/en/build-with-claude/vision), checked
  2026-11-07). So above ~2576 px Claude sees the same pixels and only the bytes differ. Gemini 3 spends a fixed
  token budget per image set by `media_resolution`: 1120 by default (280 low, 560 medium, 1120 high, 2240
  ultra-high; [media resolution](https://ai.google.dev/gemini-api/docs/media-resolution), checked 2026-11-07); that
  page doesn't describe tiling. For Gemini, more pixels change accuracy but not input tokens.
- **Category scores before this fix are invalid for every model**, including the first Claude run
  (`results/2026-11-07.md`, 0%): the fixtures used pre-`0004` labels (Restaurant, Grocery, Shopping) that the
  extraction schema can never produce. Every other column of that run stands.
- The only call into `packages/ai` is `extract()` in `ocr.ts`; change that one function if the export is renamed.

## Receipt-to-CSV field guesses

```bash
bun packages/bench/guess.ts [--verbose]
```

Scores `apps/web/lib/receipt-to-csv/guess.ts` (merchant, date, total, tax, and the currency code when one is printed)
on recorded on-device OCR lines in `ocr-lines/` against each fixture's ground truth, with `today` pinned. Per field:
**value** (a guess, and it is right), **abstained** (nothing guessed and nothing was right to guess: no tax printed, a
Bikram Sambat-only date), **wrong**, **missed** (nothing guessed, something to find) and not scored (the fixture has
no truth for it). The goal is few wrong, not few missed. A date printed only in Bikram Sambat must come out empty.

Three sets are reported apart:

- **The 23 fixtures the rules were tuned on** (14 synthetic, 9 real). The rules were written and adjusted while
  looking at these, so their numbers flatter the rules. 14 of the 23 are clean renders.
- **The synthetic recordings with rotated coordinates**, by -5, -3, 3 and 5 degrees. The lines are the same OCR output
  with their boxes turned, not tilted photos read again by OCR, so this tests the row matching and not the OCR.
- **Hand-made regression cases** (`guess-cases.ts`): fragments, labels that are not totals, a weaker label printing
  more, dates that are not dates. Each came from a review finding and the rules were fixed against it, so this is a
  regression set and not a holdout. It is small and made by the same hand that wrote the rules; run the owner's private
  set before launch.

The lines are the output of `packages/ocr-local/bench/run.ts --out` on the on-device OCR branch (SumoOCR tiny) over
the committed fixtures; `synthetic.json` is our own renders and `real.json` the public `fixtures-real` images.
Record them again when the OCR model changes.

## Receipt segmenter

```bash
bun run bench:segment
bun packages/bench/segment.ts --verbose
```

Scores `segmentReceipt` from `packages/vision` on the same recorded lines. Each fixture has three hand-labelled cuts on
a line's centre y (`segment-labels.ts`: header above `items`, then items, totals and footer); the bench reports lines
in the right block per fixture and per block, and the item rows against each fixture's `items`: matched on the line
total alone (price F1) and on the line total plus a name similarity of 0.7 (name + price F1; an item with no printed
price matches a free item). `--verbose` prints the wrong lines and the items found. The synthetic fixtures are also
scored with their coordinates rotated by -5, -3, 3 and 5 degrees. The segmenter was tuned on these fixtures, so
neither set is a holdout.

## Image shrinker

```bash
bun run bench:encode
```

Runs `apps/web/lib/upload-prep.ts` in headless Chromium over the fixture PNGs and synthetic noisy photos (a 12 MP
photo, tall 1:4 and 1:6 receipts) and prints dimensions, bytes, final quality and encode attempts. No model calls.

## Lighthouse (public pages)

```bash
bun run bench:lighthouse --base https://receipt-ocr.bhimraj.com.np / /pricing /sign-in   # mobile and desktop, median of 3
bun run bench:lighthouse --base http://localhost:3004 --runs 5 --only mobile --out /tmp/lh /
```

Prints a Markdown table of the four category scores and the load metrics, then the audits that cost points. `--out`
keeps every run's JSON report (open one at <https://googlechrome.github.io/lighthouse/viewer/>). It drives the
installed Chrome with a temporary profile; `CHROME_PATH` picks another build. It is a real page visit, so runs against
production count in its page analytics.

Reading the numbers: the load metrics are simulated (slow 4G on mobile), but from the server and CDN timings each run
measures, so compare builds only from the same machine and network. A perf difference inside the printed range is noise.
SEO reads 63 to 66 wherever a page is noindex on purpose: sign-in and sign-up everywhere, and every page on localhost
and previews. Headless browsers also get a visible Turnstile challenge on production's sign-in and sign-up, which most
visitors never see.

## Load test (small server)

Proves what one small server holds: the production image (`docker/Dockerfile.prod`, Bun) limited to **1 vCPU and
1 GB**, Postgres limited to 1 vCPU / 512 MB, and `OCR_PROVIDER=fixture` with `FIXTURE_LATENCY_MS=3000` so the model
takes about as long as a real call without costing anything. k6 runs from the official `grafana/k6` image, pinned by
digest, on the compose network. Nothing to install but Docker and Bun.

```bash
scripts/load.sh                 # smoke + load + spike, about 6 minutes after the build
scripts/load.sh capacity        # step the rate up to find the breaking point, about 25 minutes
scripts/load.sh soak            # 30 minutes at the load rate (SOAK_DURATION=2h for longer)
scripts/load.sh smoke load      # any combination
APP_CPUS=2 APP_MEM=2g scripts/load.sh capacity   # try a bigger box
```

Output: `packages/bench/results/load-<date>.md` (commit this), `.json` (everything, gitignored) and a `load-<date>/` folder with
the raw k6 summaries and logs, the container samples and the app's logs. The exit status is non-zero when a smoke, load, spike or soak threshold
is crossed. `capacity` always exits 0 (it is meant to find the failing step) and the report names the highest passing rate. In CI: Actions, "Load test", Run workflow (inputs: scenarios, app CPUs, app memory); by hand only, because a scheduled
run on a shared 2-vCPU runner fails on noise more often than on regressions. It needs no secrets, writes
`packages/bench/results/latest.md` (gitignored) and uploads that report as an artifact plus a job summary.

| Piece                                     | What it does                                                                                                          |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `docker-compose.load.yml`                 | Overlay with the CPU/memory limits, `pg_stat_statements`, fixture provider and its latency                            |
| `packages/bench/load/seed.js`, `seed.sql` | Creates `USERS` (50) accounts, raises plan limits so quota doesn't dominate, seeds `RECEIPTS` (200, under 10000) each |
| `packages/bench/load/load.js`             | The scenarios and thresholds. Signs every user in once (`setup`) and holds the sessions                               |
| `packages/bench/load/report.mjs`          | Joins k6 summaries, `docker stats` samples, Postgres connections and the app's wide events into the report            |

Each simulated user has its own `x-forwarded-for` (the stack sets `TRUSTED_IP_HEADERS=x-forwarded-for`), so the per-IP
sign-in and sign-up limits see many clients. Static assets are not requested: on Vercel they come from the CDN.

**Scenarios** (`SCENARIO` in k6; all arrival-rate based, so a slow server shows up as latency and dropped iterations
instead of k6 politely slowing down):

- `smoke`: one pass over every route and one upload; the gate that the stack works.
- `reads`: browsing mix at `RATE_READS`/s: landing 8%, `/app` 17%, history 15% + filtered 10% + page 2 5%, receipt
  detail 30%, CSV export 5%, receipt status poll 10%.
- `uploads`: `RATE_UPLOADS`/s, 70% JPEG (84 KB) and 30% PDF, sent as the browser does (`mode=queued`), then polled
  every second until the receipt completes. `UPLOAD_MODE=instant` holds the connection through the model call.
- `load`: reads at 20/s and uploads at 2/s together.
- `spike`: the load rates for 20 s, 5x for 40 s, back to the load rates for 70 s.
- `soak`: the load rates for `SOAK_DURATION`; watch memory (`app mem`) and DB connections drift.
- `capacity` (a `load.sh` mode): `reads` then `uploads` at rising rates, 40 s each; a failing step is retried once, the
  ramp stops at the second failure. The highest passing rate is the capacity.

**Thresholds** (the SLOs, k6 `thresholds` in `load.js`; first measured run: page p95 about 25 ms and api p95 about
12 ms at the load rates, so these leave room for noise but catch real regressions):

| SLO                                                       | Threshold                           |
| --------------------------------------------------------- | ----------------------------------- |
| Page loads (landing, `/app`, history, detail), p95        | under 500 ms                        |
| API reads (CSV export, receipt status), p95               | under 300 ms                        |
| Failed requests, checks                                   | under 1%, over 99%                  |
| Upload accepted (`POST /api/receipts`), p95               | under 1 s                           |
| Upload to completed receipt, p95                          | under model latency + 3 s           |
| Uploads answered with 5xx, uploads never completing       | 0, 0                                |
| Dropped iterations (server too slow to take the arrivals) | 0                                   |
| Spike: pages and API p95, upload to completed p95, 5xx    | under 1.5 s, under latency + 6 s, 0 |

**Results** (2026-11-06, after the job queue landed; Docker Desktop, an 8-CPU / 3.6 GiB Docker VM on a 10-core Mac;
host load 2 to 3 during the runs; full tables in [`results/load-2026-11-06.md`](results/load-2026-11-06.md)). The
ladder was short this time (reads 40 to 200, uploads 12 to 80).

| On 1 vCPU / 1 GB, 3 s model           | Held every SLO           | First failing step | What ran out                                                                         |
| ------------------------------------- | ------------------------ | ------------------ | ------------------------------------------------------------------------------------ |
| Reads (pages + API)                   | the 200/s step held      | not reached        | App CPU at 80% avg, page p95 448 ms: next to the 500 ms limit                        |
| Uploads (queued, with status polling) | 12 uploads/s (48 failed) | 48/s               | Postgres CPU 87%; the quota count query is the top statement, jobs queries come next |

- Before the job queue and the merged hot-path trims the same ladder held 160 reads/s (200 failed) and 64 uploads/s
  (80 failed). Reads improved; uploads got more expensive: at 48/s upload-to-completed p95 was 17 s and 152 iterations
  were dropped, and 24 and 36/s were not measured in this run, so the new upload ceiling lies between 12 and 48/s.
- Uploads still complete through the queue (upload to completed p95 4.0 s at 12/s with a 3 s model).
- At the load rates (20 reads/s, 2 uploads/s) p95 is 24 ms for pages, 13 ms for API reads and 30 ms to accept an
  upload. The app uses about 25% of its CPU and 430 MiB.
- Spike (5x for 40 s, 100 reads/s and 10 uploads/s): no errors, page p95 19 ms.
- Past the limit the server degrades by queueing, not by failing (0 errors and 0 5xx), with memory up to 800 MiB of
  the 1 GB limit and no OOM kill in earlier runs.
- Postgres connections: 10 at most during reads and 5 during uploads, against a pool max of 5.
- The first run after boot is slower (route compilation, JIT), so `load.sh` warms up for about 35 s before measuring.

Reading the report: "DB conns" is `pg_stat_activity` (total, and active at the busiest sample); the app's pool max is
`DATABASE_POOL_MAX` (5). "App CPU" is `docker stats`, where 100% is the whole 1 vCPU limit. The wide-event table is
the app's own `duration_ms` per request, so it excludes network and queueing before the request is read. Pages don't
emit wide events yet, only API routes do.

Caveats: k6, the app, Postgres and RustFS share one Docker host, so a busy laptop (or a 2-vCPU CI runner) lowers the
numbers; the report prints the host load average per run. A failed run on a loaded host is worth repeating before
believing it. The fixture model costs a timer, not CPU or tokens, so real extractions will use somewhat more memory and
socket time than measured here. Postgres runs locally, so round trips cost microseconds; with Supabase in another
region every one of the 10-12 sequential round trips per upload ([CTO review](../../docs/archive/reviews/2026-11-06-cto.md))
adds its network latency.

How the benchmark and tooling fit the rest of the repo: [docs/architecture/tooling.md](../../docs/architecture/tooling.md).
