import {
  adToBs,
  asciiDigits,
  type BsDate,
  bsToAd,
  dayNumberToIso,
  fiscalYearRange,
  isoToDayNumber,
} from "./bs";
import { BS_FIRST_YEAR, BS_LAST_YEAR, BS_OFFICIAL_THROUGH } from "./bs-table";

/** The calendar a receipt printed its date in: Unicode `u-ca` identifiers, `bikram-sambat` being ours. */
export const RECEIPT_CALENDARS = ["gregory", "bikram-sambat"] as const;
export type ReceiptCalendar = (typeof RECEIPT_CALENDARS)[number];

/** The BS date shown beside a receipt's AD date: only for a receipt that printed BS. */
export function printedBsDate(date: string | null, calendar: string | null): BsDate | null {
  return date && calendar === "bikram-sambat" ? adToBs(date) : null;
}

export type DateReason = "date_ambiguous" | "date_conflict" | "date_implausible";

/** A date as the model transcribed it (`dates[]` in the extraction). Every field but `text` is a hint. */
export type PrintedDate = {
  text: string;
  label?: string | null;
  calendar?: string | null;
  /** `other` for due, delivery, expiry or print dates: never the receipt's date. */
  role?: string | null;
};

export type DateEvidence = {
  /** Every printed date; absent when the extraction carries only `modelReading`. */
  dates?: readonly PrintedDate[] | null;
  /**
   * The model's own AD reading, `YYYY-MM-DD`. With `dates` given it breaks ties between readings of the printed text
   * and stands in, flagged, for a printed date no rule can read; with no transaction date in `dates` it is ignored.
   * Before v3 (no `dates`) it is the whole evidence.
   */
  modelReading?: string | null;
  /** The UTC day the receipt was uploaded, `YYYY-MM-DD`. A date may be at most a day after it. */
  uploadDay: string;
  currency?: string | null;
  /** Other printed text that may carry a Nepal fiscal year (`SI-0042-81/82`): the bill number. */
  fiscalYearHints?: readonly (string | null | undefined)[];
};

export type ResolvedDate = {
  /** The AD day, `YYYY-MM-DD`, or null when there is no plausible date. */
  date: string | null;
  /** Null when no date was read, or when the date is the model's AD reading (no printed text, or none we can read). */
  calendar: ReceiptCalendar | null;
  reasons: DateReason[];
};

const EARLIEST = "2000-01-01";
/** A plausible date this much older than the upload is kept, but flagged. */
const OLD_AFTER_YEARS = 3;
/** Disagreeing readings at most this many days apart keep the bill's calendar. */
const MAX_DAY_SHIFT = 31;

type Calendar = "ad" | "bs";
/** Which part of an all-digit AD date comes first; `ymd` with a two-digit year is `26.12.05`. */
type Order = "dmy" | "mdy" | "ymd";
type Reading = { iso: string; calendar: Calendar; order?: Order; shortYear?: boolean };

/**
 * The normal order of an all-digit date where a currency is used, or null where receipts mix them. Any other
 * currency is day first. Sources and the reason for each: docs/architecture/dates.md#day-and-month-order.
 */
const CURRENCY_ORDER = new Map<string, Order | null>([
  ...["USD", "PHP"].map((code) => [code, "mdy"] as const),
  ...["CNY", "HUF", "JPY", "KPW", "KRW", "MNT", "SEK", "TWD"].map((code) => [code, "ymd"] as const),
  ...["AFN", "BTN", "CAD", "IRR", "KYD", "LKR", "NPR", "PAB", "ZAR"].map(
    (code) => [code, null] as const,
  ),
]);

function currencyOrder(currency: string | null): Order | null {
  if (!currency) return null;
  const order = CURRENCY_ORDER.get(currency);
  return order === undefined ? "dmy" : order;
}

/**
 * AD month names and abbreviations in English, French, German, Spanish, Portuguese, Italian, Dutch and Indonesian,
 * by month number, without accents. `jui` is left out: it could be the French juin or juillet.
 */
const AD_MONTH_SPELLINGS: readonly string[] = [
  "january jan janvier janv januar janner enero ene janeiro gennaio gen januari",
  "february feb fevrier fevr fev februar febrero fevereiro febbraio februari pebruari",
  "march mar mars marz maerz mrz marzo marco maart mrt maret",
  "april apr avril avr abril abr aprile",
  "may mai mayo maio maggio mag mei",
  "june jun juin juni junio junho giugno giu",
  "july jul juillet juil juli julio julho luglio lug",
  "august aug aout agosto ago augustus agustus agu agt",
  "september sep sept septembre septiembre setiembre setembro set settembre",
  "october oct octobre oktober okt octubre outubro out ottobre ott",
  "november nov novembre noviembre novembro nopember nop",
  "december dec decembre dezember dez diciembre dic dezembro dicembre desember des",
];

