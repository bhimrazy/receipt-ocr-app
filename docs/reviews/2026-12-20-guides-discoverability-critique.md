# Design critique: finding the guides and use cases (2026-12-20)

Scope: PR [#374](https://github.com/bhimrazy/receipt-ocr-app/pull/374) (`feat/guides-section`), after the owner's note
that nothing in the navigation links to the guides. Screens: the marketing header (desktop and the phone menu), the
footer, `/`, `/guides`, `/guides/receipt-ocr`, `/use-cases/bookkeeping`, `/pricing` and `/receipt-to-csv`, at 1440 and
390 px in dark and light, from a local `next dev`.

## Overall impression

The guide and use-case pages are well made, but a visitor only finds them by landing on one from search. From the home
page, which is where most visitors start, nothing in the header or phone menu mentions guides, and the footer lists one
guide by its short label ("Receipt OCR"), which reads like the product name rather than an article.

## Discoverability, per entry point

| Entry point | Guides | Use cases | Finding | Severity |
| --- | --- | --- | --- | --- |
| Header, home (desktop and phone menu) | No | No | Links are How it works, Features, Pricing, FAQ only | High |
| Header, pricing | No | No | Same four links, pointed at `/#…` | High |
| Header, a use-case page | No | Yes | Each content page shows only its own collection | High |
| Header, a guide or the guides hub | Yes | No | Same rule: guides never point to use cases from the header | Moderate |
| Header, `/receipt-to-csv` | No | No | In-page anchors only (Compare, Privacy, FAQ) | Low (behind its flag) |
| Footer, every page | Page list only | Page list only | Columns list pages but never the hubs; no "all guides" link | Moderate |
| Home page body | No | Yes, once | One "See how each of them uses ReceiptOCR" link under Who it's for | Moderate |
| Inside a guide | Hub via breadcrumb and "All guides" | Related rows | Good: breadcrumb, On this page, Related, back to hub | Works |
| Inside a use case | No | Related cards, "All use cases" | No path from a use case to the guide that explains the accuracy | Low |
| Current page in the header | n/a | n/a | On `/guides` the Guides link looks the same as the others | Low |

## Other visual notes

- The guides hub holds a single row, so most of its first screen is the hero and the closing call to action. That is
  fine for one guide; it starts to read as a real index from the second.
- At 390 px the guide's meta line wraps after "14 min read ·", leaving the dot at the end of the first line. Minor.
- The guide's Related section lists use cases under the plain heading "Related", which is correct but gives no hint
  they are a different kind of page. Minor; the row titles make it clear.
- Light and dark both hold AA contrast for the nav and footer text (`text-muted-foreground` on `background`), and every
  header and footer link keeps a 44 px target on phones.

## What works

- Breadcrumbs, the "On this page" rail and the Related list make a guide easy to move around once you are in one.
- The phone menu is a clean list with 48 px rows; adding two entries costs nothing in height.
- The footer's mono column labels already match the design system; hub links fit without new styling.

## Priority recommendations

1. **One header for every marketing page**: How it works, Use cases, Guides, Pricing, FAQ, with `/#how` and `/#faq` off
   the home page, so the hubs are one click from anywhere, phone menu included. Drop Features from the header to keep it
   at five: it is the section right after How it works and reads as part of it.
2. **Mark the current section** in the header (`aria-current`, foreground text) so a reader on a guide sees where they
   are.
3. **Hub links in the footer**: each collection column ends with "All guides" or "All use cases".
4. **A guides link on the home page** where a reader looks for depth: under the FAQ ("Want the longer answers? Read the
   guides").

Left as is: `/receipt-to-csv` keeps its in-page header (it is a one-task tool page, and its footer now carries the
hubs), and a use-case-to-guide link waits for a second guide.
