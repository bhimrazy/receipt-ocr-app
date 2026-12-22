# Support nudge: design critique (2026-12-22)

Scope: PR #383 (`feat/support-nudge`), the nudge line beside the support launcher on `/`, `/pricing`, `/use-cases`
and `/guides`. Spec: [2026-12-22-support-nudge.md](../plans/2026-12-22-support-nudge.md). Judged from the builder's
screenshots (home 1440 dark and 390 light, pricing 1440 and 390 in both themes, use-cases 390 dark) and the code in
`components/support-widget-client.tsx`, `components/use-support-nudge.ts` and `lib/support-nudge.ts`. Read-only: no
server, no new screenshots.

## Verdict

Ship after the one must-fix. The note looks like part of the product: the launcher's card surface, hairline ring and
panel shadow, right-aligned in the launcher's column, with a pointer that lands on the launcher's centre at both
widths. It is calm in dark (a quiet card on the near-black page, no glow competing with the hero) and clean in light.
The rules are on the polite side of normal, which suits a pre-launch site.

## Must fix

1. **Tap targets.** The X is 32 px and the line button is 40 px tall. Our bar is 44 px on touch, not the WCAG 24 px
   floor the spec cites. Keep the 32 px visual square, but give the X a 44 px hit area (an `after:` pseudo-element
   with `-inset-1.5`, or `size-11` with the icon centred and the card's right padding trimmed), and make the line
   button `min-h-11`. At 390 the X sits next to a scrolling thumb, so a missed tap opens nothing but scrolls the page;
   a too-small target there reads as "the close button doesn't work".

## Should fix

1. **The line doesn't read as a button.** At rest it is plain body text; only hover turns it emerald, and phones have
   no hover. Colour "Ask us." `text-primary` (with the hover underline) so the action is visible and the question
   stays neutral. One accent word per note, nothing more.
2. **Home wraps with an orphan at 1440.** "Questions before you start? / Ask us." breaks onto two lines inside
   `16rem`, while the pricing line fits on one. Raise the max to `min(18rem, 100vw - 2rem)` so short lines stay on one
   line at desktop; phones still wrap, which is fine there.
3. **Exit is abrupt.** It enters with the 0.7 s `fade-up` (20 px) and leaves by unmounting. Add a short opacity fade
   out (150 to 200 ms, motion-safe only), or at least shorten the entrance for a small element: 20 px of travel over
   0.7 s is the hero's motion, a little slow for a toast-sized card. Not blocking.
4. **Phone overlap.** At 390 the note covers two lines of body copy (the pricing feature list, the use-case card
   title). It is transient, dismissible and waits for the cookie banner, so this is acceptable; just confirm in e2e
   that it never shows while the mobile menu sheet is open (the `busy` check covers the panel and the hidden launcher,
   not the nav sheet).

## Copy

| Page                   | Line                                    | Recommendation                                                         |
| ---------------------- | --------------------------------------- | ---------------------------------------------------------------------- |
| `/`                    | Questions before you start? Ask us.     | Keep. See below.                                                       |
| `/pricing`             | Questions about plans? Ask us.          | Keep. Short, specific, opens on Plans & limits, which matches.         |
| `/use-cases`           | Not sure it fits your receipts? Ask us. | Keep. The best of the three: names the real doubt.                     |
| `/guides`, `/guides/*` | Not sure it fits your receipts? Ask us. | Consider "Stuck on a step? Ask us." A guide reader is mid-task, not deciding fit. Owner call; fine as is. |

**Home, the builder's open question.** Keep "Questions before you start? Ask us." The alternative, "Want to try it on
your receipts? Ask us.", promises a trial, but the tap opens a support form, not the free reader or sign-up. The
promise and the result would disagree, and the hero already has "Try it without an account" for that intent. A
question-shaped line that opens the Question topic says exactly what happens.

"Dismiss" as the X's accessible name is right; no change.

## Rules: pushy or timid?

About right; lean timid, which is the correct side for a public site with no analytics to tune against.

- **30 s visible, or 85% scroll after 15 s.** 30 s is in line with common chat-prompt defaults and only counts
  foreground time. The scroll trigger with a 15 s floor stops a fast skimmer being nudged on arrival. Keep.
- **Once per visit, 7-day rest after dismiss or open.** Keep. Counting any panel open (launcher, Contact us) as a rest
  is the right call: someone who has already found support never sees a prompt for it.
- **1-day rest after an auto-hide.** Keep it (owner decision 1 in the spec). Without it a daily visitor, the person
  most likely to become a user, sees the same line every day, which is where a helpful note starts to feel like an
  ad.
- **8 s on screen, held while hovered or focused.** Enough for six to eight words. Screen-reader users hear it through
  the polite live region and the launcher stays available after it leaves, so the timeout loses nothing.

## Accessibility

- Contrast: `card-foreground` on `card` passes AA in both themes; the X uses `muted-foreground`, which is also AA on
  `card` for a 16 px icon at 3:1 non-text contrast.
- Focus: never takes focus; both buttons have a visible `outline-foreground` ring; Escape inside dismisses and moves
  focus to the launcher; Escape elsewhere only hides it. Good.
- Tab order: note before launcher, as specced. Good.
- Tap targets: see must-fix 1.

## For the owner

1. **1-day rest after an ignored note.** Recommend keep.
2. **Home line.** Recommend "Questions before you start? Ask us." over "Want to try it on your receipts? Ask us."
3. **Guides line.** Optional: "Stuck on a step? Ask us." Recommend trying it; low risk either way.
