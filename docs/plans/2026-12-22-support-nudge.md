# Support nudge (2026-12-22)

A short line that shows beside the support launcher on public marketing pages, rarely, and opens the panel on the
topic that fits the page. It follows the brand launcher ([support launcher plan](2026-12-22-support-launcher.md)),
whose "For the owner" note recommended a nudge on the site only, if at all. The owner approved the rules below. The
behaviour is ported from the owner's personal site, simplified: one line per page, one note per visit.

## Where

| Page                         | Line                                    | Opens on       |
| ---------------------------- | --------------------------------------- | -------------- |
| `/`                          | Questions before you start? Ask us.     | Question       |
| `/pricing`                   | Questions about plans? Ask us.          | Plans & limits |
| `/use-cases`, `/use-cases/*` | Not sure it fits your receipts? Ask us. | Question       |
| `/guides`, `/guides/*`       | Not sure it fits your receipts? Ask us. | Question       |

Nowhere else: not under `/app` or `/admin`, not on sign-in, sign-up, password or invitation pages, not on legal pages,
`/pay` or `/receipt-to-csv`. The page list is an allow-list in `lib/support-nudge.ts`, so a new page stays quiet until
it is added.

## When

- **On a page:** after 30 s of the tab being visible (time in a background tab doesn't count), or once the visitor has
  scrolled 85% of a page that is taller than one and a half windows, and at least 15 s have passed.
- **Waits, rather than shows:** while text entry has focus, while the panel or the header's phone menu is open, while
  the launcher is hidden (the home hero on phones), and while the cookie banner or the install sheet holds the bottom
  of the screen. It tries again 10 s later.
- **Once per visit** (the tab's `sessionStorage`), whichever page it shows on.
- **Rest:** dismissing it or opening the panel (from the line, the launcher or any Contact us button) keeps it away for
  7 days (`localStorage`). A note that leaves on its own rests one day, so a daily visitor doesn't see it every day.
- **Leaves on its own** after 8 s, unless the pointer or focus is on it; then it checks again every 2 s.
- Opening the panel or the phone menu while it shows takes it away.
- Storage blocked (Safari private mode, site data off): no note at all.

## Look

- A small card above the launcher, right-aligned with it, in the launcher's column: `card` surface, `hairline` ring,
  the panel's shadow, 14 px text, max width `min(18rem, 100vw - 2rem)`. A 12 px pointer under it aims at the
  launcher's centre.
- Two real buttons: the line (opens the panel) and an X labelled "Dismiss". Both have hit areas at least
  44 px tall, our bar for touch; the X looks 32 px inside its 44 px square. They sit side by side inside the card, so
  they overlap neither each other nor the launcher 12 px below.
- "Ask us." is `primary` so the line reads as tappable without hover; the question stays `card-foreground`.
- Enters with a 200 ms fade and 4 px rise and leaves with a 150 ms fade, only under
  `prefers-reduced-motion: no-preference`; no motion otherwise. No looping, no bounce, no badge dot.
- Theme tokens only, so light and dark both meet AA on `card` ("Ask us.": 6.4:1 light, 9.6:1 dark).

## Accessibility

- It never takes focus. A visually hidden `aria-live="polite"` paragraph announces the line once; the buttons stay
  out of the live region.
- Escape with focus inside the note dismisses it; focus moves to the launcher so it is never lost.
- Tab order: the note's two buttons come just before the launcher.

## Preview

Off the production host, `?nudge` shows the page's line half a second after load, ignoring timing and memory, so
review, screenshots and e2e can see it. It never works on the live site.

## Analytics

None. The only analytics today are server-side product events for signed-in users; there is no browser analytics
hook on public pages, and this change doesn't add one.

## For the owner

1. **One-day rest after an ignored note.** Not in the approved rules; added so a daily visitor isn't nudged daily.
   Drop it to make it "once per visit" exactly.
2. **Home line.** "Questions before you start? Ask us." An alternative: "Want to try it on your receipts? Ask us."
