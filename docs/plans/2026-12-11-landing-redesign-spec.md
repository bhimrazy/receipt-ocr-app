# Spec: landing page redesign

Status: proposal for the owner (design critique gate). No app code has changed.

Scope: the public home page `/` (`apps/web/app/page.tsx`, `apps/web/components/landing-page.tsx`,
`hero-floating-receipts.tsx`, `hero-parallax.tsx`, `product-preview.tsx`). The header, footer, pricing cards
(`plan-card.tsx`) and FAQ data (`lib/home-faqs.ts`) are reused and only restyled where noted.

Method: screenshots of `origin/main` at `5e4da14` on a local `next dev` with no database (the plan table
falls back to `DEFAULT_PLANS`, the newsletter section is off), at 1440 and 390 in dark and light, plus a tab-order,
tap-target and heading audit with Playwright. References were read as page text and HTML, not rendered, so their
visual claims are marked as inferred.

## 1. Summary

The page is honest, accessible and fast to first paint, but it does not show the product's one idea (a messy receipt
photo becomes checked, exportable data) in the first screen, and below the fold it repeats the same icon card 13
times. The fix is mostly composition and copy, not a new visual language.

Recommendation: **Direction B, "The receipt is the proof"**, shipped in two PRs. PR 1 (hero, proof section, trims)
carries every fix from Direction A, so the owner gets the polish even if PR 2 never ships.

## 2. Ranked critique (most impact first)

