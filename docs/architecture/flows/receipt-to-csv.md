# Receipt to CSV (signed out, on device)

The public `/receipt-to-csv` page reads a receipt photo in the visitor's browser and offers its text and a one-row CSV
of four guessed fields. It never calls our API or a server model. No request carries the photo, its text or its
results; page counts and consented analytics run as on the rest of the public site, and browser Sentry is off on this
path (`lib/telemetry/sentry-paths.ts`: it never starts here, and drops events raised here after an in-app navigation).
The reader's own requests are same-origin static files: the sample image, the worker script, the runtime WASM and the
model files. Design: [spec](../../archive/design/receipt-to-csv-spec.md), [second opinion](../../archive/design/receipt-to-csv-spec-review.md)
and [decisions](../../archive/design/receipt-to-csv-decisions.md), which win where they differ.

## Flag

`RECEIPT_TO_CSV_PAGE` ([`lib/receipt-to-csv/enabled.ts`](../../../apps/web/lib/receipt-to-csv/enabled.ts)) gates the
page and every link to it: the sitemap, `llms.txt` and `llms-full.txt`, the landing hero button ("Try the free
reader" in place of "See how it works"), the landing FAQ entry, the footer's Product column and the cookie policy's
list of pages with analytics. `1` turns it on and
`0` off; unset, it is on under `next dev` and off in any production build. With it off the route is a 404 (not a
redirect), so previews and production never index it. The pages that read it are static or revalidated, so a change
needs a redeploy; the Docker image takes it as a build argument. CI's e2e build sets it; the Turnstile job's build does not and checks the 404 and the missing links
(`e2e/receipt-to-csv-off.spec.ts`).

## Flow

```mermaid
flowchart TD
  idle[Idle: Take or Choose a photo, drop zone, Try a sample] -->|picked| decode[Decode with EXIF orientation<br/>lib/capture/render loadImage]
  idle -->|sample| decode
  idle -.->|same action| load[Load the reader<br/>dynamic import of lib/ocr-local/client, init]
  decode -->|cannot decode| err[Error: couldn't open this photo]
  decode --> check{Photo check<br/>packages/vision, own photos only}
  check -->|dark, glare, too bright| warn[Warning: Choose another / Read it anyway]
  warn -->|Read it anyway| wait
  check -->|clean| wait{Reader loaded?}
  wait -->|no, after 300 ms| prep[Preparing: percent bar from progress replies]
  wait -->|yes| read[Reading: worker reads the bitmap]
  prep --> read
  load -->|fails| errd[Error: couldn't download the reader]
  read -->|no lines| none[No text found]
  read -->|lines| seg[segmentReceipt, packages/vision<br/>header, items, totals, footer]
  seg --> guess[guessFields, lib/receipt-to-csv/guess]
  guess --> result[Result: photo with boxes, four fields with their source lines, CSV, Copy text, text list]
  read -->|oom, timeout, runtime| errr[Error: couldn't read on this device]
```

- The download starts on the visitor's first action, in parallel with decoding and the photo check, never on page
  load. Cancel (and Escape) disposes the worker; the next read starts a fresh one.
- No crop or auto-straighten (decision D3): the whole photo is read.
- The photo check is the capture flow's (`checkOnBitmap` on the detected outline, else the whole photo) and only
  warns. The bundled sample skips it, and `no_outline` is never shown here (no corners to drag).
- A total or tax printed in its own box beside the label names both lines ("From lines 18 and 19: TOTAL $100.42"),
  from `amountLineIndex` in `guess.ts`, and lights both boxes and both lines in the text list.
- `guessFields` runs the model-free segmenter (`segmentReceipt` in [vision](../vision.md#receipt-layout)) on the
  lines first. The merchant is left empty only when the first name-like line sits outside the header and below a
  priced item row, on a receipt with two or more priced item rows, one of them printing decimals (a photo that starts
  below the header). The items' sum only ever lowers the total's confidence, never raises it: when two or more items
  each print an amount, none was joined from a wrapped row, the separators can't be read as decimal points, and their
  sum (alone or with any tax) matches nothing printed in the totals block, it is lowered unless a printed subtotal
  already backs the total. The segments never change a value. The page shows no line items yet.
- The reader is started and dropped in `lib/receipt-to-csv/reader.ts`. A Cancel before the client module arrives
  starts no download, and a warm read may take 30 s before it times out.
- Focus moves only to the result heading, a warning and an error title; the waiting states hold focus on the tool card
  so it isn't lost. One polite live region announces each step, download quarters and the result summary.
- Nothing is written to `localStorage`, `sessionStorage` or IndexedDB. Render errors in the tool show a fallback and
  are not reported.

## Files

| File                                                                                     | Holds                                                                                                                   |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [`app/receipt-to-csv/page.tsx`](../../../apps/web/app/receipt-to-csv/page.tsx)           | Server-rendered page: intro, comparison, privacy, FAQ, closing band, model credit and third-party notices               |
| [`components/receipt-to-csv`](../../../apps/web/components/receipt-to-csv)               | The client island: state machine (`tool.tsx`), picker, result view with the SVG box overlay                             |
| [`lib/receipt-to-csv/reader.ts`](../../../apps/web/lib/receipt-to-csv/reader.ts)         | Starts and drops the on-device reader (worker client), with the page's 30 s warm timeout                                |
| [`lib/receipt-to-csv/view.ts`](../../../apps/web/lib/receipt-to-csv/view.ts)             | Pure rules and copy the island shows: low confidence, errors, validation, summaries                                     |
| [`lib/receipt-to-csv/page-copy.ts`](../../../apps/web/lib/receipt-to-csv/page-copy.ts)   | Static copy, FAQ and JSON-LD                                                                                            |
| [`lib/receipt-to-csv/guess.ts`](../../../apps/web/lib/receipt-to-csv/guess.ts), `csv.ts` | Field guesses from lines, and the CSV (UTF-8 BOM, formula guard, dot decimals); amounts are parsed by `packages/vision` |
| [`packages/ui` `progress.tsx`](../../../packages/ui/src/components/progress.tsx)         | The `Progress` primitive (Base UI), determinate or indeterminate                                                        |

The sample is `public/receipt-to-csv/sample-receipt.png`, a copy of the synthetic bench fixture `usd-tip.png` until
our own printed sample exists (D1). Sign-up links carry `?from=receipt-to-csv`, recorded on `signed_up` as `entry`.

## Before launch

The launch gate in the [decisions](../../archive/design/receipt-to-csv-decisions.md): a budget Android phone and an iPhone 11
or newer on a flagged preview, WASM compression on every deployment that will show the page, and field-guess accuracy
on the private set. The comparison's "Also Devanagari and other scripts" row is checked against the private set or
reworded. `FIRST_VISIT_SIZE_COPY` stays `null` until the size is confirmed, so the page states no download size.
