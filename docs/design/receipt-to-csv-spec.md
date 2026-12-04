# Design spec: public `/receipt-to-csv` (on-device)

2026-12-04. Mode: spec, before the build. Author: principal designer.

Inputs: [plan](../../docs/plans/2026-12-04-try-it-and-photo-check.md) (the version on `feat/ocr-local-spike`, with the
owner decision "signed-out pages run entirely in the browser"),
[product research](../../docs/research/2026-12-04-public-try-it-page-product.md) (IA, states and copy; its server-read
parts are dropped), [tech research](../../docs/research/2026-12-04-photo-check-and-browser-ocr-tech.md),
`docs/architecture/ocr-local.md` and `packages/ocr-local` on draft PR #320, `packages/vision/src/quality`,
`apps/web/components/landing-page.tsx`, `apps/web/app/pricing`, `packages/ui`, `apps/web/components/capture/review-sheet.tsx`,
`apps/web/lib/capture/photo-check.ts`, `apps/web/lib/csv.ts`, `docs/product-standards.md`.

Competitor pages were read live today: WaveSpeed, Pelcro, FormX and wildandfreetools. Each finding below is a claim
from the vendor's own page, read through a summariser.

---

## 0. The page in one paragraph

A visitor picks a photo, takes one, or taps "Try a sample receipt". The browser checks the photo for darkness, glare
and washed-out light, and warns but never blocks. It then downloads the reader once (about 5 MB, with a real
progress bar), reads the receipt on the device, and shows the photo with every text box drawn on it next to the text
lines and four editable best-guess fields: merchant, date, total and tax. The visitor copies the text or downloads a
CSV. No account, no email and no upload: the photo and its text never leave the device, and the page proves this by
still reading receipts with the connection off. One quiet card offers what the account adds: AI extraction of every
field and line item, checks, history and export.

**The design stance: be honest about what this is.** This is the free on-device reader. It is not our product's
AI. It is fast, private and good at text, and it guesses only four fields. The page says so plainly. That honesty is
what makes the upsell credible, and it is the clear gap against competitors, who blur the boundary between free and
paid.

---

## 1. Competitor critique: what to match and what to beat

Format from `design:design-critique`, condensed to the points that change our design.

| Tool                      | What works (match it)                                                                                                                                                    | What fails (beat it)                                                                                                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WaveSpeed** (on-device) | Clear H1 ("Receipt Scanner") and format promise. Privacy repeated at the banner, hero and tool. Fields highlighted on the photo; amber and red flags for doubtful fields | The only load state is "Loading the invoice scanner…": **no size, no progress, no time**. "Invoice" and "receipt" are mixed up. No sample. A large upsell for unrelated generators sits between the steps and the FAQ. About 20 nav links. Flag colours are explained only in the FAQ |
| **Pelcro**                | The drop zone lists the formats and size limit next to it                                                                                                                | The tool sits below a mega-nav. **The email gate is disclosed only in the FAQ**, so it arrives after the work is done. Privacy copy is repeated so often that it reads as anxious. There is no output preview                                                                         |
| **FormX**                 | Fields and line items; batch needs a trial (stated)                                                                                                                      | The H1 says "No signup required", but other copy needs a trial. Two privacy statements contradict each other. Enterprise content buries the tool. Statistics have no source                                                                                                           |
| **wildandfreetools**      | **A user can verify the claim**: "open DevTools… Network tab… You will see zero file upload requests"                                                                    | Plain text only. No engine is named, no download size is given and there is no offline test                                                                                                                                                                                           |

Where we beat all four:

1. **The tool sits above the fold at 390 px**, with nothing between the H1 and the picker.
2. **The download is honest**: we show the size before it starts, a real percent bar while it runs, and say that it
   happens once.
3. **The privacy claim can be checked**: a live offline state ("You're offline. Reading still works.") plus a
   Network-tab test in the privacy section.
4. **Each guess shows its source**: every field names the line it came from and highlights that box on the photo.
   WaveSpeed has colour flags; we show the reason.
5. **The gates are stated once and kept**: copy, CSV and sample need no account and no email. The only "sign up" is
   for what the account really adds.
6. **The sample works without a download decision**: it runs the real on-device reader on a bundled image (see S1).

---

## 2. URL, title, meta, H1

| Item             | Value                                                                                                                                                                                                                 |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route            | `apps/web/app/receipt-to-csv/page.tsx`, path `/receipt-to-csv`, indexed, in `sitemap.ts`, in `llms.txt`                                                                                                               |
| `<title>`        | `Receipt to CSV: Free, Private, No Upload · ReceiptOCR` (55 characters with the suffix). Built with `pageMetadata({ title: "Receipt to CSV: Free, Private, No Upload", path: "/receipt-to-csv" })`                    |
| Meta description | `Turn a receipt photo into text and a CSV, free. It reads on your device, so the photo is never uploaded. No account, no email.` (128 characters)                                                                     |
| H1               | `Receipt to CSV`                                                                                                                                                                                                      |
| Lead (under H1)  | `Read a receipt photo on your device. Copy the text or download a CSV. No account, no upload.`                                                                                                                        |
| Canonical        | `/receipt-to-csv` (from `pageMetadata`)                                                                                                                                                                               |
| Open Graph image | The root image for v1. A tool-specific OG image is optional later                                                                                                                                                     |
| Structured data  | `WebApplication` (`applicationCategory: "BusinessApplication"`, `operatingSystem: "Any (web browser)"`, `offers.price: "0"`, `isAccessibleForFree: true`) and `FAQPage` mirroring the visible FAQ. Use `jsonLdScript` |
| Breadcrumb       | None. The site header is enough, and one level deep needs no trail                                                                                                                                                    |

Do not claim "merchant, line items, tax and total" in the meta. The free reader guesses four fields and no line items,
and the product standards forbid claims we can't back up. "Excel" is not named: we export CSV only (as
`lib/seo.ts` already rules).

---

## 3. Information architecture (top to bottom)

Server-render everything except the tool island, so search engines and no-JS visitors get the full content.

1. **Site header**: `SiteHeader` with page-local links: `How it works` (#how), `Privacy` (#privacy), `FAQ` (#faq),
   then the usual Sign in and Start free.
2. **Intro**: H1, the lead and one mono capability line:
   `Free · No account · English and other Latin-script receipts`. The hero grid and glow (`receipt-grid`,
   `grid-mask`) sit behind the intro only, at reduced opacity (0.25), never behind the tool.
3. **The tool** (`<ReceiptToCsvTool>`, client island), as one `Card`. It holds every state in section 5. In idle it
   shows the picker, the sample button and the privacy line.
4. **What you get here, and what an account adds** (`#how`): a two-column comparison (section 9.3). Sentence case,
   no ticks or crosses as the only signal.
5. **Your photo stays on this device** (`#privacy`): four plain lines and a "Check it yourself" box (section 10).
6. **Tips for a good read**: three short tips with icons (flat surface, even light, whole receipt in frame). Reuse the
   photo-check language.
7. **FAQ** (`#faq`): native `<details>`, the same pattern as the landing page.
8. **Closing band**: one line and one button: "Want every field and line item? Start free". This is the landing-page
   closing band, reused at a smaller size.
9. **Footer**: `SiteFooter`, plus the model credit line (section 11).

On a 390 px phone the tool's primary button must be visible without scrolling: header (56 px), intro (about 150 px)
and the tool's top (about 220 px) fit in a 664 px viewport (iPhone 12–15 Safari with its bars).

---

## 4. Flow

```
           ┌──────────── pick / take photo ─────────────┐
 idle ─────┤                                             ├─► decode ─► photo check ──┬─ ok ─────────────┐
           └──────────── try a sample ──► (sample image)─┘              (≈50 ms)     └─ warn ─► [Choose another] → idle
                                                                                                [Read it anyway] ─┤
                                                                                                                  ▼
                               reader cold?  ── yes ─► preparing (download + compile, progress) ─┐
                                             ── no  ──────────────────────────────────────────────┤
                                                                                                  ▼
                                                                                    reading (0.3–5 s) ─► result
                                                                                                  │        ├─ low confidence
                                                                                                  │        └─ no text found
                                                                                                  └─► error (retry)
```

- **The reader download starts when the visitor acts** (picks, takes or samples), in parallel with decoding and the
  photo check. Nothing downloads on page load, on hover or on scroll. That keeps the tool "strictly opt-in" (tech
  research B8) and spares metered phone data.
- **While a photo-check warning is open, the download keeps running.** If the visitor reads anyway, the wait is
  shorter. If they choose another photo, nothing is lost.
- **The worker stays alive for the session**, so every read after the first is warm.
- **Auto-straighten**: when `detectQuad` returns level `apply`, read the straightened crop (faster, and the plan
  recommends it for slow devices). Otherwise read the whole photo. No crop UI in v1 (decision D3).

---

## 5. States

Every state lives inside the one tool card. The card keeps a minimum height (`min-h-[22rem]` on mobile,
`min-h-[26rem]` on desktop), so the page below doesn't jump between states. The status region (section 15.3)
announces each change.

### 5.1 Idle (first visit)

- **Touch devices** (`(pointer: coarse)`):
  - Primary `Button size="lg"`, full width: **"Take a photo"** (Camera icon). This is a `<label>` for
    `<input type="file" accept="image/*" capture="environment">`.
  - Outline `Button size="lg"`, full width: **"Choose a photo"** (Image icon). No `capture`, so it opens the library.
- **Fine pointer**: a dashed drop zone (`border-dashed border-input rounded-xl`, 200 px tall), with the ScanLine icon
  and **"Drop a receipt photo here"**, and below it a primary **"Choose a photo"**. The whole zone is clickable.
  Pasting with Cmd/Ctrl+V on the page also works (a small win for desktop screenshot users; no copy needed beyond a
  `kbd` hint: "or paste with ⌘V" / "Ctrl+V").
- **"Try a sample receipt"**: `Button variant="ghost"` with the `ReceiptText` icon, under the primary
  actions.
- **Privacy line**: `ShieldCheck` icon in `text-primary`, then **"Reads on this device. Your photo is never
  uploaded."** and a link **"How we know"** → `#privacy`.
- **Size line**, mono `text-2xs text-muted-foreground`: **"First read downloads the reader once: about 5 MB."** The
  number comes from the build manifest (section 16.2), never typed by hand.
- **Formats**, inside the drop zone on desktop and under the buttons on mobile: "JPG, PNG, WebP or HEIC photo".

### 5.2 Sample

- It runs the **real** reader on a bundled synthetic receipt (decision D1). That makes the sample a true demo of
  speed and output, not a canned result.
- The image is labelled with a `Badge variant="outline"`: **"Sample receipt"**. Above the result: **"This is a sample
  we made. Try your own receipt next."** with "Choose a photo" beside it.
- The photo check is skipped: the sample is known to be clean, and a warning on our own sample would be absurd.
- The CSV works the same way. The file name uses the merchant guess as usual.

### 5.3 Photo-check warning

The check runs on the decoded bitmap (`checkPhoto`), shows only `PHOTO_WARNINGS` (dark, glare, overexposed), and
reuses `photoHint()` copy from `lib/capture/photo-check.ts` word for word, so the app and the page speak the same way.

- Layout: the photo thumbnail (max 240 px tall on mobile, 320 px on desktop) with an `Alert variant="warning"` under
  it (`TriangleAlert` icon):
  - Title: **"This photo may not read well"**
  - Description: the `photoHint()` line, for example "Looks dark. More light helps."
  - Actions: primary **"Choose another photo"** (on touch devices: **"Retake photo"** when the photo came from
    "Take a photo"), and outline **"Read it anyway"**.
- It never blocks. Focus moves to the alert title (`tabIndex={-1}`), so screen-reader users hear the reason first.
- Telemetry: `photo_warned` with issue tokens; `photo_proceeded` if they read anyway.

### 5.4 Preparing the reader (cold, first run)

Shown only while bytes are still arriving 300 ms after the read begins. A warm HTTP cache fills in under 300 ms and
never flashes this state.

- The photo stays visible (dimmed to 60% with `opacity-60`), with a progress block under it:
  - Label: **"Getting the reader ready"**. Sub-label (muted): **"One-time download. Next time it starts at once."**
  - A **determinate** bar (`role="progressbar"`, `aria-valuenow`), `h-1.5 rounded-full bg-muted`, with the fill in
    `bg-primary`. Contrast: 8.8:1 dark, 5.6:1 light, so it clears 1.4.11.
  - Mono numbers on the right: `1.9 / 4.7 MB` in `tabular-nums`. The bar and numbers count decoded bytes against the
    manifest's total. The transfer size shown is the manifest's measured compressed size (section 16.2), so the two
    agree.
  - After the download, the compile step (about 0.2 to 1 s) shows the bar at 100% with the label **"Starting the
    reader"** and an indeterminate shimmer on the bar (off under reduced motion).
- **Slow network**: if under 50% after 8 s, add: **"This is taking a while on this connection. You can wait, or try
  again later."** No cancel trap: a **"Cancel"** ghost button is present from the start and returns to idle (the
  worker is disposed; partial files stay in the HTTP cache).
