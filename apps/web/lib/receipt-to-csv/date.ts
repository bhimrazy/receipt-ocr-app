const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// Whole words only: `Decaf 12 2024` and `Mayo 5 2024` are not dates.
const MONTH_NAMES =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const MONTH_WORD = new RegExp(`^(?:${MONTH_NAMES})$`, "i");
const monthIndex = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

/**
 * The month a word names, or 0. OCR reads `T`, `I` or `l` as `1` and `O` as `0`, so `OC1`, `Ju1y` and `N0V` count,
 * but only inside a word that still has letters: digits alone (an amount, a phone number) never do.
 */
function monthOfWord(word: string): number {
  if (!/[a-z]/i.test(word)) return 0;
  const options = /1/.test(word) ? ["t", "i", "l"] : [""];
  for (const one of options) {
    const fixed = word.replace(/0/g, "o").replace(/1/g, one);
    if (MONTH_WORD.test(fixed)) return monthIndex(fixed);
  }
  return 0;
}
/** A two-digit year older than this many years is more likely year-first (`26/05/06`) than 2006. */
const SHORT_YEAR_MAX_AGE = 3;

/** Earliest year a receipt can plausibly carry; Bikram Sambat years before this are ancient history. */
const MIN_YEAR = 2000;
const DAY_MS = 86_400_000;

export type ParsedDate = {
  /** `YYYY-MM-DD`. */
  iso: string;
  /** The other reading when day and month are both 12 or less and differ (the printed order is unknown). */
  alternative: string | null;
  /** The year had two digits; only trusted next to a date label. */
  shortYear: boolean;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** The day as ISO when it exists and is neither before 2000 nor after tomorrow (any clock's today). */
function valid(year: number, month: number, day: number, today: Date): string | null {
  if (year < MIN_YEAR || month < 1 || month > 12 || day < 1) return null;
  const at = Date.UTC(year, month - 1, day);
  const check = new Date(at);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  if (at > today.getTime() + DAY_MS) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * Dates printed in `text`, in reading order. A date after tomorrow is rejected (any clock's today),
 * so a Bikram Sambat date (`2081/04/09`, about 57 years ahead of the Gregorian year) is never read
 * as Gregorian.
 * `monthFirst` picks the reading of `05/06/2026` (US receipts print the month first).
 */
export function datesIn(text: string, today: Date, monthFirst: boolean): ParsedDate[] {
  const found: { at: number; date: ParsedDate }[] = [];

  for (const m of text.matchAll(/(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g)) {
    const iso = valid(+m[1]!, +m[2]!, +m[3]!, today);
    if (iso) found.push({ at: m.index, date: { iso, alternative: null, shortYear: false } });
  }

  for (const m of text.matchAll(/(?<![\d.])(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/g)) {
    const [a, b] = [+m[1]!, +m[2]!];
    const shortYear = m[3]!.length === 2;
    const year = shortYear ? 2000 + +m[3]! : +m[3]!;
    if (shortYear && year < today.getUTCFullYear() - SHORT_YEAR_MAX_AGE) continue;
    const dayFirst = valid(year, b, a, today);
    const monthFirstReading = valid(year, a, b, today);
    const readings = monthFirst ? [monthFirstReading, dayFirst] : [dayFirst, monthFirstReading];
    const [iso, other] = readings;
    if (iso) {
      const alternative = a !== b && other ? other : null;
      found.push({ at: m.index, date: { iso, alternative, shortYear } });
    } else if (other) {
      found.push({ at: m.index, date: { iso: other, alternative: null, shortYear } });
    }
  }

  // The month word may carry OCR digits, so it is matched loosely and checked by `monthOfWord`.
  const word = "[A-Za-z01]{3,9}";
  const dayMonthYear = new RegExp(
    `(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(${word})(?![A-Za-z0-9])\\.?,?[\\s-]+(\\d{4}|\\d{2})(?![\\d:]|[.,]\\d)`,
    "gi",
  );
  const monthDayYear = new RegExp(
    `(?<![A-Za-z0-9])(${word})(?![A-Za-z0-9])\\.?[\\s-]+(\\d{1,2})(?:st|nd|rd|th)?,?[\\s-]+(\\d{4})(?!\\d)`,
    "gi",
  );
  // A rejected match must not consume the text after its first character, or a real date inside it is lost.
  const scan = (re: RegExp, accept: (m: RegExpExecArray) => ParsedDate | null) => {
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const date = accept(m);
      if (date) found.push({ at: m.index, date });
      else re.lastIndex = m.index + 1;
    }
  };
  scan(dayMonthYear, (m) => {
    const shortYear = m[3]!.length === 2;
    const year = shortYear ? 2000 + +m[3]! : +m[3]!;
    if (shortYear && year < today.getUTCFullYear() - SHORT_YEAR_MAX_AGE) return null;
    const iso = valid(year, monthOfWord(m[2]!), +m[1]!, today);
    return iso ? { iso, alternative: null, shortYear } : null;
  });
  scan(monthDayYear, (m) => {
    const iso = valid(+m[3]!, monthOfWord(m[1]!), +m[2]!, today);
    return iso ? { iso, alternative: null, shortYear: false } : null;
  });

  return found.sort((x, y) => x.at - y.at).map((f) => f.date);
}
