# Design critique: `/receipt-to-csv` and its landing entry points (PR #325)

Date: 2026-12-04. Reviewer: principal-designer. Mode: critique (read-only on code).

Sources of truth: [decisions](../design/receipt-to-csv-decisions.md) (wins on conflicts),
[spec](../design/receipt-to-csv-spec.md), [second opinion](../design/receipt-to-csv-spec-review.md),
[product standards](../../product-standards.md).

## How it was checked

- The engineer's 44 screenshots (`next dev`; the dev indicator and the sticky header over element crops are
  artifacts and are not counted below).
- Live, on `next dev` from the PR worktree, with headless Playwright: 390 px with touch emulation (so the
  `pointer: coarse` picker shows) and 1440 px, in light and dark. The on-device reader runs headless: the sample
  reads in about 0.4 s after a 1.8 s first load.
- Synthetic images only, made in the browser: a clean receipt, the same receipt darkened, a sparse two-line
  receipt, a blank sheet, and a fake PDF.
- Checked: horizontal overflow (0 px at 390 and 1440 in every state), tap targets under 44 px, tab order, the
  accessibility tree of the result, field validation, and contrast computed from the theme tokens.

## Overall impression

The page is in good shape. It is honest about what it does, the result is calm and readable, the privacy story is
credible, and the sign-up pitch is present without being pushy. Two things stop it passing the gate. The source line
under Total and Tax points at the label ("From line 18: TOTAL"), not the amount, so the trust feature fails on the
bundled sample every visitor sees first. And the warning alert body is under AA contrast in light.

## Ranked findings

### Blockers

1. **Total and Tax source lines show the label, not the amount.**
   Live sample, 390 and 1440 (`sample-*.png`): "From line 18: TOTAL" and "From line 14: Tax". Line 19 holds
   `$100.42`, but it is neither named nor boxed. The spec (6.4) asks for "From line 18: TOTAL $100.42". The second
   opinion calls this "the trust feature; keep it whole". On the sample, a visitor who checks the total sees a word
   and no number.
   Change: when the amount comes from the line after the label, `guess.ts` should also return that line's index.
   `sourceOf` (`apps/web/lib/receipt-to-csv/view.ts:139`) and `GuessField`
   (`apps/web/components/receipt-to-csv/result.tsx:385-399`) then show "From lines 18 and 19: TOTAL $100.42", and
   `onHighlight`/`onReveal` light up both boxes. Add the sample to the unit tests as the case.

2. **The warning alert's body text fails AA contrast in light.**
   `packages/ui/src/components/alert.tsx:14` sets the description to `text-warning/90` on `bg-warning/10`. In light
   that is about 4.3:1 (token maths, `#a14a07` at 90% over a 10% wash on white), under the 4.5:1 that 14 px text
   needs. It affects the photo-check warning (`dark-390-light-touch.png`) and the low-confidence alert
   (`shots/low@390-light.png`), and every other warning alert in the app. Dark measures 7.7:1. Destructive measures
   4.8:1 in light, which passes with little margin.
   Change: use the full `text-warning` (6.0:1) for the warning description, or darken the light `--warning` token.
   Check the destructive variant in the same pass.

### Should-fix

3. **The "Start free" button in the unsupported state is underlined.**
   `shots/unsupported@390-light.png`. `AlertDescription` styles every descendant `a` with `[&_a]:underline`
   (`alert.tsx:63`). The `Button asChild` link at `apps/web/components/receipt-to-csv/tool.tsx:698` inherits it,
   and here that button is the only action. Change: add `no-underline` on that `Button`. Better, scope the
   primitive's rule to `[&_a:not([data-slot=button])]`.

4. **The day/month note does not say which date is in the box.**
   `own-390-*.png`: the box shows `2026-04-03` and the note under it says "Could be 3 Apr 2026 or 4 Mar 2026. Check
   the photo." The visitor has to work out that the ISO value means 3 Apr, then retype the date to switch it.
   Change (`view.ts:156-159`, `result.tsx:405-409`): use the copy "Filled in as 3 Apr 2026. It could also be 4 Mar
   2026; check the photo.", and add a small ghost button, "Use 4 Mar 2026", that swaps the value. Put the note
   straight under the input, before the source line, so it reads with the value it qualifies.