- **Save-Data or 2G** (`navigator.connection.saveData` or `effectiveType` of `2g`/`slow-2g`): before downloading,
  show a confirm step inside the card: **"The reader is about 5 MB. Download it now?"** with **"Download and read"**
  and **"Not now"**. This is the only case where we ask, because the visitor told the browser to save data.

### 5.5 Warm (reader already loaded this session)

There is no preparing state. Go straight from photo to reading. The size line in idle changes to: **"Reader ready.
Reads take about a second."** (desktop) or **"Reader ready."** (mobile, where the time varies too much to promise).

### 5.6 Reading

- The photo at full card width, with the brand **scan line** (`.scan-line`, the logo motif from `globals.css`)
  sweeping over the image once every 1.6 s (faster than the hero's 5 s, so it reads as work, not decoration). Under
  reduced motion: no sweep, and the photo shows a static `border-primary/40` frame plus the label.
- Label: **"Reading on this device…"**. After 3 s add the muted line: **"Older phones can take up to 10 seconds."**
- **"Cancel"** ghost button. Cancel disposes the worker; the next read is cold again (the files are cached, so it
  starts in about 1 s).
- Live region: polite "Reading the receipt" once, not on every tick.

### 5.7 Result

See section 6 for the layout. Announce: **"Read 34 lines. Best guesses filled in for merchant, date, total and
tax."** (The fields named are the ones found.) Focus moves to the result heading, **"Your receipt"**.

### 5.8 Result with low confidence

Trigger (initial rule, to be tuned on the bench): mean line confidence under 0.92, **or** under 8 lines, **or** the
detector found boxes and more than 30% of them fell under the 0.85 floor (`boxes - lines.length` over `boxes`).

- Same layout as the result, with an `Alert variant="warning"` above the fields:
  - **"Parts of this photo were hard to read"**
  - **"Some lines may be missing or wrong. Check the fields against the photo, or try a sharper, brighter photo."**
  - Action: outline **"Try another photo"**.
- Lines under 0.9 confidence are marked in the text list (section 6.3) and their boxes are dashed on the photo.

### 5.9 No text found

`lines.length === 0`.

- Card: the photo (small) and an empty-state block. `ScanText` icon in a muted circle, then:
  - **"No text found"**
  - **"We couldn't find any printed text in this photo. This reader handles English and other Latin-script receipts,
    in focus and in good light."**
  - Primary **"Try another photo"**. Ghost **"Try a sample receipt"**.
- If the photo check had warned and the visitor read anyway, add one line: "The photo check found: Looks dark."
- **Non-Latin hint**: if the detector found 5 or more boxes but every line fell under the confidence floor, say
  instead: **"We found text but couldn't read it. This reader reads Latin-script text only (such as English, Spanish
  or Indonesian), so Devanagari, Chinese and other scripts won't read here."** Then, under it: **"A free account
  reads them with AI."** and **"Start free"** (the account does read them). This is an honest, useful upsell moment.

### 5.10 Unsupported browser

`unsupportedReason()` runs on mount, before anything downloads.

- The idle card is replaced by an `Alert` (default variant) with `MonitorSmartphone` icon:
  - **"This browser can't run the on-device reader"**
  - A per-reason line:
    - `no-wasm`, `no-simd`: "It needs WebAssembly with SIMD, which this browser doesn't support. Try a recent Chrome,
      Edge, Firefox or Safari."
    - `no-offscreen-canvas`, `no-worker`, `no-module-worker`: "It needs a newer browser. Try a recent Chrome, Edge,
      Firefox or Safari (16.4 or later)."
    - `no-secure-context`: "It only runs on a secure (https) page." (Only reachable in development; keep it for
      completeness.)
  - No "Try a sample" here: the sample also needs the reader. Instead, show a static screenshot of a sample result,
    labelled **"What a result looks like"** (an `<img>` with real alt text), and **"Start free"** with the line **"A
    free account reads receipts on our servers, so it works in this browser."**
- The rest of the page (comparison, privacy, FAQ) stays.

### 5.11 Errors

From `LocalOcrError.kind`. One `Alert variant="destructive"` in the card, with the photo kept so the visitor sees
what failed.

| Kind              | Title                                  | Body                                                                                                            | Actions                                 |
| ----------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| download failed   | "Couldn't download the reader"         | "Check your connection and try again. Nothing was uploaded."                                                    | **Try again** (primary), Cancel         |
| `model-integrity` | "The reader didn't download correctly" | "We checked the files and they didn't match, so we stopped. Try again. If it keeps happening, reload the page." | **Try again**, **Reload page**          |
| `oom`             | "This device ran out of memory"        | "Close other tabs or apps and try again. A smaller or cropped photo also helps."                                | **Try again**, **Choose another photo** |
| `image`           | "Couldn't open this photo"             | "Try a JPG or PNG. HEIC photos open only in Safari." (Show the HEIC sentence only when the file was HEIC.)      | **Choose another photo**                |
| `timeout`         | "Reading took too long"                | "This device may be busy. Try again, or use a smaller photo."                                                   | **Try again**, **Choose another photo** |
| `runtime` / other | "Something went wrong while reading"   | "Try again. If it keeps happening, reload the page."                                                            | **Try again**, **Reload page**          |

There is never a raw error string. Every error keeps "Try a sample receipt" reachable as a ghost link.

### 5.12 Offline

- **Offline before the reader has loaded**, at idle (`navigator.onLine === false`): replace the size line with an
  `Alert variant="info"`: **"You're offline. The reader needs a connection the first time it loads (about 5 MB)."**
  The picker stays enabled: if the files are in the HTTP cache, the read still works. If the download fails, the
  "Couldn't download" error says the same thing.
- **Offline after the reader loaded** (the proof moment): a `Badge`-style chip at the top of the card, `bg-success/10
text-success border-success/25` with `WifiOff`: **"You're offline. Reading still works: it runs on this device."**
  The chip appears on the `offline` event and stays until `online`. It is the single most credible privacy signal on
  the page; see section 10.
- **Reloaded while offline**: the service worker serves `/offline.html` (network-first, the page is never cached). v1
  accepts this; decision D6 covers making the page itself work offline.

