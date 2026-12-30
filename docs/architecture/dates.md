# Receipt dates and Bikram Sambat

How a receipt's date is decided, stored and shown, and how the Bikram Sambat (BS) month table is kept current.
The code is in [`packages/calendar`](../../packages/calendar); the columns are in the
[data model](data-model.md). Background and the decisions behind it:
[dates and fields research](../archive/reviews/2026-11-12-dates-and-fields-research.md) and the
[extraction review](../archive/reviews/2026-11-12-extraction-review.md#decision-table-resolver-packagescore-pure).

## Contents

1. [Storage and display](#storage-and-display)
2. [The month table](#the-month-table)
3. [Yearly table update (runbook)](#yearly-table-update-runbook)
4. [Resolving a printed date](#resolving-a-printed-date)
5. [Day and month order](#day-and-month-order)
6. [Migration 0003 rollout](#migration-0003-rollout)

## Storage and display

- `receipts.receipt_date` is the only stored date: a Gregorian (AD) `date`.
- `receipt_date_calendar` records the calendar the receipt printed. It is `gregory`, or `bikram-sambat` when a BS
  date was printed, alone or beside an AD one. Null means unknown and reads as `gregory`.
- BS is never stored. It is `adToBs(receipt_date)`, computed wherever it is shown or exported.
- A BS receipt shows `9 Shrawan 2080 · 25 Jul 2023`. Every other receipt shows the AD date only.
- The CSV writes `receipt_date_bs` (`2080.04.09`) only for BS receipts.

## The month table

BS has no formula. Each year's month lengths (29 to 32 days) come from the almanac that the Nepal Panchang
Nirnayak Bikas Samiti approves, one year ahead. [`bs-table.ts`](../../packages/calendar/src/bs-table.ts)
covers BS 2056 to 2090. Receipts can't be dated before 2000-01-01 (Poush 2056), so earlier years are left out.

**Provenance, checked 2026-11-12.** Month lengths are facts. These three tables were compared year by year:

- subeshb1/Nepali-Date, `src/date-config.ts` at `f14e039` (MIT, npm `nepali-date-converter`)
- medic/bikram-sambat, `test-data/daysInMonth.json` at `aeaa7b8` (Apache-2.0)
- amitgaru/nepali-datetime, `nepali_datetime/data/calendar_bs.csv` at `83bb3b2` (PyPI `nepali-datetime`)

All three agree on every row except 2062 and 2087. In both, amitgaru is the outlier, so those rows take the value
of the other two. All three put 1 Baisakh 2056 on 1999-04-14, the anchor. medic's 10,227 reference pairs from BS to
AD for 2056 to 2083 all match the table, and the unit tests carry a sample.

**Approved and projected years.** Rows after `BS_OFFICIAL_THROUGH` (2083) are projections. Libraries have
corrected projected rows after release before: 2081, 2082 and 2083 each changed. A date the resolver places in a
projected year gets `date_ambiguous`.

## Yearly table update (runbook)

Due before 2027-04-14, when BS 2084 begins. From that day the guard test in `packages/calendar/tests/bs.test.ts` fails, because today is
past the last day of `BS_OFFICIAL_THROUGH`.

1. Once the Samiti approves year N+1, take its month lengths from two published almanacs (Hamro Patro, Nepali
   Patro) and check that they agree.
2. Replace that year's row in `bs-table.ts` and bump `BS_OFFICIAL_THROUGH`.
3. Update the provenance above with the sources and the date.
4. If the row changed, receipts that printed a date in that year may now be a day off. Re-resolve them from
   `raw_json.dates`. That job is not built yet; it is on the roadmap in [STATUS](../status.md).

## Resolving a printed date

`resolveReceiptDate` turns what the receipt printed into one AD day, its calendar and the date review reasons. It is
a pure function: the same input always gives the same answer. The model copies dates as printed, and this function
decides.

- **Order of operations.** Times are removed first. Then Devanagari digits and month names are normalised, and
  fiscal-year tokens (`2081/82`, `081/82`, `80/81`) are set aside: they are not dates, but they bound the date.
  Then the readings are listed, checked against the bounds, cross-checked between calendars, and a tie is broken.
- **The year settles the calendar.** Inside the bounds (2000-01-01 to the upload day + 1), an AD year (2000 to the
  upload year) and a BS year (2056 on) can't overlap.
- **Order.** Year-first is read YMD. Year-last is read DMY or MDY in AD, and DMY only in BS: no BS receipt seen so
  far prints MDY. A month name settles both its calendar and the order. `26.12.05` is also read year first when the
  currency is one where that is normal, or when the model read it that way.
- **Month names.** One table holds the AD names and abbreviations in English, French, German, Spanish, Portuguese,
  Italian, Dutch and Indonesian, matched without accents or full stops. No spelling in it means two months, and none
  is a BS month. `jui` (juin or juillet) is left out.
- **A word is the month only where the month belongs:** beside the day and the year, with nothing else between. The
  seven in `LABEL_WORDS` are also ordinary words (`Check out 12/05/2026`, `Set 12`), so in front of a day or beside an
  all-digit date they are labels. `mar` is also Tuesday in French, Spanish and Italian: beside an all-digit date with
  separators (`mar. 05/12/2026`), or just before a day and another month (`mar. 5 mai 2026`), it is a weekday. Any
  other month name beside an all-digit date, text that names two different months (`Check Out 5 Dec 2026`), and text
  that reads as two dates give no printed reading, so the model's reading stands in, flagged.
- **Ranges and lists of days with a month name** (`Nov 20-25, 2026`, `20 Nov - 25 Nov 2026`) also give no printed
  reading. A two-digit year counts only when the text has no other number, because the number may be a second day or a
  time (`Dec 5 24.00`), and a day with a possible day before it is not read (`20-25 Nov 2026`). When both ends print
  the four-digit year, day first, the first date is read.
- **Known, wrong with no flag:** a label word standing exactly where the month would (`In 5 Out 26` is 5 October), and
  `Mar 5.13.2026` or `Out 5 13 2026`, which are read as a weekday or a label beside 13 May.
- **Length.** Only the first 64 characters of a printed date are read.
- **Other written forms.** `2026年12月5日`, `2026년 12월 5일`, `令和8年12月5日` and `20261205`. The compact form is read
  for AD years only. On a bill in baht, a Thai Buddhist year (`2569`, or `69`) is its AD year.
- **BS dates** are converted with the table. The calendar is `bikram-sambat` whenever a BS date was printed, even
  an invalid one.
- **More than one AD order valid.** The model's reading is kept if it is one of them, else the order normal for the
  currency, else day first. The date gets `date_ambiguous`, unless the model's reading is in the order normal for the
  currency ([below](#day-and-month-order)).
- **A short year that gives an old date.** When the printed year has fewer than four digits, the date it gives is more
  than 3 years old and the model read a recent one whose day and month are among the printed numbers (`R08/12/05`,
  `115/12/05`), the model's reading wins with `date_ambiguous`.
- **AD and BS printed.** A day that an AD reading and any printed BS date share wins, with no flag.
- **AD and BS printed but disagreeing:** `date_conflict`. The AD order is the model's reading, else the order
  nearer the BS date; the other order is never chosen. By default the BS date wins on an NPR bill, and the AD date
  wins otherwise. The other reading wins instead only when it is more than 31 days later and the same shift
  forward again would pass the upload day + 1. A misread that moves a date that far later would then usually be
  out of bounds and dropped, so the later reading is likelier the printed one. The guard means the later reading
  must be past the midpoint of the default and the upload day. On a receipt uploaded long after the sale, a later
  misread past that midpoint still wins: that is the trade for fixing prompt uploads, and it stays flagged.
- **Only one calendar valid.** When the BS date isn't a valid day inside the bounds, the AD date wins, and the
  reverse. Either way the date gets `date_conflict`.
- **Also `date_conflict`:** a label that contradicts the year (`मिति 2024-…`), and a date outside a fiscal year
  printed on the receipt or in its bill number.
- **No printed date gives a day inside the bounds** (`5 grudnia 2026`, `1448/06/25`): the model's AD reading is kept
  with `date_ambiguous` and a null calendar, if it is inside the bounds. The date is null with `date_implausible` if
  the model has no such reading, if no digit is printed (`Date:`), or if any of the printed dates may be BS (by label,
  month name, year or the model's calendar hint), because models convert BS 1 to 5 days off.
- **Also `date_ambiguous`:** a date more than 3 years before the upload, and a BS date in a projected year or past
  the end of the table.
- **No `dates` from the model.** Extraction before v3 returns only the model's own AD reading. That reading goes
  through the same rules. Its calendar is null unless its year shows it is BS.
- **`dates` with no sale date in it.** When `dates` is empty, or holds only due dates and fiscal years, the date is null (and `no_date`), whatever the
  model read: a reading with no printed date behind it is a guess, often today's date from the prompt.

## Day and month order

`05/12/2026` alone doesn't say which part is the month. The currency gives the order that is normal where the receipt
was printed, and the date is stored without a flag only when the model, which saw the whole receipt, read it in that
order. The table is `CURRENCY_ORDER` in [`resolve.ts`](../../packages/calendar/src/resolve.ts), checked 2026-12-29
against the short date format of all 581 regional locales in Unicode CLDR 48 and Wikipedia's
[list of date formats by country](https://en.wikipedia.org/wiki/List_of_date_formats_by_country).

| Currency                               | Order       | Why                                                                                                |
| -------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------- |
| USD, PHP                               | Month first | CLDR and Wikipedia agree for the US, its territories and the Philippines                           |
| CNY, HUF, JPY, KPW, KRW, MNT, SEK, TWD | Year first  | The main language's format. It settles `26.12.05`; `05/12/2026` is unusual there and stays flagged |
| CAD                                    | Mixed       | All three orders are in everyday use; the federal standard is year first                           |
| NPR                                    | Mixed       | Nepali billing systems print AD dates in both orders                                               |
| KYD                                    | Mixed       | Wikipedia: both orders used interchangeably                                                        |
| PAB                                    | Mixed       | CLDR says month first, Wikipedia day first                                                         |
| LKR                                    | Mixed       | CLDR: year first in Sinhala, day first in Tamil                                                    |
| ZAR                                    | Mixed       | CLDR: year first in English and Afrikaans, month first in Zulu and Xhosa; Wikipedia adds day first |
| AFN, BTN, IRR                          | Mixed       | Year first, often in another calendar, so no usual order for a year-last date                      |
| Any other                              | Day first   | In CLDR for nearly all of them; exceptions below                                                   |
| None read                              | Unknown     | Always flagged                                                                                     |

Day first is CLDR's order in the main language of nearly every other country, not all. Known exceptions: year first in
Lithuanian and Basque (EUR) and Kinyarwanda (RWF), and month first in Tigrinya in Eritrea (ERN) and English in Burundi
(BIF). A year-first date with a four-digit year is read correctly whatever the currency.

A currency is only a stand-in for the country. USD is also used where the day comes first (Ecuador, El Salvador): there
a correct day-first reading is flagged, and a wrong month-first one is not. The same goes for any receipt whose
printed order isn't its currency's, when the model makes the same mistake. A country read from the receipt itself
(address, tax id, phone code) would be the better signal, and should replace the currency here once the extraction has
one.

## Migration 0003 rollout

Order: run `0003_receipt_fields` on staging, then on production, both through the Database Migration workflow. Then
deploy production by hand straight away.

The migration is additive, and code from before it ignores the new columns. Receipts that old code completes in the
minutes between the migration and the deploy get:

- `review_reasons '{}'`, even when the old rule (confidence below 0.9) would have flagged them;
- every line item at `position` 0.

The read path tolerates the second: items are read `ORDER BY position, ctid`, so lines that all have position 0
come back in insertion order, which is printed order. The first is accepted: the backfill is not run again, because
current code never writes `low_confidence`, so running it now would flag receipts that the deterministic checks
passed. `0004_billing_checkouts` validates the 0003 CHECKs only.