| #   | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Evidence                                            | Severity    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----------- |
| 1   | **The first screen never shows the transformation.** At 1440 the hero is text plus three decorative tilted cards; the real product preview starts at y 680 and is cut off by the fold. At 390 the first screen is text and buttons only; the phone mock starts at the fold. The preview's left pane is a clean monospace "receipt" that looks like the right pane, so even when seen it does not read as photo to data.                                                                                                                                   | `s-1440-dark-00.png`, `s-390-dark-00.png`           | High        |
| 2   | **Proof is filler.** The strip under the preview styles four non-numbers ("Line items", "Checks", "CSV export", "$0") as big monospace metrics. It reads as a stats bar with no stats. The page's real, checkable proof is buried: the no-account reader (hero button and last FAQ), the Needs review checks (a card paragraph), location-data removal (a card paragraph), duplicate detection (absent), and the public source code (footer only).                                                                                                        | `s-1440-dark-01.png`; `landing-page.tsx` `stats`    | High        |
| 3   | **Headline is jargon and the "who" is missing.** "Receipts to structured data" suits developers; freelancers and bookkeepers do not think in "structured data". The badge "Free to start", the button "Start free" and the line "No card needed" say the same thing three times in one screen. The footer already has the better line: "Receipts in, spreadsheet out."                                                                                                                                                                                    | hero                                                | High        |
| 4   | **Long and flat below the fold.** 6,212 px at 1440 (6.9 screens) and 9,960 px at 390 (11.8 screens). 13 cards share one pattern (icon tile, bold title, two grey lines) at equal weight: 6 features, 3 steps, 4 audiences. "Upload, extract, export" is said in the subhead, the features heading, the steps heading and the closing CTA. The nav lists How it works before Features; the page has them the other way round.                                                                                                                              | `s-390-*`, heading audit                            | Medium-high |
| 5   | **Generic "AI SaaS" visuals; the receipt motif is under-used.** Gradient headline, drifting aurora, glowing pill, tilted parallax cards and icon-in-a-square cards could be any product. The strongest assets (monospace data, dashed rules, the Totals match chip, the camera's edge outline) appear only inside the small preview. In light mode the gradient runs emerald to teal to cyan, which dilutes the one-accent rule, and the blurred orbs show faint rings behind the stats strip.                                                            | `s-1440-light-01.png`                               | Medium      |
| 6   | **Real brand names in examples.** Whole Foods, Starbucks and Shell appear in the hero cards and preview. For a public, international-first page this hints at a relationship that does not exist and reads US-only. Use invented merchants and at least one non-USD example.                                                                                                                                                                                                                                                                              | `hero-floating-receipts.tsx`, `product-preview.tsx` | Medium      |
| 7   | **Mobile is a long scroll that hides the mobile feature.** The camera with edge detection and auto crop, the reason to use this on a phone, is never shown. Six stacked feature cards take about 2.5 screens. The phone mock inside a phone frame costs a full screen and shows the same list as the desktop preview.                                                                                                                                                                                                                                     | `s-390-dark-01..03`                                 | Medium      |
| 8   | **Copy is careful but heavy.** Feature text is long and repeats itself ("Lines whose numbers don't add up are marked, and receipts with a missing total or date, or totals that don't add up, get a Needs review flag"). Section labels are generic ("What you get", "Questions, answered"). The FAQ "How accurate is the extraction?" does not answer accuracy; it describes the checks. "Pile of receipts" is mildly idiomatic. Secondary buttons change name every time: "Try the free reader", "See how it works", "Explore features", "See pricing". | `landing-page.tsx`, `lib/home-faqs.ts`              | Medium      |

Smaller findings (fix in the same PRs):

- **Accessibility.** Focus rings show on every tab stop tested. No horizontal overflow at 390. There is no skip link
  on `/` (the app and admin layouts have one; first tab stop here is the logo). The header "Sign in" link is 42 px
  wide at 390 and footer "FAQ" and "Terms" are 26 and 39 px wide (height is 44, so WCAG 2.5.8 passes, the 44 px
  house rule does not). The product preview is read aloud as if it were real data: give it a caption, "Example of
  a scanned receipt". In the "Who it's for" grid three cards are links and "Developers" is not, so one card has no
  hover and no target.
- **Performance.** LCP is the h1, and its entrance animates transform only, which is right. The costs are paint,
  not bytes: a 780 px element with `blur(56px)` animating for 18 s, a second orb with `blur(160px)` animating, three
  floating cards with `backdrop-blur-xl` and infinite float, and a parallax client island. On the low-end Android
  phones the Nepal market uses, that is steady GPU work for decoration. The on-device reader (about 4.9 MB) is
  correctly not loaded on `/`; keep it that way.

What works and must stay: claims match the product (`docs/product-standards.md`), tokens with tested contrast in
both themes, preview totals computed from the line items (`previewTotals`), native `<details>` FAQ with matching
JSON-LD, plan numbers read from the plan table, 44 px header and menu targets, reduced-motion handling.

## 3. References and patterns worth borrowing

Read 2026-12-11 from page text and HTML; layouts are inferred where noted.

| Reference | What they do                                                                                                                                                           | Borrow                                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Mindee    | Hero visual: sample files flow into an API box and come out as JSON with confidence scores; one receipt is labelled "skewed". "No credit card required" under the CTA. | Input and output in one picture. A label that shows the pre-processing (our "Edges found, cropped").            |
| Veryfi    | An annotated document with flags and a verdict badge; a distinct angle ("catch fraud") instead of "OCR".                                                               | One annotated example that tells a story: our Needs review case with the reason in words.                       |
| Taggun    | A numbered upload, OCR, JSON flow; live demo buried at about 60% of the page; very long.                                                                               | The plain three-step flow. Avoid: burying the try-it and repeating sections.                                    |
| Resend    | One primary CTA; a live "send" box that prints real responses; very short headings.                                                                                    | One primary button; the free reader as the live proof; monospace only for data (CSV, field labels).             |
| Linear    | Two-part headline; lifecycle stages; status badges such as "Beta".                                                                                                     | Capture, Check, Export as stages; "Coming" badges for planned work so nothing is over-claimed.                  |
| Supabase  | One short section per capability with an identical layout; countable facts instead of vague stats; "Open source" as trust.                                             | Countable facts we can back up (fields read, export formats, plan limits from the table); open source as proof. |

Cross-cutting: the strongest document-AI heroes show a document and its extracted fields side by side in the first
viewport. Dev tools keep headings in sans and use monospace only for data. Proof without logos comes from
demonstration, specifics and openness. Anti-patterns: decorative floating cards, stats with no numbers, two
equal-weight CTAs, pages that repeat themselves.

## 4. Direction A: Tighten (polish the current design)

Same centred layout, same visual language. Fixes findings 1 to 8 with the smallest change.

Section order (6 sections, down from 9):

1. **Hero**, centred. The badge goes. Floating cards and parallax go. The product preview moves up so its top third
   sits inside the first viewport at 1440 (overlap the hero by about 120 px) and its left pane becomes a photo of a
   synthetic receipt with edge-detection corners, not a second text list.
2. **Proof band** replaces the stats strip: four facts we can back up, each with a link where one exists (see
   copy below).
3. **How it works**, three steps, each with a small product crop (camera outline, Needs review chip, CSV row) in
   place of the 01/02/03 tiles.
4. **Features** become a two-column list without cards (icon inline, title, one sentence): six items at half the
   height. "Who it's for" folds into a single row of four links under it.
5. **Pricing** unchanged.
6. **FAQ** unchanged, then a closing CTA without the second button.

Hero copy (A):

```
Receipts in. Spreadsheet out.
Take a photo or upload a PDF. ReceiptOCR reads the merchant, date, line items, tax
and total, checks that the numbers add up, and exports it all to CSV.
[ Start free -> ]   [ Try it without an account ]
Free plan · No card needed · Photos and PDFs
```

ASCII, 1440:

```
 [#] ReceiptOCR        How it works  Features  Pricing  FAQ        Sign in  (Start free)
 ------------------------------------------------------------------------------------
                         Receipts in. Spreadsheet out.
              Take a photo or upload a PDF. ReceiptOCR reads the ...
                  (Start free ->)   ( Try it without an account )
                     Free plan · No card needed · Photos and PDFs
        +---------------------------------------------------------------+
        | [photo, tilted, green corner marks] | Extracted data  [ok Totals match]
        |  Edges found · cropped              | MERCHANT       Blue Door Bistro |
 ======= fold ================================================================
```

Proof band (A), four cells:

```
 ON YOUR DEVICE           CHECKED               PRIVATE                  OPEN SOURCE
 Try it without an        Amounts that don't    Camera location data     The code is public
 account. Your photo      add up go to Needs    is removed before        on GitHub.
 is not uploaded. ->      review.               upload.                  Source on GitHub ->
```

Effort: S to M, one PR. Risk: low. Ceiling: it will look tidier but still like a template.

## 5. Direction B: The receipt is the proof (recommended)

Left-aligned hero with the transformation on the right, a paper-receipt motif for examples, emerald reserved for
"checked" states, and the page cut to seven sections built around demonstration.

### Visual treatment

- **Accent as meaning.** Emerald marks primary actions and passed checks (Totals match, edge corners, links).
  Amber (`--warning`) marks things to review. No gradient text; the second headline line is solid `--primary`.
- **Paper for examples.** Example receipts are drawn as thermal paper: off-white surface, monospace, dashed rules,
  a torn bottom edge. Paper keeps light colours in both themes, so status colours on paper use the light-theme
  values (`#a14a07` warning, `#036c4d` primary); add `--paper`, `--paper-ink` and `--paper-rule` tokens to
  `packages/ui/src/styles.css` rather than hard-coding them.
- **Monospace for data only**: field labels in caps with 0.12em tracking, amounts, CSV, file names. Headings and
  body stay in DM Sans.
- **Background**: the 64 px grid stays in the hero only, masked to the right half behind the visual. One static
  radial glow behind the visual; no animated aurora, no orbs, no floating cards, no parallax.
- **Motion**: one entrance on load for the hero visual (CSS only, under 1.2 s, then still): the corner marks snap
  to the receipt edges, then the field rows appear top to bottom. Off under `prefers-reduced-motion`. Text never
  starts at opacity 0 (keeps LCP on the h1).
- **Rhythm**: sections at `py-24` desktop and `py-16` phone, one heading size per level (h2 `text-4xl` / `text-3xl`
  on phone), left-aligned section headings (centred only for the closing CTA).

### Sections

| #   | Section                                      | Content                                                                                                                                                                                                    | Replaces                             |
| --- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| 1   | Hero                                         | Copy left, transformation right: synthetic photo with edge corners, Extracted data panel, CSV row. Phone: copy, full-width buttons, then a compact visual (thumbnail and fields, no item list).            | Hero, floating cards, preview, stats |
| 2   | Checked, not just read                       | One paper receipt with the Needs review case, using the app's own wording, beside a 2x2 fact grid (on device, location data removed, export any time, open source).                                        | Features cards 2 and 3, stats        |
| 3   | Capture, Check, Export                       | Three columns (stacked on phone), each a real UI crop with synthetic data: camera sheet with the edge outline; review screen with a Needs review reason; Receipts list with Export CSV. One sentence each. | How it works, features 1, 4, 5       |
| 4   | For freelancers, bookkeepers and small teams | Three short rows, each linking to its `/use-cases` page, plus one line on shared workspaces. "Developers" goes until there is an API or a developer page to link.                                          | Who it's for, feature 6              |
| 5   | Pricing                                      | Unchanged cards. Headline shortened.                                                                                                                                                                       | Pricing                              |
| 6   | FAQ                                          | Unchanged mechanics; accuracy answer reworded (below).                                                                                                                                                     | FAQ                                  |
| 7   | Closing CTA                                  | Paper receipt "tear-off" card: one button.                                                                                                                                                                 | Closing CTA                          |

Target length: about 4,600 px at 1440 and about 7,000 px at 390 (from 6,212 and 9,960).

### Copy drafts

Hero:

- Eyebrow (mono): `RECEIPT PHOTO -> CSV`
- H1: **Receipts in. Spreadsheet out.**
- Subhead: Take a photo or upload a PDF. ReceiptOCR reads the merchant, date, line items, tax and total, checks that
  the numbers add up, and exports it all to CSV.
- Primary: **Start free** (to `/sign-up`). Secondary: **Try it without an account** (to `/receipt-to-csv`; falls
  back to "See how it works" when the reader is off, as today).
- Microcopy: `Free plan · No card needed · Photos and PDFs`
- Visual labels: `Edges found · cropped`, `Extracted data`, `Totals match`, `receipts.csv`, `Export`.
- Phone caption under the thumbnail: "Point your camera. The receipt is found and cropped for you."

Section 2:

- Eyebrow: `CHECKED, NOT JUST READ`
- H2: **See what needs a second look before it reaches your books**
- Body: Lines and totals are added up for you. When they disagree, or the total, date or currency is missing, the
  receipt goes to Needs review with the reason in plain words.
- Example note (the app's own string from `lib/receipt-checks.ts`): "The amounts add up to 23.60, but the total says
  26.30. Check the numbers against the photo."
- Facts: "Try it without an account. The free reader runs in your browser. Your photo is not uploaded." /
  "Location data removed. Photos are re-encoded before upload, which drops camera location data." / "Export any
  time. One receipt or your whole filtered history, as one CSV." / "Read the code. The source is public on GitHub."

Section 3:

- H2: **From photo to spreadsheet in three steps**
- Capture: "Take a photo, or add up to {batchMax} photos or PDFs at once. The camera finds the receipt's edges and
  crops it."
- Check: "Merchant, date, items, tax and total land in fields you can edit. Anything that doesn't add up is marked."
- Export: "Search and filter your history, then download one CSV for your spreadsheet."

Section 4: H2 **Made for the people who keep the books**. Rows: Freelancers ("Keep expenses in order without typing
receipts by hand."), Bookkeepers ("Tax and totals for every receipt in one CSV, with a Needs review filter."), Small
teams ("Invite up to {members} people on the free plan. Everyone adds to one history.").

FAQ change: "How accurate is the extraction?" answer: "No reader gets every receipt right, so every receipt is
checked: when amounts don't add up, or the total, date or currency is missing, it goes to Needs review with the
reason. You can correct any field before you export."

Closing CTA: H2 **Your next receipt could be a spreadsheet row**, one button **Start free**, microcopy from the hero.

Pricing headline when checkout is closed: **Free to start. Pro opens soon.** (shorter than today's two-line heading;
the subhead keeps the prices).

Every number in copy reads from the plan table (`batchMax`, `membersPerWorkspace`), never typed in.

### Mockups

HTML mockup of the hero and section 2 (scratch, not committed), using the real token values:
`/private/tmp/claude-501/s/029059737072/scratchpad/mockup/direction-b.html`, rendered to `b@1440-dark.png`,
`b@1440-light.png`, `b@390-dark.png`, `b@390-light.png` in the same folder. No horizontal overflow at 390.

ASCII, hero at 1440:

```
 [#] ReceiptOCR        How it works  Features  Pricing  FAQ        Sign in  (Start free)

  RECEIPT PHOTO -> CSV                          +-----------------------------+
                                     .-------.  | Extracted data [ok Totals match]
  Receipts in.                      |/ photo \| | MERCHANT     Blue Door Bistro |
  Spreadsheet out.   (emerald)      |  tilted | | DATE               2026-10-21 |
                                    |\_______/| | CURRENCY                  USD |
  Take a photo or upload a PDF ...   [Edges found · cropped]  TAX   $6.82 |
                                                | Mushroom Risotto   1   22.00 |
  (Start free ->) ( Try it without an account ) | Total               $100.42 |
  Free plan · No card needed · Photos and PDFs  +-----------------------------+
                                             +-- receipts.csv ------- Export v --+
                                             | merchant,date,currency,tax,total |
                                             | Blue Door Bistro,2026-10-21,USD,..|
                                             +----------------------------------+
```

ASCII, hero at 390 (first screen ends after the buttons; the visual starts just below):

```
 [#] ReceiptOCR            (Start free) [=]
 RECEIPT PHOTO -> CSV
 Receipts in.
 Spreadsheet out.
 Take a photo or upload a PDF. ...
 [          Start free ->          ]
 [   Try it without an account     ]
 Free plan · No card needed · Photos ...
 [thumb] Edges found · cropped
         Point your camera. ...
 +- Extracted data ---- ok Totals match -+
 | MERCHANT          Blue Door Bistro    |
 | Total                       $100.42   |
 +---------------------------------------+
 | receipts.csv                Export    |
```

ASCII, section 2 at 1440:

```
 CHECKED, NOT JUST READ
 See what needs a second look before it reaches your books
 Lines and totals are added up for you. ...

 +~~ paper ~~~~~~~~~~~~~~~~~~~~~~~~~~~+   +---------------+---------------+
 | CORNER CAFE        [! Needs review] |   | ON YOUR DEVICE| PRIVATE       |
 | Flat white      2 x 4.50 =  9.00    |   | Try it without| Location data |
 | Croissant       3 x 3.20 =  9.60    |   | an account -> | removed       |
 | Orange juice    1 x 5.00 =  5.00    |   +---------------+---------------+
 | [TOTAL                      26.30]  |   | YOURS         | OPEN SOURCE   |
 | The amounts add up to 23.60, but    |   | Export any    | Read the code |
 | the total says 26.30. ...           |   | time          | GitHub ->     |
 +vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv+   +---------------+---------------+
```

Note for the build: in the mockup the data panel covers the right edge of the photo. In the real hero the photo's
TOTAL line must stay visible, so the panel overlaps only the photo's top-right corner.

## 6. Recommendation

Direction B, in two PRs:

- **PR 1, hero and proof** (M): new hero (`components/landing/hero.tsx`, server component, CSS-only entrance),
  section 2, removal of `hero-floating-receipts.tsx`, `hero-parallax.tsx`, the stats strip, the aurora and orb
  animations on `/`; synthetic merchants everywhere; skip link; copy changes; preview caption. This alone fixes
  findings 1, 2, 3, 5, 6 and most of 8.
- **PR 2, the rest** (M): section 3 with real UI crops, section 4, compact features, closing CTA, nav order. Fixes
  4 and 7.

Why B over A: A fixes the defects but keeps a layout that does not explain the product without scrolling. B puts the
product's own output (fields, checks, CSV) in the first viewport, which is what the strongest document-AI pages do,
and turns the checks, the product's real difference, into the proof. Both are reversible: no data, routes or
dependencies change.

## 7. Build notes for the engineer

- Tokens only. New tokens: `--paper`, `--paper-ink`, `--paper-rule`, `--paper-warning`, with contrast pairs added
  to `theme-contrast.test.ts` (ink and warning on paper at 4.5:1 or more).
- Reuse `Button`, `Card` from `packages/ui`; the data panel reuses the `ConfidencePill`/`Totals` pieces of
  `product-preview.tsx` (move them into the new hero file).
- Example data: invented merchants only; totals computed in code as `previewTotals` does today so the example always
  adds up. The hero photo is a synthetic receipt image like `public/receipt-to-csv/sample-receipt.png`, served
  through `next/image` with explicit size and `priority`, AVIF or WebP under 40 KB, `alt=""` (the visual has an
  `aria-label` / caption: "Example: a receipt photo and the data read from it").
- States: reader on or off (secondary button label and target as today); checkout open or closed (pricing copy as
  today); signed-in hint (header CTA as today); reduced motion (no entrance); standalone (hidden as today).
- Sizes: hero h1 `text-6xl` at `lg` (64 px), `text-[42px]` at 390, `leading-[1.02]`, `tracking-tight`; subhead
  18/16 px at 1.65; buttons `size="lg"` 48 px high, full width below `sm`; visual column at least 520 px wide at
  1440 and hidden item list below `sm`.
- Accessibility: skip link to `#main`; all targets 44 by 44 (pad "Sign in" and footer links); the example is not
  focusable; status chips carry text, not colour alone; amber on paper uses the light value in both themes.
- Performance budget on `/`: no new client component (the hero is server-rendered; the entrance is CSS); remove the
  parallax island; no `backdrop-filter` and no infinite animation in the first viewport; nothing from
  `packages/ocr-local` imported. Check LCP and CLS with a production build (`next build && next start`) before and
  after, at 390 with 4x CPU throttle.
- Screenshots for the PR: `node scripts/screenshot.mjs --out <scratch> --base <url> --theme dark|light /` at 1440
  and 390.

## 8. Claims audit

Every claim in the drafts above, and where the product backs it:

| Claim                                                         | Source                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Reads merchant, date, line items, tax, total                  | `packages/ai/src/schema.ts`                                                    |
| Currency read or inferred; "No currency" review reason        | `schema.ts` `currency`; `core/src/review-reasons.ts`                           |
| Amounts that don't add up go to Needs review, with the reason | `review-reasons.ts` `totals_mismatch`; `lib/receipt-checks.ts`                 |
| Camera finds edges and crops                                  | `components/capture/` (`use-steady-outline`, `outline-overlay`, `crop-editor`) |
| Photos and PDFs, up to `batchMax` at a time                   | `lib/home-faqs.ts`; plan table                                                 |
| Free reader runs in the browser, photo not uploaded           | `app/receipt-to-csv/page.tsx`; plan 2026-12-04                                 |
| Location data removed on upload                               | current feature copy, "Private by design"                                      |
| Export one receipt or the filtered history as CSV             | `lib/home-faqs.ts`                                                             |
| Source public on GitHub                                       | footer link                                                                    |
| Free plan, no card, members per workspace                     | plan table (`DEFAULT_PLANS` as fallback)                                       |

Not claimed: accuracy figures, speed figures, languages, customer counts, logos, testimonials, an API.

## 9. Owner decisions (recommendation first)

1. **Direction.** (a) B in two PRs; (b) A only; (c) B hero (PR 1) now, decide on PR 2 after seeing it.
2. **Hero visual.** (a) Static example with a one-time CSS entrance; (b) fully static; (c) a live drop zone in the
   hero that runs the on-device reader (adds about 4.9 MB on first use and a client island to `/`).
3. **Headline.** (a) "Receipts in. Spreadsheet out."; (b) "Turn receipt photos into clean CSV"; (c) keep "Receipts
   to structured data".
4. **Open source as proof.** (a) Yes, in section 2 with the GitHub link; (b) footer only, as today.
5. **Nepal on the home page.** (a) FAQ only: one question on Nepali (Bikram Sambat) dates, once the date handling
   is confirmed on the benchmark; (b) an example receipt in NPR in section 3; (c) not on the home page.
6. **Example merchants and currency.** (a) Invented merchants, one USD and one EUR or NPR example; (b) invented
   merchants, USD only.
7. **Product crops in section 3.** (a) Screenshots of the real app with a seeded synthetic workspace, refreshed by a
   script; (b) coded mock components like today's preview (no drift from real UI is checked).