### 5.13 No JavaScript

`<noscript>` inside the tool card: **"The reader runs in your browser and needs JavaScript. Everything else on this
page works without it."** and a link to "Start free".

### 5.14 Error boundary

If the tool island throws during render, the card shows `section-error.tsx`'s pattern: **"The reader couldn't
start. Reload the page to try again."** The rest of the page is unaffected.

---

## 6. Result layout

### 6.1 Structure

```
Result
├── Header row: "Your receipt"  ·  timing (mono, muted)  ·  [Read another]
├── Photo panel (with box overlay, Show boxes switch)
├── Fields panel ("Best guess" , 4 editable fields with sources)
├── Actions: [Download CSV] [Copy text] · Download all lines (.csv)
├── Text panel (all lines, reading order)
└── Account card (upsell 1)
```

- **Desktop (≥ 1024 px)**: two columns in a `max-w-6xl` card, `grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-6`.
  - Left: the photo panel, `sticky top-24` while the right side scrolls, max height `calc(100vh - 8rem)` with the
    image fitted (`object-contain`).
  - Right: fields, actions, text.
  - The account card spans both columns under them.
- **Tablet (768–1023 px)**: same two columns at `grid-cols-2`, with no sticky photo.
- **Mobile (< 768 px)**: stacked. Order:
  - header
  - photo panel (collapsed to 240 px tall, with **"Show full photo"** to expand)
  - fields
  - actions (a sticky bottom bar, section 6.5)
  - text panel
  - account card.

### 6.2 Photo panel and box overlay

- The image is the one that was read (the straightened crop if auto-straighten applied). It renders in a `Card`
  with `bg-muted` letterboxing.