5. **The header link "How it works" opens a section with a different name.**
   `apps/web/app/receipt-to-csv/page.tsx:44` labels `#how` as "How it works". The section heading (line 115) is
   "This free reader, or a free account", and on the landing page "How it works" means something else. The product
   standard says one name everywhere. Change: label the link "Compare", or change the anchor id and the link to
   match the heading.

6. **The PDF or wrong-format note is styled as an error, repeats the line above it, and pitches with no control.**
   `pdf-390-dark-touch.png`. `FORMATS_NOTE` (`tool.tsx:74`) renders in red, left-aligned, with `role="alert"`
   (`picker.tsx:93-97`). It sits directly under the centered "JPG, PNG or WebP photo" line and repeats it. "PDFs
   need a free account" names an action with no link beside it.
   Change: replace the formats line while the note shows, so there is one centered line in `text-foreground`, with
   no destructive colour and `role="status"`. Use the copy "This reader takes photos (JPG, PNG or WebP). A free
   account also reads PDFs." with an inline "Start free" link to `SIGN_UP_HREF`.

7. **The mobile comparison is two 9-row cards, about 1,300 px of scrolling, and you cannot compare across them.**
   `shots/page@390-dark.png`, `page.tsx:145-166`. To compare one row, the visitor has to remember the first card
   while reading the second.
   Change: show one block per row, with the label as the mono eyebrow and the two values as "This page: ..." and
   "Account: ..." under it. Drop the "Price: Free / Free" row on mobile; the heading already says both are free.
   See owner decision B.

8. **The photo check warns on a clean receipt with little text.**
   A sharp synthetic two-line receipt on grey (`/private/tmp/claude-501/s/029059737072/scratchpad/crit/img/short.png`)
   got "Photo looks too bright, so some text may not be read" (`short-390-*.png`). A full receipt on the same
   background passed. Screenshots of e-receipts and scans are mostly white, so they may hit this often.
   Change: before launch, score the `overexposed` rule on the bench against clean scans and short receipts, and
   raise its threshold or limit it to camera photos if it misfires. Until then the warning is a speed bump on
   exactly the photos that read best.

9. **The account card under the result is three sentences long.**
   `result.tsx:585-592`. At 390 it runs 7 lines before the button, longer than any other block in the result. The
   pitch is fair and not pushy: it sits below the free output, with no gate and no blur. But it reads like a feature
   list. Change: "A free account reads every field and line item with AI, checks that the numbers add up and keeps
   a searchable history." Keep the fine print about AI reading sending the photo to our servers. This copy comes
   from spec 9.1, so it is the owner's call (decision C).

10. **"No text found" always opens the photo library.**
    `tool.tsx:639`. If the photo came from "Take a photo", "Try another photo" should reopen the camera, as the
    warning state already does with `photo.camera` (`tool.tsx:513-527`). Change: pass `onCamera` and choose by
    `photo.camera`.

### Nits

11. **The hero capability line wraps mid-phrase at 390.** It breaks as "ENGLISH AND OTHER" and then
    "LATIN-SCRIPT RECEIPTS" (`page.tsx:92-94`, `idle-390-*.png`). Shorten it to
    "Free · No account · Latin-script receipts", or wrap each item in `whitespace-nowrap`.
12. **The timing line wraps to two or three lines at 390, and "reader downloaded once" is unclear.** `view.ts:65`.
    Suggest "Read in 0.4 s on this device" alone. The one-time download is already explained in the preparing
    state.
13. **The legend under the text list shows "Read" alone when no line is unsure.** `result.tsx:544-567`. Render the
    legend only when `anyUnsure`.
14. **The sample result says "sample" twice and has two actions that do nearly the same thing.** The "This is a
    sample we made" banner and the "Sample receipt" badge both label it (`result.tsx:88-95, 169`), and "Read
    another" sits next to "Choose a photo". Drop the badge, and hide "Read another" while `photo.sample`.
15. **The source buttons only highlight a box, which screen-reader users never see.** `result.tsx:386-399`. On
    click, also scroll to `#rtc-line-N` and briefly highlight it in the text list. That helps everyone on mobile,
    where the photo is collapsed.
