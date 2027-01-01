import { formatBs, printedBsDate } from "@receipt-ocr/calendar";

// Fixed locale and time zone so server and client render identical strings
// (a runtime-default locale causes hydration mismatches).
const LOCALE = "en-GB";

/** ICU's en-GB spells September "Sept"; every other short month is three letters. */
export const threeLetterMonth = (formatted: string) => formatted.replace(/\bSept\b/, "Sep");
const TIME_ZONE = "UTC";

function toNumber(value?: string | number | null): number | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

// Intl constructors are slow; build each formatter once per process.
const currencyFormatters = new Map<string, Intl.NumberFormat | null>();

/** `decimals` overrides how many the currency prints. */
function currencyFormatter(currency: string, decimals?: number) {
  const key = decimals === undefined ? currency : `${currency}:${decimals}`;
  const cached = currencyFormatters.get(key);
  if (cached !== undefined) return cached;
  let formatter: Intl.NumberFormat | null;
  try {
    formatter = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: decimals,
    });
  } catch {
    // An unknown code from OCR or a manual edit; fall back to the code itself.
    formatter = null;
  }
  currencyFormatters.set(key, formatter);
  return formatter;
}

const dateFormatter = new Intl.DateTimeFormat(LOCALE, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: TIME_ZONE,
});

const dateTimeFormatter = new Intl.DateTimeFormat(LOCALE, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: TIME_ZONE,
});

const timeFormatter = new Intl.DateTimeFormat(LOCALE, {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: TIME_ZONE,
});

/** Legacy: treats missing values as zero. Prefer `formatMoney` for display. */
export function money(value?: string | number | null, currency = "USD") {
  return formatMoney(value ?? 0, currency) ?? formatMoney(0, currency) ?? "0.00";
}

/** Amount with the currency symbol, or null when there is no amount to show. */
export function formatMoney(
  value: string | number | null | undefined,
  currency = "USD",
): string | null {
  const amount = toNumber(value);
  if (amount === null) return null;
  const formatter = currencyFormatter(currency.toUpperCase());
  if (formatter) return formatter.format(amount);
  return `${currency.toUpperCase()} ${amount.toFixed(2)}`;
}

const amountFormatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** An amount with no currency symbol, for a receipt whose currency was not read. */
export function formatAmount(value: string | number | null | undefined): string | null {
  const amount = toNumber(value);
  return amount === null ? null : amountFormatter.format(amount);
}

/**
 * A receipt's amount: with its currency's symbol when one was read, else the bare number. Decimals read on a currency
 * that has none (¥10.50) are shown, not rounded away: they are what is stored and exported.
 */
export function formatReceiptMoney(
  value: string | number | null | undefined,
  currency: string | null,
): string | null {
  if (!currency) return formatAmount(value);
  const amount = toNumber(value);
  const whole = amount === null || Number.isInteger(amount);
  const exact = whole ? null : currencyFormatter(currency.toUpperCase(), 2);
  return exact && (exact.resolvedOptions().maximumFractionDigits ?? 2) === 2
    ? exact.format(amount!)
    : formatMoney(value, currency);
}

/** Legacy: 0–1 confidence as a percentage, missing as 0%. */
export function pct(value?: string | number | null) {
  const amount = Number(value ?? 0);
  return `${Math.round(amount * 100)}%`;
}

/** "27 Oct 2026". Accepts an ISO date (YYYY-MM-DD), a timestamp or a Date. */
export function formatDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date =
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T00:00:00Z`)
      : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return threeLetterMonth(dateFormatter.format(date));
}

/**
 * A receipt's date in the calendar it printed: `{ bs: "9 Shrawan 2080", ad: "25 Jul 2023" }` for a receipt that
 * printed Bikram Sambat, `{ bs: null, ad: "25 Jul 2023" }` otherwise; null without a date. The AD day always stays,
 * so a list sorted by date reads in order whatever each receipt printed.
 */
export function receiptDateParts(
  date: string | null | undefined,
  calendar: string | null | undefined,
): { bs: string | null; ad: string } | null {
  const ad = formatDate(date);
  if (!ad || !date) return null;
  const bs = printedBsDate(date, calendar ?? null);
  return { bs: bs ? formatBs(bs) : null, ad };
}

/** `receiptDateParts` as one string: "9 Shrawan 2080 · 25 Jul 2023", or "25 Jul 2023". */
export function formatReceiptDate(
  date: string | null | undefined,
  calendar: string | null | undefined,
): string | null {
  const parts = receiptDateParts(date, calendar);
  return parts ? [parts.bs, parts.ad].filter(Boolean).join(" · ") : null;
}

/** "27 Oct 2026, 14:05 UTC". */
export function formatDateTime(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const formatted = threeLetterMonth(dateTimeFormatter.format(date));
  return `${formatted} UTC`;
}

const zonedFormatters = new Map<string, Intl.DateTimeFormat>();
/** Above the number of real zones: the key comes from a cookie, and Intl accepts any letter case. */
const MAX_ZONED_FORMATTERS = 700;

/**
 * "14 Nov 2026, 17:45" in `timeZone` (the viewer's, from the time-zone cookie), without a zone
 * label; null for a missing or invalid value. An unknown zone falls back to UTC.
 */
export function formatLocalDateTime(
  value: string | Date | null | undefined,
  timeZone: string,
): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  let formatter = zonedFormatters.get(timeZone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat(LOCALE, {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone,
      });
    } catch {
      formatter = dateTimeFormatter;
    }
    if (zonedFormatters.size >= MAX_ZONED_FORMATTERS) zonedFormatters.clear();
    zonedFormatters.set(timeZone, formatter);
  }
  return threeLetterMonth(formatter.format(date));
}

/** "14:05 UTC". */
export function formatTime(value: Date): string {
  const formatted = timeFormatter.format(value);
  return `${formatted} UTC`;
}

export type ConfidenceLevel = "high" | "check" | "review";

/** Thresholds from the design review: >=90 high, 75–89 check, <75 review. */
export function confidenceLevel(value: string | number | null | undefined): ConfidenceLevel | null {
  const score = toNumber(value);
  if (score === null) return null;
  if (score >= 0.9) return "high";
  if (score >= 0.75) return "check";
  return "review";
}

/** 0–1 confidence as "92%", or null when unknown. */
export function formatConfidence(value: string | number | null | undefined): string | null {
  const score = toNumber(value);
  return score === null ? null : `${Math.round(score * 100)}%`;
}

/**
 * "in 45 minutes", "in 6 hours", "in 18 days": how long until `target`. Hours up to 48, then
 * whole days, rounded up so the wait is never understated.
 */
export function formatTimeUntil(target: Date, now = new Date()): string {
  const minutes = Math.max(1, Math.ceil((target.getTime() - now.getTime()) / 60_000));
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.floor(minutes / 60);
  if (hours <= 48) return `in ${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `in ${Math.ceil(minutes / (24 * 60))} days`;
}