/** Romanised and Devanagari spellings seen on receipts and in Nepali sources, by month number. */
const BS_MONTH_SPELLINGS: readonly string[][] = [
  ["baisakh", "baishakh", "baisak", "baishak", "vaisakh", "vaishakh", "बैशाख", "वैशाख", "बैसाख"],
  ["jestha", "jeth", "jeshtha", "jyeshtha", "jesth", "जेठ", "जेष्ठ", "ज्येष्ठ"],
  ["asar", "ashar", "ashadh", "asadh", "ashad", "aasar", "असार", "आषाढ", "असाढ"],
  ["shrawan", "shravan", "srawan", "saun", "saaun", "sawan", "साउन", "श्रावण", "साऊन"],
  ["bhadra", "bhadau", "bhado", "भदौ", "भाद्र"],
  ["asoj", "ashoj", "ashwin", "aswin", "असोज", "आश्विन"],
  ["kartik", "kattik", "कात्तिक", "कार्तिक"],
  ["mangsir", "mansir", "mangshir", "marga", "मंसिर", "मङ्सिर", "मार्गशीर्ष"],
  ["poush", "paush", "push", "pus", "पुष", "पौष", "पुस"],
  ["magh", "maagh", "माघ"],
  ["falgun", "fagun", "phalgun", "phagun", "फागुन", "फाल्गुन"],
  ["chaitra", "chait", "चैत", "चैत्र"],
];

const monthNumbers = (months: readonly (readonly string[])[]) =>
  new Map(months.flatMap((names, index) => names.map((name) => [name, index + 1] as const)));
const AD_MONTHS = monthNumbers(AD_MONTH_SPELLINGS.map((names) => names.split(" ")));
const BS_MONTHS = monthNumbers(BS_MONTH_SPELLINGS);

const BS_LABELS = new Set(["miti", "मिति", "विसं", "बिसं", "विस", "बिस", "bs", "nepali"]);
const AD_LABELS = new Set(["ad", "ईसं", "ईस", "english", "gregorian"]);

/** Lower case with ASCII digits and no Latin accents; Devanagari vowel signs, also combining marks, stay. */
const normalise = (text: string) =>
  asciiDigits(
    text
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .normalize("NFKC")
      .toLowerCase(),
  );
/** Latin or Devanagari words (digits excluded); dots dropped first so `B.S.` and `वि.सं.` read as one word. */
const words = (text: string) =>
  normalise(text)
    .replace(/\./g, "")
    .match(/[a-z]+|[ऀ-॥॰-ॿ]+/g) ?? [];

function labelCalendar(...texts: (string | null | undefined)[]): Calendar | null {
  const found = new Set<Calendar>();
  for (const word of texts.flatMap((text) => (text ? words(text) : []))) {
    if (BS_LABELS.has(word)) found.add("bs");
    if (AD_LABELS.has(word)) found.add("ad");
  }
  return found.size === 1 ? [...found][0]! : null;
}

/** 2- and 3-digit years are 20yy (`81`, `081` → 2081); 4 digits as printed. */
function fullYear(digits: string): number | null {
  if (digits.length === 4) return Number(digits);
  if (digits.length === 2 || digits.length === 3) return 2000 + (Number(digits) % 100);
  return null;
}

/** Thai Buddhist years run 543 ahead of AD: 2569 is 2026. */
const isBuddhistYear = (year: number) => year >= 2543 && year < 2643;

/** `fullYear`, with a Buddhist year (`2569`, or `69`) as its AD year on a bill in baht. */
function printedYear(digits: string, currency: string | null): number | null {
  const year = fullYear(digits);
  if (year === null || currency !== "THB") return year;
  if (isBuddhistYear(year)) return year - 543;
  return digits.length === 2 && year >= 2043 ? year - 43 : year;
}

/**
 * The fiscal year a token like `2081/82`, `081/82` or `80/81` names (the second part is the first plus one), as its
 * BS start year. Two-part tokens only, so a date's `05/06/2024` never matches.
 */