16. **Some standalone-looking links are under 44 px tall.** "How we know" is 18 px tall (`picker.tsx:111-116`), and
    the notice links are 16 px. Inline links are exempt under WCAG 2.5.8, but the repo bar is 44 px. Add
    `py-2 -my-2` to "How we know". The notices can stay.
17. **Latent copy trap.** `photoHint(issues, canRetake)` (`tool.tsx:524`) would show "Drag the corners to the
    receipt." if `no_outline` ever joins `PHOTO_WARNINGS`, and this page has no corners to drag (D3). Filter
    `no_outline` out in `photoWarnings` (`apps/web/lib/receipt-to-csv/photo.ts:14`), or give this page its own line.
18. **The closing band and the result card use almost the same heading.** One says "Want every field and line
    item?" (`page.tsx:248`), the other "Need every field and line item?" (`result.tsx:583`). Pick one wording.
19. **The unsupported state leaves about 200 px of empty card under the alert.** This comes from `min-h-[22rem]`
    (`shots/unsupported@390-light.png`). Center the alert vertically, or drop the min height in that state.

## Usability

| Finding                                                    | Severity | Recommendation                                       |
| ---------------------------------------------------------- | -------- | ---------------------------------------------------- |
| Total and tax source lines don't show the amount (1)       | Critical | Name and box the value line too                      |
| Date note doesn't say which reading is filled in (4)       | Moderate | "Filled in as ...", plus a one-tap swap              |
| Wrong-format note looks like an error and pitches with no link (6) | Moderate | Neutral note with a "Start free" link        |
| Photo check misfires on clean, sparse receipts (8)         | Moderate | Bench the overexposed rule before launch             |
| "No text found" ignores the camera path (10)               | Minor    | Reopen the camera when the photo came from it        |

## Visual hierarchy