- The overlay is an `<svg>` with the `viewBox` set to the page pixels (`PageResult.page`), absolutely positioned over
  the image, so boxes scale with it. Each line is a `<polygon>` from `OcrLine.box`.
  - **Normal line**: 1.5 px stroke in `--primary`, plus a 3 px outer halo in `rgb(0 0 0 / 0.55)` in dark theme and
    `rgb(255 255 255 / 0.7)` in light theme. Use `paint-order: stroke` on a doubled polygon. Fill
    `color-mix(in oklab, var(--primary) 8%, transparent)`. The halo keeps the 3:1 non-text contrast on any photo.
  - **Low confidence (< 0.9)**: `--warning` stroke, dashed `4 3`, with the same halo. Dashing means colour is never
    the only signal (1.4.1).
  - **Highlighted** (hover or focus on a line or a field's source): 2.5 px stroke and fill at 22%. The SVG scrolls
    the highlighted box into view inside the panel when it is clipped (mobile collapsed view).
  - `vector-effect: non-scaling-stroke`, so the stroke width holds at every image scale.
- **"Show boxes"**: `Switch` above the photo, on by default. The overlay is `aria-hidden`: the text panel is the
  accessible version of the same data.
- **Zoom**: tap or click the photo opens `FullSizeView` (the capture flow's component) with boxes, pinch zoom and
  Escape to close. Reuse it; don't fork.

### 6.3 Text panel

- Heading **"Text"** with a muted count: `34 lines`.
- An ordered list (`<ol>`) in `font-mono text-sm`, one line per row, `min-h-11` on touch for tap targets.
  - Left gutter: line number in `text-muted-foreground tabular-nums`.
  - Low-confidence lines: a `--warning` dotted underline and an `sr-only` suffix ", unsure".
  - Each row is a button-like element: hover or focus highlights its box; Enter or a tap pins the highlight. Rows
    use `aria-describedby` for the "unsure" state, not colour alone.
- The legend under the list (muted `text-xs`): a short solid swatch, "Read", and a dashed swatch, "Unsure: check
  against the photo".
- Long receipts (over 60 lines): show the first 40 and a **"Show all 112 lines"** button. Do not use a scrolling inner
  panel on mobile (nested scroll is a trap at 390 px).

### 6.4 Fields panel ("Best guess")

Heading **"Best guess"** with a `Badge variant="outline"`: **"Not checked"**. Under it, muted: **"Picked from the
text by simple rules. Check them before you use them."**

Four fields, each a `Field` with `FieldLabel` and `Input`:

| Field    | Input                                                                                                         | Shown value                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Merchant | `Input`, text                                                                                                 | As read, trimmed                                                                                                                                   |
| Date     | `Input`, `inputMode="numeric"`, mono                                                                          | ISO `2026-10-21` when unambiguous. When day and month are both ≤ 12, keep the guess and add the note "Could be 10 Nov or 11 Oct. Check the photo." |
| Total    | `Input`, `inputMode="decimal"`, mono, right-aligned, with the currency symbol as a prefix adornment when read | Normalised: `22, 800` → `22,800`, split boxes joined (`583.` + `968`); stored as a plain number `22800.00`, shown with grouping                    |
| Tax      | Same as total                                                                                                 | Same                                                                                                                                               |

Under each field, a **source line** (`text-xs text-muted-foreground`): **"From line 18: TOTAL $100.42"** as a link-
styled button that highlights and scrolls to line 18 and its box. This is how a visitor trusts or corrects a guess
in one glance.

- **Not found**: the input is empty and the source line says **"Not found. Type it in if you need it."** No
  placeholder values (product standards: never "$0.00").
- **Edited**: once the visitor types, the source line becomes **"Edited"** with a **"Undo"** ghost button that
  restores the guess. Edits feed the CSV directly.
- **Currency**: no fifth input. When a symbol or code is read (`$`, `€`, `Rs`, `NPR`, `USD`…), it shows as the
  prefix on total and tax, and goes into the CSV's `currency` column. When it isn't read, there is no prefix and the
  column is empty. This avoids a guessed currency that looks authoritative.
- **Validation**: amounts accept digits, one decimal separator and grouping. On blur, an invalid amount shows
  `FieldError`: "Use a number, like 100.42". The date accepts `YYYY-MM-DD` or the printed form; on blur, if it can't
  be parsed, it stays as typed with the error "Use a date like 2026-10-21". The CSV is never blocked by an invalid
  field: the cell exports as typed.

### 6.5 Actions

- **"Download CSV"**: primary `Button` (Download icon).
- **"Copy text"**: outline `Button` (Copy icon). On success its label becomes **"Copied"** with a Check icon for 2 s,
  plus a polite live announcement "Text copied". On failure (clipboard denied): toast **"Couldn't copy. Select the
  text and copy it yourself."**, and the text panel's lines are selected.
- **"Download all lines (.csv)"**: `Button variant="link"` under the two.
- **Mobile**: "Download CSV" and "Copy text" sit in a sticky bottom bar (`bg-background/90 backdrop-blur border-t
border-hairline`, `pb-[env(safe-area-inset-bottom)]`). It appears once the fields panel scrolls into view, so it
  never covers the photo first. Both buttons are 44 px tall and share the width.
- **"Read another"**: outline `sm` button in the result header. It returns to idle with the picker focused, and the
  reader stays warm.

### 6.6 Timing line

Mono muted, in the result header: **"Read in 0.7 s on this device"**. On a first run: **"Read in 1.2 s on this device ·
reader downloaded once"**. It is a quiet, true proof of "on device", and the number is measured, not claimed.

---

## 7. Field guess rules (what the UI depends on)

The engineer owns the rules; the UI needs these guarantees.

- **Total**: a line whose text matches `TOTAL|GRAND TOTAL|AMOUNT DUE|BALANCE DUE|NET AMOUNT|TOTAL DUE` (case-
  insensitive), excluding `SUB ?TOTAL|TOTAL ITEMS|TOTAL QTY|CHANGE|CASH|TENDER|SAVINGS`. Take the amount on the same
  visual row, meaning boxes whose vertical centres overlap the label's box by at least half its height, rightmost
  first. Join split boxes on that row (`583.` + `968`). Fallback: the largest amount in the bottom 40% of the page,
  with the source line **"Largest amount near the bottom: line 22"**, so the visitor sees it is weaker.
- **Tax**: `TAX|VAT|GST|HST|PST|IVA|MWST|PPN|PB1` (Latin-script variants), same row rule. Several tax lines: take the
  sum only when each has a percent; otherwise take the first and say **"From line 15 (2 tax lines found)"**.
- **Date**: dd/mm/yyyy, mm/dd/yyyy, yyyy-mm-dd, `21 Oct 2026` forms. Prefer one near the top. When ambiguous, apply
  the currency hint (USD → mm/dd), otherwise dd/mm, and **always** show the ambiguity note.
- **Merchant**: the first line in the top 25% of the page that is mostly letters, at least 3 characters, and not an
  address, phone, URL, date or "receipt/invoice/tax invoice".
- **Number normalising**: `22, 800` → `22,800` when a separator is followed by a space and exactly three digits.
  Decide decimal vs grouping by the last separator with 2 or 3 digits after it, and use the currency (KWD has three
  decimals, IDR uses dot grouping). Bench fixtures `eur-comma`, `idr-dot`, `kwd-three-decimals` and `npr-lakh` are
  the test set.
- **Each guess returns** `{ value, lineIndex | null, rule: "label" | "fallback" }`, so the source line can be
  written.

---

## 8. CSV and copy formats

### 8.1 "Download CSV" (the fields)

One header row and one data row. Column names are a **subset of the app's export (`RECEIPT_HEADERS`)**, in the same
order, so a visitor who later exports from the app gets the same columns plus more.

```
merchant,receipt_date,currency,tax,total
Blue Door Bistro,2026-10-21,USD,6.82,100.42
```

- Amounts are plain numbers with a dot decimal and no grouping or symbol (`22800.00`), so spreadsheets read them as
  numbers in every locale.
- `receipt_date` is ISO, or the typed text if it isn't a valid date.
- Cells go through the same `cell()` quoting and formula guard as `lib/csv.ts`. Export `cell`/`row` from there (or
  move them to a tiny shared module) rather than copying them; merchant text comes from OCR of an untrusted image.
- UTF-8, `text/csv;charset=utf-8`, **with a BOM** (`﻿`) so Excel on Windows opens `Bäckerei` correctly. The app's
  export has no BOM today; this is a gap worth fixing there too (decision D9).
- No attribution line (owner decision 4 in the plan).
- **File name**: `csvFilename("receipt", merchant)` from `lib/csv.ts`, for example
  `receipt-blue-door-bistro-2026-12-04.csv`. It is the same rule as the app. The date is the download date, not the
  receipt date; the receipt date is in the file.

### 8.2 "Download all lines (.csv)"

```
line,text,confidence
1,Blue Door Bistro,0.99
2,"418 Market St, Portland OR",0.97
```

`confidence` is the line's mean, 2 decimals. File name: `csvFilename("receipt-lines", merchant)`. No boxes: they mean
nothing outside the photo.

### 8.3 "Copy text"

The lines in reading order joined with `\n`, exactly as read (not normalised). Edited fields are not part of it.

---

## 9. Upsell moments and copy

Rules: each sits beside a control that works (product standards). No modal, no blur, no fake fields, no countdown,
no "x people", no gate on copy or CSV, no email field. The free result is complete for what it is.

### 9.1 Under a result (always, quiet)

A `Card` with `border-primary/20 bg-primary/5`. On desktop: text left, button right. On mobile: stacked.

- Title: **"Need every field and line item?"**
- Body: **"A free account reads receipts with AI: merchant, date, every line item, tax, service charge and total,
  with checks that the numbers add up. It keeps them in a searchable history and exports them all as one CSV."**
- Fine print (muted): **"AI reading sends the photo to our servers. This page never does."**
- Button: primary **"Start free"** → `/sign-up?from=receipt_to_csv&via=result`.
- Placement: after the text panel, never between the photo and the fields.

The fine print matters: the account path uploads, and saying so keeps the privacy claim on this page honest.

### 9.2 Non-Latin text (5.9) and unsupported browser (5.10)

There the account solves the visitor's actual problem. Copy is in those states. `via=non_latin`, `via=unsupported`.

### 9.3 The comparison section (`#how`)

Heading: **"This free reader, or a free account"**. A `Table` on desktop. On mobile, two stacked cards (a table at
320 px would overflow).

| Row        | Free reader (this page)                      | Free account                                                                           |
| ---------- | -------------------------------------------- | -------------------------------------------------------------------------------------- |
| Reads      | Text lines, on your device                   | Every field and line item, with AI                                                     |
| Fields     | Best guess at merchant, date, total and tax  | Merchant, date, items, tax, service charge, discount, total, currency                  |
| Checks     | None                                         | Flags lines and totals that don't add up                                               |
| Languages  | Latin script (English, Spanish, Indonesian…) | Also Devanagari and other scripts                                                      |
| Your photo | Never leaves your device                     | Sent to our servers and AI provider to be read, kept in your workspace                 |
| Keeps      | Nothing. Close the tab and it's gone         | Searchable history                                                                     |
| Export     | This receipt as CSV                          | Any selection or your whole history as one CSV                                         |
| Limits     | None                                         | `scansLine(plans.free)` (for example "50 scans a month per workspace, up to 20 a day") |
| Price      | Free                                         | Free                                                                                   |

The limits row comes from `getPlanTable()` through `plan-copy.ts`, never typed by hand. "Also Devanagari" must be
checked against the AI path before launch.

Under the table: primary **"Start free"** (`via=compare`).

### 9.4 What we don't do

- There is no third "after the second download" nudge. The research proposed one; with no limits on this page it
  adds noise. One quiet card per result is enough.
- **Carry-over**: the result is not carried into a new account (plan decision 3). After sign-up the first upload
  screen needs no special copy.

---

## 10. Privacy messaging and how to make it credible

The claim is strong and true, so the page doesn't shout it. It says it in three places and lets the visitor check it.

1. **In the tool** (idle): "Reads on this device. Your photo is never uploaded. How we know".
2. **In the result header**: the timing line, "Read in 0.7 s on this device".
3. **Section `#privacy`**, heading **"Your photo stays on this device"**:
   - "The reader is a small text-recognition model that your browser downloads once and runs itself."
   - "Your photo, its text and the fields you edit stay in this tab. We don't upload, store or see them."
   - "Close the tab and they're gone. Nothing is saved on this device either."
   - "We count page visits without cookies, and anonymous events such as 'a read finished in 0.7 s'. Never the photo,
     its text or any amount." (Only if telemetry ships; see D5. If it doesn't, drop the second sentence.)

   Then a bordered box, **"Check it yourself"**:
   - "Load the reader once, then turn off Wi-Fi and mobile data. Read another receipt: it still works."
   - "Or open your browser's developer tools, go to the Network tab and read a receipt. No request carries your
     photo."

**The offline chip (5.12) is the proof.** A visitor who follows the first instruction sees "You're offline. Reading
still works" in the tool, which is far stronger than a badge.

**What must be true for these words** (engineering requirements, not copy):

- No receipt text, line, field value or image goes into telemetry, Sentry breadcrumbs, console logs, URLs or
  storage. Sentry on this route: drop breadcrumbs of type `ui.input`/`console` and set `sendDefaultPii: false` (check
  `lib/telemetry/sentry-client.ts`). Errors carry only `ErrorKind` and the detail code, as `ocr-local` already does.
- No `localStorage`, `sessionStorage` or IndexedDB writes from the tool. The reader files sit in the browser's HTTP
  cache only (as served, immutable).
- No third-party script on this route beyond what the consent manager already allows on public pages.

Words to avoid: "100% private", "military-grade", "secure", "nothing leaves your device" (page views do). Say exactly
what doesn't leave: the photo and its text.

---

## 11. Model credit and notice (Apache-2.0)

- **Footer line on this page**, above `SiteFooter`, muted `text-xs`: **"Text recognition by SumoOCR tiny (Docsumo),
  based on PaddleOCR. Apache License 2.0. Notices"**. "Notices" links to the shipped `NOTICE` file at
  `/ocr/sumoocr-tiny-1.0.0-09471fb/NOTICE`, and the licence name links to `.../LICENSE`.
- **FAQ** "What reads the receipt?" names the model and links the same files.
- A site-wide third-party notices page is the right long-term home (plan step 5). When it exists, "Notices" points
  there instead.
- Apache-2.0 asks that the NOTICE travel with the distributed files. It does (served from the same folder). The page
  credit is courtesy plus transparency, and it supports the privacy story (a named, inspectable model).
- Don't put the credit inside the tool card: it is not a decision the visitor makes while reading.

---

## 12. Loading and motion

| Moment               | Motion                                                                                                     | Reduced motion            |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------- |
| Page load            | The intro uses the existing `animate-rise`; the tool card has none (it must feel instant)                  | None                      |
| State change in card | 150 ms cross-fade (`animate-in fade-in-0`); the card's min-height prevents layout jumps                    | Instant                   |
| Download bar         | Width transition 200 ms linear; the compile step uses a shimmer (2 s loop)                                 | No transition, no shimmer |
| Reading              | `.scan-line` sweep, 1.6 s loop, over the photo only                                                        | Static frame plus label   |
| Result reveal        | Boxes fade in at 120 ms, staggered in reading order but capped at 400 ms in total, so 100 lines don't drag | All at once               |
| Highlight            | Stroke width and fill change, 100 ms                                                                       | Instant                   |
| Copied               | Icon swap only                                                                                             | Same                      |

There are no spinners in the main path: the bar, the scan line and the text say what is happening. `Loader2` only
appears inside the "Try again" button while it restarts.

**Main-thread budget**: decoding and the photo check run on the main thread. Keep the check on the downscaled
`QUALITY_EDGE` bitmap (as the capture flow does), so the UI stays responsive. Everything else is in the worker.

---

## 13. Responsive wireframes

### 13.1 Mobile 390 px: idle (first visit)

```
┌──────────────────────────────────────┐
│ [≡] ReceiptOCR            [Start free]│ 56
├──────────────────────────────────────┤
│                                      │
│  Receipt to CSV                 (H1) │ text-4xl
│  Read a receipt photo on your        │
│  device. Copy the text or download   │
│  a CSV. No account, no upload.       │
│  FREE · NO ACCOUNT · LATIN SCRIPT    │ mono 2xs
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ ┌──────────────────────────────┐ │ │
│ │ │  [cam]  Take a photo         │ │ │ 48 primary
│ │ └──────────────────────────────┘ │ │
│ │ ┌──────────────────────────────┐ │ │
│ │ │  [img]  Choose a photo       │ │ │ 48 outline
│ │ └──────────────────────────────┘ │ │
│ │      [rcpt] Try a sample receipt │ │ 44 ghost
│ │  JPG, PNG, WebP or HEIC photo    │ │
│ │ ──────────────────────────────── │ │
│ │ (shield) Reads on this device.   │ │
│ │ Your photo is never uploaded.    │ │
│ │ How we know →                    │ │
│ │ First read downloads the reader  │ │ mono 2xs
│ │ once: about 5 MB.                │ │
│ └──────────────────────────────────┘ │
│                                      │
│  This free reader, or a free account │
│  …                                   │
```

### 13.2 Mobile 390 px: preparing, then reading

```
┌──────────────────────────────────┐      ┌──────────────────────────────────┐
│ ┌──────────────────────────────┐ │      │ ┌──────────────────────────────┐ │
│ │                              │ │      │ │▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓│ │ ← scan line
│ │      (photo, dimmed)         │ │      │ │                              │ │
│ │                              │ │      │ │         (photo)              │ │
│ └──────────────────────────────┘ │      │ └──────────────────────────────┘ │
│ Getting the reader ready         │      │ Reading on this device…          │
│ One-time download. Next time it  │      │ Older phones can take up to      │
│ starts at once.                  │      │ 10 seconds.                      │
│ ████████████░░░░░░░░  1.9/4.7 MB │      │                                  │
│                         [Cancel] │      │                         [Cancel] │
└──────────────────────────────────┘      └──────────────────────────────────┘
```

### 13.3 Mobile 390 px: result

```
┌──────────────────────────────────┐
│ Your receipt        [Read another]│
│ Read in 2.4 s on this device     │ mono muted
│ ┌──────────────────────────────┐ │
│ │ ┌────────────────┐  Show     │ │
│ │ │Blue Door Bistro│  boxes [●]│ │
│ │ └────────────────┘           │ │ 240 tall, boxes drawn
│ │ ┌───────────┐   ┌──────┐     │ │
│ │ └───────────┘   └──────┘     │ │
│ │          Show full photo ⌄   │ │
│ └──────────────────────────────┘ │
│ Best guess          [Not checked]│
│ Picked from the text by simple   │
│ rules. Check them before you use │
│ them.                            │
│ Merchant                         │
│ [Blue Door Bistro              ] │
│ From line 1: Blue Door Bistro    │
│ Date                             │
│ [2026-10-21                    ] │
│ From line 3: 10/21/2026          │
│ Total                            │
│ [$               100.42        ] │
│ From line 12: TOTAL $100.42      │
│ Tax                              │
│ [$                 6.82        ] │
│ From line 10: Tax $6.82          │
│ Download all lines (.csv)        │
│ Text                    14 lines │
│  1 Blue Door Bistro              │
│  2 418 Market St, Portland OR    │
│  3 10/21/2026                    │
│  … (dotted = unsure)             │
│ ┌──────────────────────────────┐ │
│ │ Need every field and line    │ │
│ │ item? …            [Start free]│
│ └──────────────────────────────┘ │
├──────────────────────────────────┤ sticky
│ [⤓ Download CSV]  [⧉ Copy text]  │ 44 + safe area
└──────────────────────────────────┘
```

### 13.4 Mobile 320 px

Same as 390 with these changes, so nothing scrolls sideways:

- H1 `text-3xl`; the lead stays 3 to 4 lines. The mono capability line wraps; `break-words`.
- Card padding `p-4` (not `p-5`); the page gutter `px-4`.
- The sticky bar's buttons drop their icons when under 340 px (`max-[340px]:[&_svg]:hidden`), so "Download CSV" and
  "Copy text" each fit in 136 px.
- The source line under each field truncates the quoted text with an ellipsis after 28 characters (the full text is
  in the line list).
- The comparison is stacked cards (already, under 768 px).
- The progress numbers move under the bar.

### 13.5 Desktop 1440 px: idle

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ ReceiptOCR     How it works  Privacy  FAQ                       Sign in   [Start free]   │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│  · · · · · · · · · · · · · grid + glow behind intro only · · · · · · · · · · · · · · ·   │
│                                  Receipt to CSV                                   (H1)   │
│        Read a receipt photo on your device. Copy the text or download a CSV.            │
│                             No account, no upload.                                        │
│                   FREE · NO ACCOUNT · ENGLISH AND OTHER LATIN-SCRIPT RECEIPTS             │
│                                                                                          │
│      ┌──────────────────────────────────────────────────────────────────────────┐       │
│      │ ┌ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┐ │       │
│      │            (scan)  Drop a receipt photo here                             │       │
│      │ │                  JPG, PNG, WebP or HEIC photo                        │ │       │
│      │                    [ Choose a photo ]   or paste with ⌘V                  │       │
│      │ └ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┘ │       │
│      │  (rcpt) Try a sample receipt                                              │       │
│      │  (shield) Reads on this device. Your photo is never uploaded. How we know →│      │
│      │                         First read downloads the reader once: about 5 MB. │       │
│      └──────────────────────────────────────────────────────────────────────────┘       │
│                                  max-w-3xl (768) card                                    │
```

### 13.6 Desktop 1440 px: result (card widens to `max-w-6xl`)

```
      ┌──────────────────────────────────────────────────────────────────────────────────┐
      │ Your receipt   Read in 0.7 s on this device                       [Read another] │
      ├────────────────────────────────┬─────────────────────────────────────────────────┤
      │ Show boxes [●]        ⤢ zoom   │ Best guess  [Not checked]                       │
      │ ┌────────────────────────────┐ │ Picked from the text by simple rules. Check…    │
      │ │ ┌────────────────────┐     │ │ Merchant [Blue Door Bistro        ] Date [2026-10-21] │
      │ │ │ Blue Door Bistro   │◄────┼─┤ From line 1: Blue Door Bistro   From line 3: …  │
      │ │ └────────────────────┘     │ │ Total    [$        100.42] Tax  [$        6.82] │
      │ │ ┌──────────┐  ┌──────┐     │ │ From line 12: TOTAL $100.42   From line 10: …   │
      │ │ ...                        │ │ [⤓ Download CSV] [⧉ Copy text]  Download all lines (.csv)│
      │ │ (sticky, fitted)           │ │ ─────────────────────────────────────────────── │
      │ │                            │ │ Text                                   14 lines │
      │ └────────────────────────────┘ │  1 Blue Door Bistro                             │
      │                                │  2 418 Market St, Portland OR                   │
      │                                │  …                                               │
      ├────────────────────────────────┴─────────────────────────────────────────────────┤
      │ Need every field and line item?  A free account reads receipts with AI…  [Start free] │
      │ AI reading sends the photo to our servers. This page never does.                 │
      └──────────────────────────────────────────────────────────────────────────────────┘
```

Fields are a 2 × 2 grid at ≥ 1024 px and one column below.

### 13.7 Photo-check warning (all widths)

```
│ ┌──────────────┐                                         │
│ │  (thumbnail) │                                         │
│ └──────────────┘                                         │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ ⚠ This photo may not read well                       │ │ warning alert
│ │   Looks dark. More light helps.                      │ │
│ │   [Retake photo]  [Read it anyway]                   │ │
│ └──────────────────────────────────────────────────────┘ │
```

---

## 14. Light and dark

All colours are tokens; there are no literals except the overlay halos (`rgb()` with alpha, scoped by the `light:`
variant), which are a contrast device, not a brand colour.

| Element                        | Dark                          | Light                         | Ratio (computed)                                               |
| ------------------------------ | ----------------------------- | ----------------------------- | -------------------------------------------------------------- |
| Muted text on card             | `#9a9aa3` on `#141416`        | `#5f5f68` on `#ffffff`        | 6.6:1 / 6.3:1                                                  |
| Warning alert text on its tint | `#fbbf24` on warning/10       | `#a14a07` on warning/10       | 9.1:1 / 5.2:1                                                  |
| Primary on primary/5–10 tint   | `#34d399`                     | `#036c4d`                     | 8.1:1 / 5.5:1                                                  |
| Progress fill vs track         | primary on `--muted`          | same                          | 8.8:1 / 5.6:1 (≥ 3:1 needed)                                   |
| Drop zone dashed border        | `--input` `#6b6b74` on card   | `#8a8a93` on card             | 3.5:1 / 3.4:1 (≥ 3:1)                                          |
| Box overlay on a photo         | primary over a black 55% halo | primary over a white 70% halo | The halo guarantees ≥ 3:1 against the halo, whatever the photo |

- **The photo itself never changes with the theme.** Do not invert or tint it. In light theme the letterbox is
  `bg-muted` so a white receipt still shows an edge (add `ring-1 ring-border`).
- **Grid and glow**: on light, use the existing `.light .hero-aurora` treatment. Keep the grid at 0.2 opacity so the
  H1 contrast is untouched.
- **The sticky bar**: `bg-background/90` with backdrop blur, the same in both themes, with a top `border-hairline`.
- Screenshots for the PR: every state in sections 5.1 to 5.12 at 390 dark, 390 light and 1440 dark, plus the result
  at 1440 light and 320 dark.

---

## 15. Accessibility

### 15.1 Keyboard and focus order

1. Skip link ("Skip to the reader" → the tool card), then header links.
2. Tool idle: drop zone/"Choose a photo" (one tab stop: the zone is the label, the button inside is not separately
   focusable) → "Try a sample receipt" → "How we know".
3. Photo check: focus moves to the alert title; then "Retake / Choose another photo" → "Read it anyway".
4. Preparing and reading: focus moves to the status label (`tabIndex={-1}`); Tab reaches "Cancel". Escape also
   cancels.
5. Result: focus moves to "Your receipt" (`h2`, `tabIndex={-1}`). Then "Read another" → "Show boxes" → photo zoom →
   Merchant → its source → Date → source → Total → source → Tax → source → Download CSV → Copy text → Download all
   lines → line rows (each focusable; Up and Down arrows move between rows with a roving `tabIndex`, so 100 lines are
   one Tab stop) → "Show all lines" → "Start free".
6. After "Read another" or "Cancel": focus returns to the picker.

All focus rings are the `Button` primitive's `focus-visible:ring-2 ring-ring ring-offset-2`. Line rows and source
links use the same ring. The sticky bar must not hide focused fields: add `scroll-padding-bottom` equal to its
height while it shows.

### 15.2 Targets

Every control is at least 44 × 44 px under `md` (the `Button` primitive already does this). Line rows are `min-h-11`
on touch. Source links get `min-h-11 inline-flex items-center` on touch. The "Show boxes" switch has a 44 px label
hit area.

### 15.3 Live regions

- One `role="status" aria-live="polite"` region (visually hidden) owned by the tool. It announces each state:
  - "Checking the photo"
  - "Downloading the reader, 50 percent" (only at 25, 50, 75 and 100, never every tick)
  - "Reading the receipt"
  - the result summary
  - "Text copied"
  - "You're offline. Reading still works."
- Errors use `Alert variant="destructive"` (`role="alert"`, assertive). The warning alert is `role="status"`.
- The progress bar has `aria-label="Downloading the reader"` and `aria-valuetext="1.9 of 4.7 megabytes"`.

### 15.4 Semantics

- The photo `<img alt="The receipt photo you chose">`, and for the sample: `alt="Sample receipt from Blue Door
Bistro"`.
- Overlay SVG `aria-hidden="true"`.
- The text list is an `<ol aria-label="Text read from the receipt">`.
- Unsure lines carry `sr-only` ", unsure".
- The Fields panel is a `<fieldset>` with `<legend>` "Best guess, not checked".
- Inputs have visible labels (`FieldLabel htmlFor`), and the source line is linked with `aria-describedby`.
- The comparison is a real `<table>` with `<th scope>` on desktop. On mobile the stacked cards use `<dl>`.
- The drop zone: a native `<input type="file">` inside a `<label>`; drag-and-drop is an enhancement, never the only
  way. Paste is an enhancement too.

### 15.5 Other checks

- Contrast: see section 14. No text is drawn on the photo.
- 200% zoom and 400% reflow at 320 CSS px: the result stacks; there is no horizontal scroll.
- `prefers-reduced-motion`: section 12.
- Colour is never the only signal: unsure lines are dashed or dotted and have text.
- Language: `lang` on the line list is not set (the content is unknown script); the page stays `lang="en"`.

---

## 16. Edge cases

| Case                                         | Behaviour                                                                                                                                           |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Non-image file (PDF, .txt)                   | Inline `FieldError` under the picker: **"Choose a photo: JPG, PNG, WebP or HEIC. PDFs need a free account."** Nothing starts                        |
| HEIC outside Safari                          | Decode fails → the `image` error with the HEIC sentence                                                                                             |
| Huge photo (48 MP)                           | Downscaled to 2,560 px on the long side by the worker (`inputSize`); no message needed                                                              |
| Very small photo (< 300 px on the long side) | Read it, and add to the result: **"This photo is small, so some text may be missing."**                                                             |
| Long receipt (taller than 2.5 widths)        | Tiled by the pipeline. Reading time can reach 5 s on desktop: after 3 s show **"Long receipts take a little longer."**                              |
| Several files dropped                        | Read the first. Inline note: **"One photo at a time here. A free account reads up to 20 at once."** (`batchMax` from the plan table)                |
| Sideways photo                               | v1 reads as is; the result may be poor → the low-confidence state. Auto-rotate from box aspect ratios is a later improvement                        |
| Photo of a screen or not a receipt           | Lines are read; the guesses may be empty. Fields say "Not found". No "this isn't a receipt" judgement (unproven, tech research B7)                  |
| No total keyword found                       | Fallback rule with its weaker source line (section 7)                                                                                               |
| Two totals (e.g. TOTAL and TOTAL USD)        | Take the last one on the page; the source line names it                                                                                             |
| Visitor edits a field then reads another     | Edits are cleared with the result. No confirm (nothing is lost that the CSV didn't already capture), but "Read another" is not adjacent to Download |
| Tab hidden during a read                     | The worker continues; on return the result is there                                                                                                 |
| Memory pressure on old phones                | `deviceMemory ≤ 2` → the detector cap of 960 px (plan); same UI                                                                                     |
| Reader updated (new model path)              | New files download once; the copy is the same as a first run                                                                                        |
| Clipboard API missing                        | Fallback to selecting the text, with the toast from 6.5                                                                                             |
| Back button during reading                   | The page has no client routes; the back button leaves the page. No `beforeunload` prompt (there is nothing to lose)                                 |

---

## 17. Telemetry (no receipt content)

The rule is that the photo, text, boxes, field values, amounts, merchant and file name are never sent. Only fixed
tokens, counts and timings.

| Moment                       | Event                 | Properties                                                                                                                    |
| ---------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Picker or sample used        | `rtc_start`           | `source`: `camera` / `library` / `drop` / `paste` / `sample`                                                                  |
| Photo check warned           | `rtc_photo_warned`    | `issues` (tokens), `check_version`                                                                                            |
| "Read it anyway"             | `rtc_photo_proceeded` | `issues`                                                                                                                      |
| Reader ready                 | `rtc_reader_ready`    | `cold` (bool), `init_ms`, `downloaded` (bool, from transfer sizes)                                                            |
| Read finished                | `rtc_read`            | `outcome`: `ok` / `low_confidence` / `no_text` / `non_latin`; `lines` (count), `read_ms`, `fields_found` (0–4), `long` (bool) |
| Read failed                  | `rtc_error`           | `kind` (`ErrorKind` or `timeout`/`download`), `detail` (class-name code)                                                      |
| Unsupported                  | `rtc_unsupported`     | `reason` (`Unsupported` token)                                                                                                |
| Field edited (once a result) | `rtc_field_edited`    | `field`: `merchant` / `date` / `total` / `tax` (no values; this measures guess quality)                                       |
| CSV / lines CSV / copy       | `rtc_export`          | `kind`: `csv` / `lines_csv` / `copy`; `edited` (bool)                                                                         |
| Sign-up click                | `rtc_signup_click`    | `via`: `result` / `compare` / `non_latin` / `unsupported` / `closing`                                                         |
| Offline read succeeded       | `rtc_offline_read`    | none                                                                                                                          |

**Transport is decision D5.** The owner's rule bans calls to our API from signed-out pages, and Vercel's custom
events (`track()`) need the Pro plan; the project is on Hobby. Offline events are dropped, not queued.

Sign-up attribution needs no transport: the "Start free" links carry `from=receipt_to_csv&via=…`, and the existing
sign-up flow records `entry` on `signed_up` on our server after the visitor has left this page.

---

## 18. Component breakdown

New files live in `apps/web/components/receipt-to-csv/` (the page's island) unless noted. Everything builds on
`packages/ui`.

| Component                   | Built from (`packages/ui` or existing)                                                           | Notes                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `page.tsx` (server)         | `SiteHeader`, `SiteFooter`, `pageMetadata`, `jsonLdScript`, `getPlanTable`                       | Static content, comparison, privacy, tips, FAQ                                              |
| `ReceiptToCsvTool` (client) | `Card`                                                                                           | Owns the state machine; lazy-imports `lib/ocr-local/client` on the first action             |
| `PhotoPicker`               | `Button` (`lg`, `outline`, `ghost`), native `<input type="file">`                                | Touch vs fine pointer variants; drop and paste                                              |
| `PrivacyLine`               | lucide `ShieldCheck`, `Button variant="link"`                                                    | Server-safe                                                                                 |
| `PhotoCheckNotice`          | `Alert variant="warning"`, `Button`                                                              | Copy from `photoHint()`                                                                     |
| `ReaderProgress`            | New `Progress` primitive in `packages/ui` (`role="progressbar"`, tokens only)                    | First determinate bar in the system; add it to `packages/ui` so the app's upload can use it |
| `ReadingStage`              | `.scan-line` from `globals.css`, `Button variant="ghost"`                                        |                                                                                             |
| `BoxOverlay`                | Plain SVG                                                                                        | Token strokes; halos scoped by theme                                                        |
| `PhotoPanel`                | `Card`, `Switch`, `FullSizeView` (capture)                                                       | Sticky on desktop, collapsible on mobile                                                    |
| `GuessFields`               | `Field`, `FieldLabel`, `FieldDescription`, `FieldError`, `Input`, `Badge`                        | Uses the editor's `labelClass` pattern; mono inputs for amounts and dates                   |
| `TextLines`                 | `<ol>`, roving tab index                                                                         |                                                                                             |
| `ResultActions`             | `Button`, `toast`                                                                                | Sticky bar on mobile                                                                        |
| `AccountCard`               | `Card`, `Button`                                                                                 |                                                                                             |
| `OfflineChip`               | `Badge` with a success tone (add a `success` variant to `badge.tsx` if missing)                  |                                                                                             |
| `ReaderUnsupported`         | `Alert`, `<img>`                                                                                 | Static sample screenshot (light and dark versions)                                          |
| `CompareTable`              | `Table` (desktop), `Card` plus `<dl>` (mobile)                                                   | Numbers from `plan-copy.ts`                                                                 |
| Field guess rules           | `apps/web/lib/receipt-to-csv/guess.ts`, pure, tested in `tests/lib/receipt-to-csv/guess.test.ts` | Not in `packages/ocr-local` (that stays model-only)                                         |
| CSV                         | `lib/csv.ts` (export `cell`, `row`, `csvFilename`)                                               | Client-safe import                                                                          |

No prototype inline styles. The SVG's computed coordinates are attributes, not styles.

---

## 19. Engineering needs the UI depends on

1. **Download progress**: the worker protocol needs a `{ type: "progress"; id; loaded; total; phase: "download" |
"compile" }` reply. `fetchVerified` reads the body with a stream reader and counts bytes. The ORT WASM binary must
   be fetched by our code (with progress) and passed as `ort.env.wasm.wasmBinary`. Otherwise ORT fetches it and the
   biggest file has no progress.
2. **Build manifest**: total decoded bytes (for the bar) and the measured transfer size (for "about 5 MB" and the
   "of 4.7 MB" label), produced at build from the descriptor and the hashed WASM. If the CDN doesn't compress the
   WASM, the true size is about 16.7 MB, and the copy must say so. Launch gate 1 in the plan decides this; do not
   ship "about 5 MB" until it is verified.
3. **Cancel**: `dispose()` exists. Cancel during download needs the fetches to accept an `AbortSignal`.
4. **Low-confidence inputs**: `PageResult.boxes` and `lines[].conf` already exist. Enough.
5. **Auto-straighten**: reuse `detectOnBitmap` and the warp from `lib/capture/render.ts`.
6. **Sentry scrubbing** on this route, as in section 10.

---

## 20. Landing page entry point

- Hero: add a second button, **"Try it on a receipt"** (outline, `lg`, `ScanLine` icon) → `/receipt-to-csv`. It
  replaces "See how it works" (the nav already has "How it works", and two outline buttons dilute the primary).
  Order: **Start free** (primary), **Try it on a receipt** (outline).
- The mono line under the buttons stays: "No card needed · Photos and PDFs".
- FAQ on the landing page: add **"Can I try it without an account?"** → "Yes. The free receipt-to-CSV reader runs on
  your device: it reads the text and guesses the merchant, date, total and tax. A free account reads every field and
  line item with AI." with a link.
- Footer, Product column: add **"Receipt to CSV"**.
- `llms.txt` and `use-cases` pages: one link each.
- Do **not** change the hero claim or the ProductPreview: they describe the account's AI output, which stays true.

---

## 21. Final copy strings

Plain, literal and international. Sentence case. No idioms.

| Key                             | String                                                                                                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `h1`                            | Receipt to CSV                                                                                                                                                                                                     |
| `lead`                          | Read a receipt photo on your device. Copy the text or download a CSV. No account, no upload.                                                                                                                       |
| `capability`                    | Free · No account · English and other Latin-script receipts                                                                                                                                                        |
| `take_photo`                    | Take a photo                                                                                                                                                                                                       |
| `choose_photo`                  | Choose a photo                                                                                                                                                                                                     |
| `drop_here`                     | Drop a receipt photo here                                                                                                                                                                                          |
| `paste_hint`                    | or paste with ⌘V / or paste with Ctrl+V                                                                                                                                                                            |
| `formats`                       | JPG, PNG, WebP or HEIC photo                                                                                                                                                                                       |
| `try_sample`                    | Try a sample receipt                                                                                                                                                                                               |
| `privacy_line`                  | Reads on this device. Your photo is never uploaded.                                                                                                                                                                |
| `privacy_link`                  | How we know                                                                                                                                                                                                        |
| `size_first`                    | First read downloads the reader once: about {size}.                                                                                                                                                                |
| `size_warm_desktop`             | Reader ready. Reads take about a second.                                                                                                                                                                           |
| `size_warm_mobile`              | Reader ready.                                                                                                                                                                                                      |
| `sample_badge`                  | Sample receipt                                                                                                                                                                                                     |
| `sample_note`                   | This is a sample we made. Try your own receipt next.                                                                                                                                                               |
| `check_title`                   | This photo may not read well                                                                                                                                                                                       |
| `check_retake`                  | Retake photo                                                                                                                                                                                                       |
| `check_choose`                  | Choose another photo                                                                                                                                                                                               |
| `check_anyway`                  | Read it anyway                                                                                                                                                                                                     |
| `prep_title`                    | Getting the reader ready                                                                                                                                                                                           |
| `prep_sub`                      | One-time download. Next time it starts at once.                                                                                                                                                                    |
| `prep_compile`                  | Starting the reader                                                                                                                                                                                                |
| `prep_slow`                     | This is taking a while on this connection. You can wait, or try again later.                                                                                                                                       |
| `savedata_q`                    | The reader is about {size}. Download it now?                                                                                                                                                                       |
| `savedata_yes`                  | Download and read                                                                                                                                                                                                  |
| `savedata_no`                   | Not now                                                                                                                                                                                                            |
| `reading`                       | Reading on this device…                                                                                                                                                                                            |
| `reading_slow`                  | Older phones can take up to 10 seconds.                                                                                                                                                                            |
| `reading_long`                  | Long receipts take a little longer.                                                                                                                                                                                |
| `cancel`                        | Cancel                                                                                                                                                                                                             |
| `result_title`                  | Your receipt                                                                                                                                                                                                       |
| `result_time`                   | Read in {s} s on this device                                                                                                                                                                                       |
| `result_time_cold`              | Read in {s} s on this device · reader downloaded once                                                                                                                                                              |
| `read_another`                  | Read another                                                                                                                                                                                                       |
| `show_boxes`                    | Show boxes                                                                                                                                                                                                         |
| `show_full_photo`               | Show full photo                                                                                                                                                                                                    |
| `guess_title`                   | Best guess                                                                                                                                                                                                         |
| `guess_badge`                   | Not checked                                                                                                                                                                                                        |
| `guess_sub`                     | Picked from the text by simple rules. Check them before you use them.                                                                                                                                              |
| `field_merchant` … `field_tax`  | Merchant · Date · Total · Tax                                                                                                                                                                                      |
| `source_line`                   | From line {n}: {text}                                                                                                                                                                                              |
| `source_fallback`               | Largest amount near the bottom: line {n}                                                                                                                                                                           |
| `source_multi_tax`              | From line {n} ({k} tax lines found)                                                                                                                                                                                |
| `source_none`                   | Not found. Type it in if you need it.                                                                                                                                                                              |
| `source_edited`                 | Edited                                                                                                                                                                                                             |
| `undo`                          | Undo                                                                                                                                                                                                               |
| `date_ambiguous`                | Could be {a} or {b}. Check the photo.                                                                                                                                                                              |
| `err_amount`                    | Use a number, like 100.42                                                                                                                                                                                          |
| `err_date`                      | Use a date like 2026-10-21                                                                                                                                                                                         |
| `download_csv`                  | Download CSV                                                                                                                                                                                                       |
| `copy_text`                     | Copy text                                                                                                                                                                                                          |
| `copied`                        | Copied                                                                                                                                                                                                             |
| `copy_failed`                   | Couldn't copy. Select the text and copy it yourself.                                                                                                                                                               |
| `download_lines`                | Download all lines (.csv)                                                                                                                                                                                          |
| `text_title`                    | Text                                                                                                                                                                                                               |
| `text_count`                    | {n} lines                                                                                                                                                                                                          |
| `text_show_all`                 | Show all {n} lines                                                                                                                                                                                                 |
| `legend_read` / `legend_unsure` | Read · Unsure: check against the photo                                                                                                                                                                             |
| `low_title`                     | Parts of this photo were hard to read                                                                                                                                                                              |
| `low_body`                      | Some lines may be missing or wrong. Check the fields against the photo, or try a sharper, brighter photo.                                                                                                          |
| `try_another`                   | Try another photo                                                                                                                                                                                                  |
| `small_photo`                   | This photo is small, so some text may be missing.                                                                                                                                                                  |
| `none_title`                    | No text found                                                                                                                                                                                                      |
| `none_body`                     | We couldn't find any printed text in this photo. This reader handles English and other Latin-script receipts, in focus and in good light.                                                                          |
| `non_latin_body`                | We found text but couldn't read it. This reader reads Latin-script text only (such as English, Spanish or Indonesian), so Devanagari, Chinese and other scripts won't read here.                                   |
| `non_latin_upsell`              | A free account reads them with AI.                                                                                                                                                                                 |
| `unsupported_title`             | This browser can't run the on-device reader                                                                                                                                                                        |
| `unsupported_simd`              | It needs WebAssembly with SIMD, which this browser doesn't support. Try a recent Chrome, Edge, Firefox or Safari.                                                                                                  |
| `unsupported_newer`             | It needs a newer browser. Try a recent Chrome, Edge, Firefox or Safari (16.4 or later).                                                                                                                            |
| `unsupported_secure`            | It only runs on a secure (https) page.                                                                                                                                                                             |
| `unsupported_example`           | What a result looks like                                                                                                                                                                                           |
| `unsupported_upsell`            | A free account reads receipts on our servers, so it works in this browser.                                                                                                                                         |
| `err_download_t` / `_b`         | Couldn't download the reader · Check your connection and try again. Nothing was uploaded.                                                                                                                          |
| `err_integrity_t` / `_b`        | The reader didn't download correctly · We checked the files and they didn't match, so we stopped. Try again. If it keeps happening, reload the page.                                                               |
| `err_oom_t` / `_b`              | This device ran out of memory · Close other tabs or apps and try again. A smaller or cropped photo also helps.                                                                                                     |
| `err_image_t` / `_b`            | Couldn't open this photo · Try a JPG or PNG.                                                                                                                                                                       |
| `err_image_heic`                | HEIC photos open only in Safari.                                                                                                                                                                                   |
| `err_timeout_t` / `_b`          | Reading took too long · This device may be busy. Try again, or use a smaller photo.                                                                                                                                |
| `err_runtime_t` / `_b`          | Something went wrong while reading · Try again. If it keeps happening, reload the page.                                                                                                                            |
| `try_again` / `reload`          | Try again · Reload page                                                                                                                                                                                            |
| `wrong_type`                    | Choose a photo: JPG, PNG, WebP or HEIC. PDFs need a free account.                                                                                                                                                  |
| `one_at_a_time`                 | One photo at a time here. A free account reads up to {batchMax} at once.                                                                                                                                           |
| `offline_cold`                  | You're offline. The reader needs a connection the first time it loads (about {size}).                                                                                                                              |
| `offline_warm`                  | You're offline. Reading still works: it runs on this device.                                                                                                                                                       |
| `noscript`                      | The reader runs in your browser and needs JavaScript. Everything else on this page works without it.                                                                                                               |
| `boundary`                      | The reader couldn't start. Reload the page to try again.                                                                                                                                                           |
| `upsell_title`                  | Need every field and line item?                                                                                                                                                                                    |
| `upsell_body`                   | A free account reads receipts with AI: merchant, date, every line item, tax, service charge and total, with checks that the numbers add up. It keeps them in a searchable history and exports them all as one CSV. |
| `upsell_fine`                   | AI reading sends the photo to our servers. This page never does.                                                                                                                                                   |
| `start_free`                    | Start free                                                                                                                                                                                                         |
| `compare_title`                 | This free reader, or a free account                                                                                                                                                                                |
| `privacy_title`                 | Your photo stays on this device                                                                                                                                                                                    |
| `privacy_1`                     | The reader is a small text-recognition model that your browser downloads once and runs itself.                                                                                                                     |
| `privacy_2`                     | Your photo, its text and the fields you edit stay in this tab. We don't upload, store or see them.                                                                                                                 |
| `privacy_3`                     | Close the tab and they're gone. Nothing is saved on this device either.                                                                                                                                            |
| `privacy_4`                     | We count page visits without cookies, and anonymous events such as "a read finished in 0.7 s". Never the photo, its text or any amount.                                                                            |
| `check_title_box`               | Check it yourself                                                                                                                                                                                                  |
| `check_offline`                 | Load the reader once, then turn off Wi-Fi and mobile data. Read another receipt: it still works.                                                                                                                   |
| `check_network`                 | Or open your browser's developer tools, go to the Network tab and read a receipt. No request carries your photo.                                                                                                   |
| `tips_title`                    | Tips for a good read                                                                                                                                                                                               |
| `tip_1` … `tip_3`               | Lay the receipt flat on a dark surface. · Use even light, with no glare on the paper. · Fit the whole receipt in the frame, edges included.                                                                        |
| `credit`                        | Text recognition by SumoOCR tiny (Docsumo), based on PaddleOCR. Apache License 2.0. Notices                                                                                                                        |
| `closing`                       | Want every field and line item? · Start free                                                                                                                                                                       |

**FAQ** (visible and in `FAQPage`):

1. **Is it really free?** Yes. There's no account, no email and no limit. It runs on your device, so it costs us
   nothing per read.
2. **Is my receipt uploaded?** No. The reader runs in your browser. Your photo and its text stay in this tab and are
   gone when you close it. You can check: turn off your connection after the reader loads, and it still reads.
3. **What does it read?** Every line of printed text, with a best guess at the merchant, date, total and tax. It
   doesn't read line items into columns or check that the numbers add up; a free account does.
4. **Which languages work?** English and other languages written in the Latin alphabet. It doesn't read Devanagari,
   Chinese, Arabic or other scripts yet.
5. **Why is the first read slower?** Your browser downloads the reader once (about {size}). After that it starts at
   once, and a read takes about a second on a laptop and a few seconds on a phone.
6. **How accurate is it?** On clear photos it reads most text correctly, but it can miss faded or crumpled lines and
   split a number in two. The best guesses are simple rules, so check them against the photo.
   (Add a measured number only when one exists for phone photos; product standards.)
7. **What reads the receipt?** SumoOCR tiny, an open text-recognition model by Docsumo based on PaddleOCR, released
   under the Apache License 2.0. Notices
8. **Does the CSV open in Excel or Google Sheets?** Yes. It's a standard UTF-8 CSV with one row: merchant, date,
   currency, tax and total.

---

## 22. Self-critique of this draft (design-critique)

The first draft was reviewed against the critique framework. These are the changes made after it.

### Overall impression

The page does one job, honestly, and above the fold. The biggest risk was that the free result looks weak next to
competitors who show fields and items. The answer is to make what we do show excellent (boxes, sources, edits) and
to say plainly what the account adds.

### Usability

| Finding (first draft)                                                                          | Severity | Change made                                           |
| ---------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------- |
| Fields showed values with only a "Best guess" label; nobody could tell why a number was picked | Critical | Source line per field, linked to the box (6.4)        |
| The download started on page load "to feel instant": 5 MB without consent on phones            | Critical | Start on the first action; Save-Data confirm (4, 5.4) |
| The text list was a scrolling inner panel on mobile                                            | Moderate | No nested scroll; "Show all lines" (6.3)              |
| Copy and CSV were at the bottom on mobile, under 40 lines of text                              | Moderate | Sticky bar once the fields show (6.5)                 |
| The sample used a canned result                                                                | Moderate | The sample runs the real reader (5.2, D1)             |
| An "unsupported" state offered "Try a sample", which needs the reader                          | Moderate | A static screenshot instead (5.10)                    |
| A currency field was a guess that looked authoritative                                         | Minor    | Currency only as a read prefix; no field (6.4)        |

### Visual hierarchy

- **What draws the eye first**: the H1, then the primary "Take a photo"/drop zone. Correct.
- **Reading flow (result)**: photo → fields → actions → text → account. The account card comes last, so it never
  competes with Download.
- **Emphasis**: one filled button per view (the primary action of that state). In the result it is "Download CSV";
  "Start free" in the account card is the second filled button, but it is far below and visually separated by the
  tinted card. Acceptable; check in screenshots.

### Consistency

| Element        | Risk                               | Rule                                                      |
| -------------- | ---------------------------------- | --------------------------------------------------------- |
| Warnings       | A new set of photo-check words     | Reuse `photoHint()` strings                               |
| CSV            | A new column naming                | A subset of `RECEIPT_HEADERS`; `csvFilename`              |
| Glow and grid  | Behind the tool, lowering contrast | Behind the intro only                                     |
| Status colours | Red for "unsure"                   | Warning tone and dashes; destructive only for real errors |

### Accessibility

Contrast pairs pass (section 14). Targets are 44 px. The live region is throttled. The overlay is decorative, with
the list as its accessible twin.

### What works well

- The offline chip turns a claim into something the visitor can see.
- The timing line ("Read in 0.7 s on this device") is quiet proof that is true by construction.
- The upsell is about real gaps (items, checks, scripts, history), and it is honest that the account uploads.

### Remaining risks (watch in the build review)

1. **Download size**: if the WASM isn't compressed on the CDN, it is 16.7 MB and the copy must change. That is a
   launch gate, not a design detail.
2. **Low-end phones**: 4.6 s estimated, up to 10 s. The "Older phones…" line covers it, but if the median is over
   8 s, the plan says keep the page and add the note. The design holds either way.
3. **Guess quality**: unmeasured. Ship the `rtc_field_edited` signal (if telemetry ships) to tune the rules.

---

## 23. Decisions for the owner (recommended answer first)

- **D1. Sample image.**
  - **Recommended**: a photo (not a flat render) of a printed synthetic receipt we make, run through the real reader.
    It looks real, has no licence or personal-data risk, and shows true speed.
  - Fallback at launch: `packages/bench/fixtures/usd-tip.png` (synthetic, ours).
  - Not recommended: a CC photo from `fixtures-real` (it needs credit on the page, and some have blurred fields).
- **D2. Hero button.**
  - **Recommended**: "Try it on a receipt" replaces "See how it works" on the landing hero.
  - Alternative: add it as a third button. Not recommended, because it dilutes the primary.
- **D3. Crop UI.**
  - **Recommended**: no crop UI in v1. Auto-straighten only when `detectQuad` is confident.
  - Alternative: reuse the capture crop editor (adds weight and a step).
- **D4. Guessed fields.**
  - **Recommended**: merchant, date, total and tax only. Currency only as a read prefix. No line items.
  - Alternative: a "Numbers found" list. Not recommended: it is noisy and adds little beyond the text.
- **D5. Telemetry transport.** The rule "never call our API" conflicts with in-page events. Vercel custom events need
  the Pro plan.
  - **Recommended**: v1 sends no tool events. Measure with Vercel page views and the `from`/`via` parameters on
    sign-up links (recorded server-side at sign-up). Revisit when the Vercel plan changes, or allow one narrow
    exception: a first-party `navigator.sendBeacon` of the token-only events in section 17. That exception would be
    your call, since it touches your rule.
  - If v1 sends no events, drop the `privacy_4` sentence about events.
- **D6. Offline after reload.**
  - **Recommended**: v1 offline works within the open tab only (the honest proof). Later, precache the page and its
    chunks in the service worker so it opens offline too.
  - Alternative: precache now. Not recommended: it adds service-worker risk to a marketing page before launch
    metrics exist.
- **D7. Save-Data confirm.**
  - **Recommended**: ask only when the browser says Save-Data or 2G. Never ask otherwise.
  - Alternative: always ask before the first download. Not recommended: friction for most visitors.
- **D8. Size claim.**
  - **Recommended**: show the measured transfer size from the build manifest, and launch only after the plan's gate
    1 shows the CDN compresses the WASM (about 4.7 MB).
  - If it isn't compressed, fix the serving before launch rather than print "about 17 MB".
- **D9. CSV BOM.**
  - **Recommended**: add a UTF-8 BOM to this page's CSV and to the app's export in a follow-up, for Excel on Windows.
  - Alternative: no BOM, matching the app today (accented merchants break in Excel).
- **D10. Nepali/Devanagari toggle (later).**
  - **Recommended**: when the model exists, add an opt-in "Read Devanagari too (+7.9 MB)" switch under the picker,
    off by default and shown with its size. The non-Latin hint (5.9) offers it inline.
  - Not before the model is measured.