function fiscalYears(text: string): number[] {
  const years: number[] = [];
  for (const match of normalise(text).matchAll(/(?<![\d/])(\d{2,4})\s*\/\s*(\d{2,3})(?![\d/])/g)) {
    const start = fullYear(match[1]!);
    const end = Number(match[2]!);
    if (start === null || (start + 1) % 100 !== end % 100) continue;
    if (start >= BS_FIRST_YEAR && start < BS_LAST_YEAR) years.push(start);
  }
  return years;
}

const isFiscalYearOnly = (text: string) =>
  /^\D*\d{2,4}\s*\/\s*\d{2,3}\D*$/.test(normalise(text)) && fiscalYears(text).length > 0;

type Bounds = { earliest: string; latest: string };
/** What reading one printed date needs from the rest of the receipt; `model` is null unless in bounds. */
type Context = { bounds: Bounds; currency: string | null; model: string | null };

const inBounds = (iso: string, bounds: Bounds) =>
  isoToDayNumber(iso) !== null && iso >= bounds.earliest && iso <= bounds.latest;

function adReading(
  year: number,
  month: number,
  day: number,
  bounds: Bounds,
  printed: Pick<Reading, "order" | "shortYear"> = {},
): Reading | null {
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return inBounds(iso, bounds) ? { iso, calendar: "ad", ...printed } : null;
}

function bsReading(year: number, month: number, day: number, bounds: Bounds): Reading | null {
  const iso = bsToAd({ year, month, day });
  return iso !== null && inBounds(iso, bounds) ? { iso, calendar: "bs" } : null;
}

type Parsed = {
  readings: Reading[];
  /** The calendar the printed text claims, by label, month name or year, even when no reading is valid. */
  claimed: Calendar | null;
  /** The label (or a marker in the text) names the other calendar than the readings. */
  labelConflict: boolean;
};

const valid = (readings: (Reading | null)[]) => readings.filter((r): r is Reading => r !== null);

/** The month an AD date names, if it names one that is not a weekday or part of an all-digit date. */
function namedAdMonth(text: string, numbers: readonly string[]): number | undefined {
  // `mar. 05/12/2026`: a word before a complete all-digit date is a weekday (martes, mardi, martedi) or a label.
  if (/^\D*\d{1,4}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{1,4}(?!\d)/.test(text)) return undefined;
  const names = words(text).filter((word) => AD_MONTHS.has(word));
  const other = names.find((name) => AD_MONTHS.get(name) !== 3);
  // `mar. 5 mai 2026` is a Tuesday in May. With more numbers it could be a range (`Mar 1 - Apr 5 2026`).
  if (names[0] === "mar" && other) return numbers.length === 2 ? AD_MONTHS.get(other) : undefined;
  return names[0] === undefined ? undefined : AD_MONTHS.get(names[0]);
}

/**
 * Every plausible reading of one printed date. The year settles the calendar: within the bounds an AD year (2000 to
 * the upload year) and a BS year (2056 on) can't overlap. Year-first is YMD; year-last is DMY or MDY in AD and DMY
 * in BS (no BS receipt we have prints MDY). A month name settles its calendar and the order.
 */
