# /receipt-to-csv: decisions (2026-12-04)

The owner delegated these to the principal-engineer recommendation. Sources: [spec](receipt-to-csv-spec.md) and its
[second opinion](receipt-to-csv-spec-review.md). Where they differ, this file wins.

## Product rules

- Signed-out pages run entirely in the browser: no call to our API, no server model, no in-page beacon.
- The page, its sitemap and `llms.txt` entries, the hero button and the footer link sit behind one flag. When the flag
  is off, the route returns 404.
- Launch only after the gate: a real budget Android and an iPhone 11 or newer, WASM compression confirmed on a preview,
  and field-guess accuracy scored on the fixtures and a private set.

## Scope

- v1 has 8 states. The trimmed list is in the second opinion. The comparison table, privacy section and FAQ stay,
  because they are the page's indexable content.
- Moved to v1.1: the all-lines CSV, the sticky mobile bar, line rows as buttons, zoom with boxes, the offline chip, the
  Save-Data confirm, the non-Latin heuristic, the unsupported-browser screenshot, Undo, the fallback total rule and
  tool events.

## Decisions

| #     | Decision                                                                                                                                                                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1    | The sample is a printed receipt we make ourselves. `packages/bench/fixtures/usd-tip.png` stands in until then.                                                                                                      |
| D2    | "Try it on a receipt" replaces "See how it works" on the hero (behind the flag).                                                                                                                                    |
| D3    | No crop screen. Auto-straighten only when `detectQuad` returns `apply`, and only after a bench check. Offer a "Read the whole photo" escape.                                                                        |
| D4    | Guesses are merchant, date, total and tax, matched by label only. No line items. Currency is shown only as a read symbol.                                                                                           |
| D5    | No tool events. Measure with page views (add the path to `ANALYTICS_PATH_LIST`) and a `from` parameter on sign-up links, recorded on `signed_up`. Do not claim "no cookies" while Google Analytics consent applies. |
| D6    | Works offline only inside an open tab. The service worker comes later.                                                                                                                                              |
| D7    | The Save-Data confirm moves to v1.1.                                                                                                                                                                                |
| D8    | Print no size until the gate confirms compression. One copy constant holds it, plus a byte-count constant checked by a unit test.                                                                                   |
| D9    | This page's CSV gets a UTF-8 BOM. The app export is a separate decision.                                                                                                                                            |
| D10   | A Devanagari opt-in comes later, after that model is measured.                                                                                                                                                      |
| Dates | Reject future years, so a Bikram Sambat date such as 2081/04/09 is never exported as Gregorian. Leave the field empty instead.                                                                                      |

## Amendments after the design critique (2026-12-04)

Decided by the coordinator, delegated by the owner, on the [critique](../reviews/2026-12-04-receipt-to-csv-page-critique.md):

- **A.** The hero button reads "Try the free reader", in D2's place and with its icon: the hero promises line items and
  PDFs, which this page doesn't do.
- **B.** On mobile the comparison is one block per row with both values, and drops the Price row.
- **C.** The result's account card is one sentence plus the fine print.
- **Telemetry.** No request carries the photo, its text or its results. Page counts and consented analytics run as on
  the rest of the public site; browser Sentry is off on this path.