- **What draws the eye first.** On idle it is the H1, then the primary picker button ("Take a photo" on touch, the
  drop zone's "Choose a photo" on desktop). That is correct. At 390 the primary button sits at about 580 px, above
  the fold of an 844 px viewport, as the spec requires.
- **Reading flow in the result.** On mobile: title and timing, photo (collapsed with a fade), best guess, actions,
  text, account card. On desktop the photo is sticky on the left and the fields are on the right. The actions sit
  between the fields and the text, as the second opinion asked. The card widening to `max-w-6xl` is a large shift
  on desktop, but it happens once, at the result, and focus moves to the heading, so it reads as a new view.
- **Emphasis.** "Not checked" and "Picked from the text by simple rules" set the right expectation. The amber
  dashed boxes and underlines for unsure lines are a good, quiet signal, and they don't depend on colour alone
  (dashed, plus ", unsure" for screen readers).

## Consistency

| Element                         | Issue                                                             | Recommendation                         |
| ------------------------------- | ----------------------------------------------------------------- | -------------------------------------- |
| Header link versus section name | "How it works" opens "This free reader, or a free account" (5)    | One name                               |
| Alert primitive                 | Underlines button links; warning body under AA in light (2, 3)    | Fix in `packages/ui`                   |
| New `Progress` primitive        | Good: tokens only, tabular mono value, indeterminate shimmer off under reduced motion, labelled through `ProgressLabel` | None |
| Drop zone fake button           | `h-10 rounded-full bg-primary` hand-built span (`picker.tsx:78-83`) copies the Button look | Acceptable as decoration (`aria-hidden`); use `buttonVariants()` so it can't drift |
| FAQ                             | Same native `details` pattern and `Plus` icon as the landing page | None                                   |
| Hero grid and glow              | `receipt-grid` at 0.25 opacity behind the intro only, as specified | None                                  |

## Accessibility

- **Colour contrast.** Muted text on the card measures 6.3:1 in light and 6.6:1 in dark. Primary links measure 6.5
  and 9.6. The muted text on the account card's tint measures 5.9 and 6.1. The warning alert body in light fails at
  about 4.3:1 (finding 2). The field errors (`#b91c1c` on white) pass.
- **Keyboard.** The first Tab reaches "Skip to the reader". Idle order is: picker, sample, "How we know", then the
  rest of the page. Result order is: "Read another", "Choose a photo" (sample), the switch, "Show full photo"
  (mobile), then each field and its source button, Download CSV, Copy text, Start free. That is logical. Focus
  moves to "Your receipt" after a read, and to the stage title on warnings and errors. Escape cancels while
  preparing or reading. The drop zone shows a clear 2 px ring with an offset in both themes. The switch is named
  "Show boxes".
- **Touch targets.** At 390 every button and input is 44 px or more, through the primitives' `max-md:h-11` and the
  source buttons' `min-h-11`. The only exceptions are inline text links (finding 16).
- **Live regions.** There is one polite status for state changes and quarter-step download announcements. Copy
  success is announced. The low-confidence alert keeps its `role="status"`, which is fine because focus goes to
  the heading.
- **Motion.** The reading sweep and the progress shimmer are off under reduced motion, and the photo frame takes a
  static ring instead.

## Sign-up pitch

The pitch is clear without being pushy. The links are: the header "Start free", one after the comparison, one in
the closing band, one quiet card under each result, and the honest fallbacks in "no text found" and
"unsupported". None of them blocks the free output, and the result card's fine print ("AI reading sends the photo
to our servers. This page never does.") keeps the privacy claim straight. Only the result card's length (finding 9)
and the near-duplicate headings (finding 18) need work. Every link carries `?from=receipt-to-csv`, as D5 requires.

## Landing page entry points

- **Hero.** "Try it on a receipt" (outline, `lg`, `ScanLine`) sits beside "Start free" (primary). It is 48 px tall
  at both widths, the two fit on one row at 390, and the order matches spec 20. The label promises "it", meaning
  the product the hero just described: "merchant, line items, tax, and totals" from "Photos and PDFs". The free
  reader does neither line items nor PDFs. See owner decision A.
- **FAQ.** "Can I try it without an account?" is last in the list. Its answer is accurate, and it ends with an
  inline "Open Receipt to CSV" link. The FAQPage JSON-LD gets the same entry only while the flag is on.
- **Footer.** "Receipt to CSV" sits second in Product. It is 44 px tall at 390 and is behind the flag. Good.

## What works well

- The honest framing: "Best guess" with "Not checked", "Not found. Type it in if you need it." rather than a
  placeholder, and the comparison row "Checks: None".
- Privacy you can verify: "Check it yourself" with the Network tab, and the "AI reading sends the photo" line at
  every upsell.
- The box overlay with a halo stroke reads on any photo in both themes. Dashed amber marks unsure lines.
- States are well contained: one card, a stable minimum height, and no layout jump below it. Overflow is 0 px in
  every state at 390.
- Preparing: a determinate bar in percent, the "One-time download" note, a slow-network line after 8 s, and Cancel
  from the start.
- Errors are plain: "Couldn't download the reader. Check your connection and try again. Nothing was uploaded." Each
  error keeps the photo and a way forward.

## Decisions for the owner

- **A. Hero button label (D2).** "Try it on a receipt" sits under a headline that promises line items and PDFs,
  which the free reader doesn't do. Recommendation: "Try the free reader". It keeps D2's placement and icon, and it
  sets the right expectation before the click. The alternative is to keep D2 as written and accept the gap, since
  the page itself explains the difference in its first table.
- **B. Mobile comparison layout.** The spec says two stacked cards. Recommendation: one block per row with both
  values (finding 7). It is shorter, and you can compare across it.
- **C. Result card copy (spec 9.1).** Recommendation: shorten it to one sentence plus the fine print (finding 9).

## Screenshots

Live captures are in `/private/tmp/claude-501/s/029059737072/scratchpad/crit/`: `idle-`, `preparing-`, `sample-`,
`own-`, `dark-`, `short-`, `blank-` and `pdf-`, at `390-dark-touch`, `390-light-touch`, `1440-dark` and
`1440-light`. The landing page is in `land-hero-*`, `land-faq-*` and `land-footer-*`. Field errors and focus are in
`a11y-*`. The engineer's set is in `/private/tmp/claude-501/s/029059737072/scratchpad/shots/`.