function parsePrinted(text: string, label: string | null | undefined, context: Context): Parsed {
  const { bounds, currency, model } = context;
  // Times (10:30, 10:30:15 pm, 14h30) go first, so their digits are never read as a day or a year.
  const normalised = normalise(text)
    .replace(/\d{1,2}[:h]\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?/g, " ")
    // Reiwa 8 is 2026. Receipts from earlier Japanese eras are at least seven years old.
    .replace(/令和\s*(\d{1,2})(?=\s*年)/g, (_, year: string) => String(2018 + Number(year)));
  const numbers = normalised.match(/\d+/g) ?? [];
  const bsMonth = words(text)
    .map((word) => BS_MONTHS.get(word))
    .find((month) => month !== undefined);
  const adMonth = namedAdMonth(normalised, numbers);
  let readings: Reading[] = [];
  let year: number | null = null;

  if (bsMonth !== undefined || adMonth !== undefined) {
    const longAt = numbers.findIndex((n) => n.length >= 3);
    const yearAt = longAt >= 0 ? longAt : 1;
    const yearToken = numbers[yearAt];
    const dayToken = numbers.find((n, index) => index !== yearAt && n.length <= 2);
    year = yearToken ? printedYear(yearToken, currency) : null;
    if (year !== null && dayToken && (bsMonth === undefined) !== (adMonth === undefined)) {
      readings = valid([
        bsMonth !== undefined
          ? bsReading(year, bsMonth, Number(dayToken), bounds)
          : adReading(year, adMonth!, Number(dayToken), bounds, {
              shortYear: yearToken!.length < 4,
            }),
      ]);
    }
  } else {
    const eastAsian = /(?<!\d)(\d{2,4})\s*[年년]\s*(\d{1,2})\s*[月월]\s*(\d{1,2})(?!\d)/.exec(
      normalised,
    );
    const match =
      eastAsian ??
      /(?<!\d)(\d{1,4})\s*[/\-.\s]\s*(\d{1,2})\s*[/\-.\s]\s*(\d{1,4})(?!\d)/.exec(normalised) ??
      /(?<!\d)(20[0-4]\d)(\d{2})(\d{2})(?!\d)/.exec(normalised);
    if (match) {
      const [a, b, c] = [match[1]!, match[2]!, match[3]!];
      const [na, nb, nc] = [Number(a), Number(b), Number(c)];
      const yearFirst = eastAsian !== null || a.length >= 3;
      const yearToken = yearFirst ? a : c;
      const shortYear = yearToken.length < 4;
      year = printedYear(yearToken, currency);
      if (yearFirst) {
        if (year !== null)
          readings = valid([
            adReading(year, nb, nc, bounds, { shortYear }),
            bsReading(year, nb, nc, bounds),
          ]);
      } else {
        // `26.12.05` is year first where that is normal, or when the model read it so.
        const ymd =
          a.length === 2 && c.length <= 2
            ? adReading(2000 + na, nb, nc, bounds, { order: "ymd", shortYear })
            : null;
        readings = valid([
          ...(year === null
            ? []
            : [
                adReading(year, nb, na, bounds, { order: "dmy", shortYear }),
                adReading(year, na, nb, bounds, { order: "mdy", shortYear }),
                bsReading(year, nb, na, bounds),
              ]),
          ymd && (currencyOrder(currency) === "ymd" || ymd.iso === model) ? ymd : null,
        ]);
      }
    }
  }

  readings = readings.filter((r, index) => readings.findIndex((o) => o.iso === r.iso) === index);
  const marked = labelCalendar(label, text);
  const byText: Calendar | null =
    bsMonth !== undefined
      ? "bs"
      : adMonth !== undefined
        ? "ad"
        : year !== null && year >= BS_FIRST_YEAR && !isBuddhistYear(year)
          ? "bs"
          : null;
  // A label outranks an AD-looking year: a Miti whose year was misread still claims BS.
  const adYear: Calendar | null = year !== null && year >= 2000 ? "ad" : null;
  return {
    readings,
    claimed: readings[0]?.calendar ?? byText ?? marked ?? adYear,
    labelConflict:
      marked !== null && readings.length > 0 && readings.every((r) => r.calendar !== marked),
  };
}

/** Whether a printed date no rule could read may be a BS one, which the model must not be trusted to convert. */
const mayBeBs = (date: PrintedDate, claimed: Calendar | null, currency: string | null) =>
  claimed === "bs" ||
  date.calendar === "bikram-sambat" ||
  (normalise(date.text).match(/\d+/g) ?? []).some((digits) => {
    const year = printedYear(digits.length === 8 ? digits.slice(0, 4) : digits, currency);
    return year !== null && year >= BS_FIRST_YEAR && year <= BS_LAST_YEAR;
  });

function shiftYears(iso: string, years: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date.toISOString().slice(0, 10);
}

/**
 * One AD day, its calendar and the date review reasons from what a receipt printed. Pure. Never throws except on a
 * malformed `uploadDay`. The rules: docs/architecture/dates.md#resolving-a-printed-date.
 */
