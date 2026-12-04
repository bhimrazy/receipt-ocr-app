# Second opinion: `/receipt-to-csv` design spec

2026-12-04. Principal-engineer and product read of `receipt-to-csv-spec.md`. Read-only: nothing in the repo was
changed. Checked against `origin/feat/ocr-local-spike` (draft PR #320) and `main`.

## Verdict

The design is good and honest. Build it, but not all of it. The spec is about twice the size v1 needs, it never
mentions the owner's flag, and four of its factual claims do not hold in the repo today (listed in section 4). The
weakest part is not the UI: it is the unmeasured field guess, on a page whose title promises a CSV.

Blockers to fix in the spec before the build starts:

1. **No flag.** The spec says "indexed, in `sitemap.ts`, in `llms.txt`", plus a hero button, footer link and landing
   FAQ. The owner rule is hidden in production until the phone test. One flag must gate the route (404), sitemap,
   `llms.txt`, hero button, footer link and landing FAQ. Copy `harnessEnabled` in
   `apps/web/lib/ocr-local/harness-enabled.ts` (#320) as the pattern.
2. **Sign-up attribution does not exist.** Section 17 says the sign-up flow "records `entry` on `signed_up`".
   `apps/web/app/sign-up/page.tsx` reads only `redirect` and `error`, and `signed_up` in
   `apps/web/lib/telemetry/analytics.ts` has only `method` and `standalone`. With D5 as recommended, this is the page's
   only measurement, so it has to be built (and has to survive the Google and GitHub OAuth round trip).
3. **The 20 s first-run timeout kills slow downloads.** `createLocalOcr` (`apps/web/lib/ocr-local/client.ts`) ends
   the worker 20 s after `init` is sent, download included. The spec's "This is taking a while. You can wait" state
   cannot exist: at 3G speeds 4.7 MB takes longer than 20 s and the visitor gets "Reading took too long". The timeout
   must restart on each progress message.
4. **BS dates.** The date rule accepts `yyyy-mm-dd`. A Nepali bill printed in Latin digits with `2081/04/09` (fixture
   `npr-bs-only`) would be exported as a Gregorian date in 2081. Reject years after the current one, and leave the
   field empty.

---

## 1. Scope

Yes, v1 is too big. The cost is in the interactive states and the screenshot matrix (section 14 asks for 12 states at
3 sizes, about 40 images), not in the static sections. Keep the static content; cut interaction.

### Smallest v1 that still meets the quality bar

**Tool states (8, down from 14):**

| Keep                | How                                                                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Idle                | Touch and fine-pointer variants, drop zone, sample button, privacy line, size line                                                                                                      |
| Sample              | Real reader on a bundled image (D1)                                                                                                                                                     |
| Photo-check warning | As specified; it is all reuse                                                                                                                                                           |
| Preparing           | Determinate bar in percent only (see section 3), "Cancel"                                                                                                                               |
| Reading             | Scan line, one slow-read line after 3 s, "Cancel"                                                                                                                                       |
| Result              | Photo with boxes, four fields with source lines, text, one account card. One warning alert for low confidence                                                                           |
| Nothing read        | One state, one copy, that always carries the Latin-only sentence and the account line                                                                                                   |
| Cannot run          | Unsupported browser and every error, with three error copies: could not download (includes integrity), could not open this photo, could not read on this device (oom, timeout, runtime) |

`<noscript>` and the error boundary are one line each of existing pattern; keep them, but they are not design states.

**Result, v1:**

- Photo with the box overlay and the "Show boxes" switch. Field source line highlights its box. This is the trust
  feature; keep it whole.
- Four editable fields. Label rule only (see D4). Date ambiguity note stays.
- "Download CSV" and "Copy text", placed between the fields and the text, as section 6.1 already orders them.
- Text as a plain, selectable `<ol>`.
- One account card.

**Page, v1:** intro, tool, comparison (only rows we can prove), privacy section, FAQ, closing band, model credit.
`WebApplication` and `FAQPage` JSON-LD stay only because `jsonLdScript` and the FAQ pattern already exist
(`lib/seo.ts`, `lib/home-faqs.ts`); expect no ranking effect from them.

### v1.1 list

| Cut from v1                                                                                | Why                                                                                                                                |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| "Download all lines (.csv)"                                                                | A `line,text,confidence` file serves nobody that "Copy text" does not. Two CSVs also blur which one is "the CSV"                   |
| Sticky bottom action bar                                                                   | Not needed once actions sit under the fields. It brings the iOS keyboard, safe-area and `scroll-padding` problems with it          |
| Line rows as buttons, roving tab index, pinned highlight                                   | Makes text unselectable on phones and turns 40 lines into 1,760 px of 44 px rows                                                   |
| `FullSizeView` zoom with boxes                                                             | Needs changes to the capture component. "Show full photo" is enough                                                                |
| Offline chip and the cold-offline alert                                                    | Keep the Network-tab check in the privacy section. Add the offline instruction and chip after both phones pass it (section 4, iOS) |
| Save-Data confirm (D7)                                                                     | Chromium on Android only; the size is already stated before the tap                                                                |
| Non-Latin detection heuristic                                                              | Unvalidated ("5 boxes, all under the floor"). The single "nothing read" copy covers it                                             |
| Unsupported-browser screenshot (light and dark assets)                                     | Text and "Start free" are enough                                                                                                   |
| Per-field "Undo", "Edited" state                                                           | Retyping is fine for four fields                                                                                                   |
| Fallback total ("largest amount near the bottom"), summed tax lines                        | Wrong more often than empty; see section 4                                                                                         |
| Paste, small-photo note, long-receipt note, warm "Reader ready" line, staggered box reveal | Polish                                                                                                                             |
| Tips section, tool-specific OG image                                                       | Static, cheap, but not needed to launch                                                                                            |
| All `rtc_*` events                                                                         | D5                                                                                                                                 |
| `AbortSignal` in the fetches                                                               | Not needed at all: `dispose()` terminates the worker, which ends its fetches                                                       |

Screenshots for the PR: idle, preparing, result, low confidence, nothing read, error; each at 390 light, 390 dark and
1440 dark. 18 images, not 40.

---

## 2. Decisions D1 to D10

| #                       | Verdict                                               | Reason                                                                                                                                                                                               |
| ----------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1 Sample               | Agree                                                 | Real reader on a photo of our own printed synthetic receipt. Pin its four guesses in an e2e test: a wrong guess on our own sample is the worst demo, and the test doubles as the pipeline smoke test |
| D2 Hero button          | Agree                                                 | Replace "See how it works". It must sit behind the same flag as the page                                                                                                                             |
| D3 No crop screen       | Agree, with a condition                               | See below                                                                                                                                                                                            |
| D4 Four fields          | Agree, narrower                                       | Label-matched guesses only. No fallback rule: "Not found" is honest, a wrong total in an input box is not                                                                                            |
| D5 Telemetry            | Agree: no tool events in v1                           | See below                                                                                                                                                                                            |
| D6 Offline after reload | Agree                                                 | No service-worker work on a marketing page before it has traffic                                                                                                                                     |
| D7 Save-Data confirm    | Agree with the rule, defer to v1.1                    | Reaches few visitors; the size line already informs before the tap                                                                                                                                   |
| D8 Size claim           | Agree with the gate, disagree with the mechanism      | See below                                                                                                                                                                                            |
| D9 CSV BOM              | Agree for this page; decide the app export separately | See below                                                                                                                                                                                            |
| D10 Devanagari toggle   | Agree, later                                          | Also remove "yet" from FAQ 4: it promises a feature (product standards)                                                                                                                              |

### D3: no crop screen

Agree that v1 has no crop UI. The risk is the other half of the decision: auto-straighten. In the capture flow the
user sees the quad and can fix it. Here a wrong quad silently crops the total off, and the visitor blames the reader.
Ship auto-straighten only if both hold: the bench shows it does not lower key-token recall on the 9 real photos, and
the result has a one-tap "Read the whole photo" that re-reads. If either is missing, v1 reads the whole photo.

### D5: telemetry against "never call our API"

The recommendation is right. A `sendBeacon` to our own endpoint breaks the rule's letter, adds a public unauthenticated
write endpoint (the abuse surface the owner's decision just removed), and puts a request to our server in the
Network tab that the page tells visitors to open. Do not take the exception.

What the spec misses about the consequences:

- **The plan's success metric becomes uncomputable.** Plan decision 7 is "5% of completed reads lead to a sign-up".
  With no events there is no count of completed reads. Restate it per page visit (sign-ups with
  `from=receipt_to_csv` over visits to the page), and let the owner set the number.
- **Attribution must be built** (blocker 2). It runs on our server at sign-up, after the visitor has left the
  signed-out page, so it is inside the rule. A new `entry` field needs the schema and field-audit entry AGENTS.md
  asks for.
- **Page visits are not counted yet either.** `ANALYTICS_PATH_LIST` in `apps/web/lib/consent/config.ts` does not
  include `/receipt-to-csv`, and `/privacy` and `/cookies` name the counted pages in prose. Add the path and update
  both pages in the same PR.
- **`privacy_4` is wrong as written even without events.** "We count page visits without cookies" is false for a
  visitor who accepted analytics cookies: Google Analytics runs on listed public pages. Say "We count page visits.
  Never the photo, its text or any amount." and link the cookie page.
- **Guess quality** then has to be measured on the bench, not in the field (section 4).

### D8: size claim

Agree: launch only after plan gate 1 shows the CDN compresses the WASM, and fix the serving rather than print
"about 17 MB". Disagree that a build manifest can supply "the measured transfer size". A build cannot measure what
Vercel's edge sends: compression happens per request and differs between brotli and gzip. See section 3 for the
simpler form. Also note the Docker image (`docker/Dockerfile.prod`) served `.wasm` uncompressed under `next start` in
the spike, so the claim must be checked there too, or the flag stays off on that deployment.

### D9: CSV BOM

Agree for this page. It is a new file with no existing consumers, the audience opens it in Excel, and FAQ 8 promises
that it opens there. Sheets and Numbers ignore the BOM. Add a test that the download's first three bytes are
`EF BB BF`.

Do not bundle the app export into this work. There the BOM changes the first header to `﻿receipt_id` for naive
parsers, which is a contract change for anyone importing by header name. It is still worth doing, and pre-launch is
the cheapest time, but as its own decision and PR.

One build note: `apps/web/lib/csv.ts` is not client-safe as the spec assumes. It imports `@receipt-ocr/calendar` at
runtime, and `cell` and `row` are not exported. Move `cell`, `row` and `csvFilename` to a small module with no
imports and use it from both sides.

---

## 3. The two changes asked of PR #320

### 3.1 Download progress through a self-fetched `wasmBinary`

Sound, and it does not weaken either guarantee.

- **Checksum.** The three model files still go through `fetchVerified`. Reading the body with a stream reader changes
  nothing as long as the full bytes are hashed before use and the `reload` retry stays (progress must restart on the
  retry). The WASM is not checksummed today; its trust is same origin plus the bundler's content hash. Self-fetching
  does not reduce that, and makes it possible to hash the WASM too (cheap: one digest of 14.8 MB).
- **Same origin.** Unchanged, provided the URL comes from the bundler for the pinned package
  (`new URL("...ort-wasm-simd-threaded.wasm", import.meta.url)`), never from a typed string. Then the binary and the
  JS glue cannot drift apart on an upgrade. `connect-src 'self'` already covers it. Check in the spike that the
  package's `exports` map allows that path under Turbopack, and that only one copy of the file is emitted.

Costs the spec does not list:

1. **The client resolves any reply by id.** In `client.ts`, a message with a known id deletes the pending request and
   resolves it. A `progress` reply would resolve `init` early. Handle `progress` before that branch.
2. **Timeout** (blocker 3): make it an idle timeout that restarts on progress.
3. **No streaming compile.** `wasmBinary` means the 14.8 MB buffer is held while the module compiles: more peak
   memory and a slower start than `instantiateStreaming`. Measure it on the two phones in the launch gate, since
   memory is already the open check.
4. **"Partial files stay in the HTTP cache" (5.4) is false.** A cancelled fetch is not cached. Cancel throws the
   bytes away; the copy should not suggest otherwise.

A simpler way that I do not recommend: fetch the WASM once for progress and let ORT fetch it again from the HTTP
cache. It needs no `wasmBinary`, but it downloads twice whenever the cache misses.

### 3.2 Build manifest with the real size

Half sound. Split the two numbers:

- **Total decoded bytes (for the bar).** Already known without a build step. The models carry `bytes` in
  `ModelDescriptor`. Add the WASM's byte count as a constant next to the `onnxruntime-web` pin, with a unit test that
  compares it to the file in `node_modules`, the same way `models.test.ts` recomputes the model checksums. An ORT
  upgrade then fails the test until the number is updated.
- **Transfer size (for "about 5 MB").** Cannot be produced at build. Make it one copy constant in one module, checked
  by the launch gate's `curl -sI -H 'Accept-Encoding: br, gzip'` and recorded in `docs/architecture/ocr-local.md`.

Then drop the `1.9 / 4.7 MB` readout. As specified it counts decoded bytes and scales them to a compressed total, so
the megabytes shown are not real. A percent bar is true by construction and loses nothing. If a real number is wanted
later, the worker's resource timing entries give the actual `transferSize` after the load.

No generator script, no manifest file, no build step.

---

## 4. Risks the spec misses

### Honesty of claims

| Claim in the spec                                            | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Free account: also Devanagari and other scripts" (9.3, 5.9) | **Supported by design, not by a measured number.** `packages/ai/src/prompt.ts` and `schema.ts` tell the model to keep script and diacritics, copy Devanagari digits as printed, and read `मिति` and `वि.सं.` labels. But the committed bench is Latin only (`packages/bench/README.md`: the renderer has no Devanagari font), and the Devanagari receipts are in the owner's private set. Before launch, run that set and record the result, or word the row as what is proven: "Nepali bills, including Bikram Sambat dates" |
| "Sign-up flow records `entry`" (17)                          | False today (blocker 2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| "`lib/csv.ts` ... client-safe import" (18)                   | False today (D9)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| "Nothing is saved on this device either" (`privacy_3`)       | The reader files are saved in the browser cache. Say "Your photo and its text are not saved on this device"                                                                                                                                                                                                                                                                                                                                                                                                                   |
| "We count page visits without cookies" (`privacy_4`)         | False with analytics consent (D5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| "Measured transfer size from the build manifest" (5.1, 16.2) | Not measurable at build (3.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| "JPG, PNG, WebP or HEIC" (5.1)                               | HEIC opens only in Safari. iOS already converts to JPEG for `accept="image/*"`. Drop HEIC from the format line and keep the error copy                                                                                                                                                                                                                                                                                                                                                                                        |
| FAQ 8 "open in Excel"                                        | True, and `lib/seo.ts` only bans claiming an Excel export. Fine, but only with the BOM (D9)                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| FAQ 1 "no limit"                                             | True. Keep                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Sentry scrubbing "to do" (10, 19.6)                          | Already done: `sentry-client.ts` has no DOM or console breadcrumbs and no Replay. The remaining rule is that no thrown `Error` message may contain receipt text; `guess.ts` must never put a line into an error                                                                                                                                                                                                                                                                                                               |

The largest honesty risk is the title itself. A visitor searching "receipt to CSV" expects items in rows. They get one
row of four guesses. The lead and the comparison say so plainly, which is right, but expect a high bounce rate, and
judge the page on sign-ups per visit, not on reads.

### Field guess quality

This is unmeasured and is the product. The fixtures already hold the truth (`merchant`, `receiptDate`, `tax`, `total`
in each `.json` beside the 14 synthetic and 9 real images), so it can be scored today with the #320 bench.

- Score per field as correct, empty or **wrong**. Gate on wrong, not on recall. Suggested: total wrong on at most 1
  of 23, total correct on at least 18; the owner sets the final numbers.
- The fallback total will pick cash tendered, a card total or a phone fragment. Cut it (D4).
- BS dates (blocker 4). The NPR fixtures (`npr-bs-only`, `npr-ad-miti-conflict`, `npr-ambiguous-date`) are the test.
- "Two totals: take the last" breaks on receipts that print the total, then cash and change. The exclusion list has
  `CASH` and `CHANGE` but not `PAID`, `CARD`, `VISA`, `ROUNDING`.
- 23 receipts is a small set, and 14 are clean renders. Say so in the PR, and run the owner's private set before
  launch.

### SEO

- **Cannibalisation.** The home title is "Receipt Scanner: Extract Data to CSV" (`lib/seo.ts`). The new title leads
  with "Receipt to CSV". Both then target "receipt ... CSV". Keep the home page on "receipt scanner", link the tool
  from it with the anchor "Receipt to CSV", and do not repeat the home hero copy on the tool page.
- **Thin page.** The tool is a client island, so the indexable body is the comparison, privacy section and FAQ, about
  400 words. That is acceptable for a tool page only because the content is specific. It is why the FAQ and
  comparison stay in v1.
- **No rich results.** Google shows FAQ results only for a narrow set of sites, and an app result needs ratings.
  Keep the JSON-LD for consistency; plan nothing around it.
- **Previews and the flagged-off route** must not be indexed: 404 when the flag is off, not a redirect.

### iOS Safari

- **Tab kill.** On memory pressure iOS reloads the tab. There is no `oom` error: the visitor sees the page return to
  idle with the photo gone. The spec has no state for it. Either accept it and say so, or allow one content-free
  session flag ("a read was running") so the reloaded page can say why. The spec's no-storage rule would need that
  one exception written down.
- **Photo orientation.** Camera photos carry their rotation in EXIF. "Sideways photo: v1 reads as is" is fine for a
  rotated receipt, but if a browser ignores EXIF in `createImageBitmap`, every portrait phone photo reads sideways.
  Make "an iPhone and an Android portrait photo read upright" an acceptance check.
- **Date field.** `inputMode="numeric"` gives the iOS digit pad, which has no hyphen or slash. `2026-10-21` cannot be
  typed. Use the default keyboard.
- **Amount fields.** `inputMode="decimal"` shows a comma in many locales. Validation must accept it and the CSV must
  still write a dot.
- **CSV download in in-app browsers.** A blob `<a download>` works in Safari but fails silently in the Instagram,
  Facebook and similar web views, where a shared link will often open. Fall back to the share sheet with a `File`,
  and say "Open in Safari to download" if that is missing too.
- **Second visit is warm?** The offline proof and "one-time download" both rest on Safari keeping a 14.8 MB file in
  its cache. Verify on the iPhone before the copy ships. Inside one open tab the worker holds everything in memory,
  but Cancel and a timeout both dispose the worker, after which an offline read needs the cache.

### Accessibility

- **Too many focus moves.** Check, preparing, reading and result each move focus, up to four jumps in a few seconds,
  and each is also announced by the live region, so screen-reader users hear everything twice. Move focus only to
  the result heading and to errors; let the live region carry the rest.
- **`role="alert"` plus a focus move** on errors announces twice. Pick one.
- **Line rows with arrow keys** are a custom pattern on an `<ol>` with no matching role. Cutting it (section 1)
  removes the problem.
- **Paste handler** (when it comes back) must ignore pastes into the four inputs.
- **File input** must stay focusable (visually hidden, not `display: none`) for the label pattern to work with a
  keyboard.
- **Card width change** from `max-w-3xl` to `max-w-6xl` at the result is a large layout shift on desktop. Check it
  with reduced motion on.

---

## 5. Build plan

Three tracks. At most two build at once.

### Track 1: rules and CSV (starts now, before #320 merges)

Pure code under `apps/web/lib/receipt-to-csv/`, with a local structural input type (`text`, `conf`, `box`), so it
does not import `packages/ocr-local`. Scoring on the real fixtures stacks on the #320 branch or uses recorded line
dumps.

Acceptance:

- `guess.ts` returns `{ value, lineIndex, rule }` for merchant, date, total and tax. Label rule only.
- A bench script reports correct, empty and wrong per field on the 23 fixtures, and the numbers are in the PR.
  Total wrong on at most 1 of 23.
- Tests pass for `22, 800`, a total split across two boxes, `eur-comma`, `idr-dot`, `kwd-three-decimals`,
  `npr-lakh`, and a BS date that is left empty.
- `cell`, `row` and `csvFilename` live in a module with no imports; the app export still passes its tests unchanged.
- The CSV starts with a BOM, keeps the formula guard, and writes amounts with a dot.
- Sign-up attribution: `from` and `via` are validated as tokens, survive OAuth, and land on `signed_up` as `entry`,
  with the schema and field-audit entry.

### Track 2: engine changes (in #320 or its fix round)

Acceptance:

- A `progress` reply with `loaded` and `total` for the three model files and the WASM; the client does not treat it
  as the answer to `init`.
- The WASM is fetched by our code from the bundler's URL and passed as `wasmBinary`; its byte count is a constant
  checked by a unit test.
- The first-run timeout is an idle timeout that restarts on progress.
- `fetchVerified` tests still pass, including the mismatch retry.
- On a production build with the CSP enforcing: no violation, one WASM file emitted.
- The long-receipt cap fix lands here.
- Plan gate 1 is run on a Vercel preview and the three `Content-Encoding` results are written into
  `docs/architecture/ocr-local.md`.

### Track 3: the page (after tracks 1 and 2)

One PR, everything behind one flag, so launch is an environment change and not a code change.

Before #320 merges, this track can already build: the flag helper, the server-rendered shell (metadata, comparison,
privacy, FAQ, credit), the `Progress` primitive in `packages/ui`, and the analytics path with the `/privacy` and
`/cookies` copy. The tool island waits for track 2.

Acceptance:

- With the flag off in production: the route is a 404, and the sitemap, `llms.txt`, hero, footer and landing FAQ do
  not mention it. A test covers both flag values.
- The eight states in section 1, in light and dark, at 390 and 1440, with the 18 screenshots.
- An e2e test reads the sample and checks its four fields and the downloaded CSV bytes.
- An e2e test asserts that no request other than same-origin static files is made between picking a photo and the
  result. That is the owner's rule as a test.
- No `localStorage`, `sessionStorage` or IndexedDB write from the tool (or the one documented flag).
- Keyboard pass and a screen-reader pass on the main path; no horizontal scroll at 320 px.
- `docs/architecture/` and `docs/STATUS.md` are updated in the same PR.

### Launch gate (no code)

1. Budget Android phone and iPhone on the preview: cold start, warm median, tab survives, portrait photo upright,
   second visit warm, CSV downloads.
2. Devanagari row verified on the private set, or reworded.
3. Guess accuracy on the private set recorded.
4. WASM compression confirmed on every deployment that will show the page.
5. Owner turns the flag on.