export function resolveReceiptDate(evidence: DateEvidence): ResolvedDate {
  const latestDay = isoToDayNumber(evidence.uploadDay);
  if (latestDay === null) throw new Error("uploadDay must be YYYY-MM-DD");
  const bounds = { earliest: EARLIEST, latest: dayNumberToIso(latestDay + 1) };
  const oldBefore = shiftYears(evidence.uploadDay, -OLD_AFTER_YEARS);
  const currency = evidence.currency?.trim().toUpperCase() || null;
  const reading = evidence.modelReading?.trim() ?? "";
  const model = inBounds(reading, bounds) ? reading : null;
  const context = { bounds, currency, model };

  const fiscal = [
    ...new Set(
      [...(evidence.dates ?? []).map((d) => d.text), ...(evidence.fiscalYearHints ?? [])]
        .filter((text): text is string => typeof text === "string")
        .flatMap(fiscalYears),
    ),
  ];
  const printed = (evidence.dates ?? []).filter(
    (d) => d.role !== "other" && typeof d.text === "string" && !isFiscalYearOnly(d.text),
  );
  // From v3 on, `dates` is always sent and printed text decides. A model reading with no printed date behind it is a
  // guess (the prompt gives today's date), so it is no date.
  const fromModel = evidence.dates == null;
  const parsed = fromModel
    ? reading
      ? [parsePrinted(reading, null, context)]
      : []
    : printed.map((d) => parsePrinted(d.text, d.label, context));
  if (parsed.length === 0) return { date: null, calendar: null, reasons: [] };

  const reasons = new Set<DateReason>();
  if (parsed.some((p) => p.labelConflict)) reasons.add("date_conflict");
  const first = (calendar: Calendar) =>
    parsed.find((p) => p.readings.some((r) => r.calendar === calendar))?.readings ?? [];
  const every = (calendar: Calendar) =>
    parsed.flatMap((p) => p.readings).filter((r) => r.calendar === calendar);
  const ad = first("ad");
  const bs = first("bs");
  const invalid = (calendar: Calendar) =>
    parsed.some((p) => p.readings.length === 0 && p.claimed === calendar);
  const invalidBs = invalid("bs");
  const unread = ad.length === 0 && bs.length === 0;

  let chosen: string;
  if (unread) {
    if (model === null || printed.some((d, i) => mayBeBs(d, parsed[i]!.claimed, currency)))
      return { date: null, calendar: null, reasons: ["date_implausible"] };
    chosen = model;
    reasons.add("date_ambiguous");
  } else if (bs.length === 0) {
    const order = currencyOrder(currency);
    const read = ad.find((r) => r.iso === model);
    const best = read ?? ad.find((r) => r.order === order) ?? ad[0]!;
    chosen = best.iso;
    if (ad.length > 1 && !(read && order && read.order === order)) reasons.add("date_ambiguous");
    // A year printed with fewer than four digits can be an era year or the first part (`R08/12/05`, `115/12/05`).
    if (best.shortYear && chosen < oldBefore && model !== null && model >= oldBefore) {
      chosen = model;
      reasons.add("date_ambiguous");
    }
    if (invalidBs) reasons.add("date_conflict");
  } else if (ad.length === 0) {
    chosen = bs[0]!.iso;
    if (invalid("ad")) reasons.add("date_conflict");
  } else {
    const bsDays = new Set(every("bs").map((b) => b.iso));
    const agreed = every("ad").find((a) => bsDays.has(a.iso));
    if (agreed) {
      chosen = agreed.iso;
    } else {
      reasons.add("date_conflict");
      const bsDay = isoToDayNumber(bs[0]!.iso)!;
      const distance = (r: Reading) => Math.abs(isoToDayNumber(r.iso)! - bsDay);
      // The model's day/month order, else the order nearer the Miti; the other order is never a candidate.
      const adDay = isoToDayNumber(
        (
          ad.find((r) => r.iso === model) ??
          ad.reduce((near, r) => (distance(r) < distance(near) ? r : near))
        ).iso,
      )!;
      const [preferred, other] = currency === "NPR" ? [bsDay, adDay] : [adDay, bsDay];
      const gap = other - preferred;
      // BS on an NPR bill, else AD, unless the other reading is more than 31 days later and the same shift forward
      // again would pass the upload day. Then a misread that moved the date later would usually be out of bounds
      // and dropped, so the later reading is likelier the printed one. On a late upload a later misread past the
      // midpoint of the default and the upload day still wins: the accepted cost, flagged like every conflict.
      chosen = dayNumberToIso(
        gap > MAX_DAY_SHIFT && other + gap > latestDay + 1 ? other : preferred,
      );
    }
  }

  const printedBs = bs.length > 0 || invalidBs;
  const inFiscalYear = (year: number) => {
    const range = fiscalYearRange(year);
    return range !== null && chosen >= range.from && chosen <= range.to;
  };
  if (fiscal.length > 0 && !fiscal.some(inFiscalYear)) reasons.add("date_conflict");
  if (chosen < oldBefore) reasons.add("date_ambiguous");
  // Past the table there is no BS day to show (display and CSV fall back to AD): flag it like a projected year.
  const bsDay = adToBs(chosen);
  if (printedBs && (bsDay === null || bsDay.year > BS_OFFICIAL_THROUGH))
    reasons.add("date_ambiguous");

  const calendar: ReceiptCalendar | null = printedBs
    ? "bikram-sambat"
    : fromModel || unread
      ? null
      : "gregory";
  return { date: chosen, calendar, reasons: [...reasons].sort() };
}
