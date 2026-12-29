import { describe, expect, it } from "vitest";
import { resolveReceiptDate, type DateEvidence } from "../src/resolve";

const uploadDay = "2026-12-29";
const resolve = (text: string, evidence: Partial<DateEvidence> = {}) =>
  resolveReceiptDate({ uploadDay, dates: [{ text, role: "transaction" }], ...evidence });

/** Invented dates, as printed, with the currency on the receipt and the day they mean. */
const READ: [text: string, currency: string, day: string][] = [
  // Day equal to the two-digit year.
  ["26 Dec 26", "GBP", "2026-12-26"],
  ["26-Jan-26", "INR", "2026-01-26"],
  ["Jan 26 26", "USD", "2026-01-26"],
  ["25 Dec 25", "AUD", "2025-12-25"],
  // Month names.
  ["5 déc. 2026", "EUR", "2026-12-05"],
  ["1er août 2026", "EUR", "2026-08-01"],
  ["5 FEVR 26", "EUR", "2026-02-05"],
  ["12 juil. 2026 14h30", "EUR", "2026-07-12"],
  ["mar. 5 mai 2026", "EUR", "2026-05-05"],
  ["05 Dez 2026", "EUR", "2026-12-05"],
  ["5. März 2026", "EUR", "2026-03-05"],
  ["3.Okt.26", "CHF", "2026-10-03"],
  ["5 dic 2026", "EUR", "2026-12-05"],
  ["12 de enero de 2026", "MXN", "2026-01-12"],
  ["07/ago/2026", "ARS", "2026-08-07"],
  ["5 de março de 2026", "BRL", "2026-03-05"],
  ["05/out/2026", "BRL", "2026-10-05"],
  ["9 set 2026", "BRL", "2026-09-09"],
  ["15 gen 2026", "EUR", "2026-01-15"],
  ["2 giugno 2026", "EUR", "2026-06-02"],
  ["08 lug 26", "EUR", "2026-07-08"],
  ["5 mrt 2026", "EUR", "2026-03-05"],
  ["5 mei 2026", "EUR", "2026-05-05"],
  ["17 Agustus 2026", "IDR", "2026-08-17"],
  ["05 Des 2026", "IDR", "2026-12-05"],
  ["mar 15 dic 2026 14.30", "EUR", "2026-12-15"],
  ["2026 Dec 05", "USD", "2026-12-05"],
  ["Table 102 5 Dec 2026", "USD", "2026-12-05"],
  ["05 Dec 2026 14.30.15", "GBP", "2026-12-05"],
  // East Asian and compact forms.
  ["2026年12月5日", "JPY", "2026-12-05"],
  ["2026年12月05日(土)", "CNY", "2026-12-05"],
  ["26年3月9日", "JPY", "2026-03-09"],
  ["令和8年12月5日", "JPY", "2026-12-05"],
  ["2026년 12월 5일", "KRW", "2026-12-05"],
  ["2026/12/05", "TWD", "2026-12-05"],
  ["20261205", "CNY", "2026-12-05"],
  ["2026. 12. 05.", "HUF", "2026-12-05"],
  // Two-digit year first.
  ["26.12.05", "KRW", "2026-12-05"],
  ["26. 12. 5.", "KRW", "2026-12-05"],
  ["26/03/09", "JPY", "2026-03-09"],
  ["26-12-05", "SEK", "2026-12-05"],
  // Day and month both 12 or less.
  ["12/05/2026", "USD", "2026-12-05"],
  ["12/05/26", "PHP", "2026-12-05"],
  ["05/12/2026", "GBP", "2026-12-05"],
  ["05-12-2026", "INR", "2026-12-05"],
  ["05.12.26", "EUR", "2026-12-05"],
  ["mar 05/05/26", "MXN", "2026-05-05"],
  ["Check out 12 05 2026", "USD", "2026-12-05"],
  // Thai Buddhist years.
  ["14/09/2569", "THB", "2026-09-14"],
  ["14/09/69", "THB", "2026-09-14"],
];

/** Right with the model's reading, but for a person to check. */
const FLAGGED: [text: string, currency: string | null, day: string][] = [
  // No rule reads these: the model's reading stands in.
  ["5 grudnia 2026", "PLN", "2026-12-05"],
  ["5 ธ.ค. 2569", "THB", "2026-12-05"],
  ["14/09/2569", null, "2026-09-14"],
  ["1448/06/25", "SAR", "2026-12-05"],
  // Read as an old date first: an era year, a Taiwanese year, a year-first date where that is not normal.
  ["R08/12/05", "JPY", "2026-12-05"],
  ["115/12/05", "TWD", "2026-12-05"],
  ["26-Dec-05", "KRW", "2026-12-05"],
  ["26.12.05", "EUR", "2026-12-05"],
  // A label or name that is a month in another language beside a real month, or an unclear order.
  ["OUT 05 DEC 26 14:30", "GBP", "2026-12-05"],
  ["Check Out 5 Dec 2026", "USD", "2026-12-05"],
  ["Set 12 Dec 2026", "GBP", "2026-12-12"],
  ["Gen. 5 Dec 2026", "GBP", "2026-12-05"],
  ["Mag. 12 Nov 2026", "EUR", "2026-11-12"],
  ["Out 05 grudnia 2026", "PLN", "2026-12-05"],
  ["1 Dec 25 2026", "USD", "2026-12-25"],
  ["Bill 12 5 Dec 2026", "USD", "2026-12-05"],
  ["Dec 5 24.00", "USD", "2026-12-05"],
  // Ranges and lists: the second day is not a year, and the first day is for the model to say.
  ["Nov 20-25, 2026", "USD", "2026-11-20"],
  ["Nov 20 - 25, 2026", "USD", "2026-11-20"],
  ["Nov 20-24 2026", "USD", "2026-11-20"],
  ["Nov 5-6 2026", "USD", "2026-11-05"],
  ["Nov 20-25, 26", "USD", "2026-11-20"],
  ["20 Nov - 25 Nov 2026", "GBP", "2026-11-20"],
  ["20-25 Nov 2026", "GBP", "2026-11-20"],
  ["Nov 24, 25 & 26 2026", "USD", "2026-11-24"],
  ["Mar 1 - Apr 5 2026", "USD", "2026-04-05"],
  ["28 Nov 2026 - 2 Dec 2026", "GBP", "2026-11-28"],
  // `mar` is March or a Tuesday.
  ["mar 05 12 2026", "EUR", "2026-12-05"],
  ["Mar 5 13 2026", "USD", "2026-03-05"],
  ["Mar 5-6 2026", "USD", "2026-03-05"],
  // No normal order: unknown currency, mixed conventions, or a year-first country printing the year last.
  ["12/05/2026", null, "2026-12-05"],
  ["12/05/2026", "CAD", "2026-12-05"],
  ["05/12/2026", "ZAR", "2026-12-05"],
  ["12/05/2026", "NPR", "2026-12-05"],
  ["05/12/2026", "JPY", "2026-12-05"],
  // The model's order is not the one normal for the currency.
  ["05/12/2026", "USD", "2026-12-05"],
  ["12/05/2026", "GBP", "2026-12-05"],
];

describe("international dates", () => {
  it.each(READ)("%s %s is %s", (text, currency, day) => {
    expect(resolve(text, { currency, modelReading: day })).toEqual({
      date: day,
      calendar: "gregory",
      reasons: [],
    });
  });

  it.each(FLAGGED)("%s %s is %s, flagged", (text, currency, day) => {
    expect(resolve(text, { currency, modelReading: day })).toMatchObject({
      date: day,
      reasons: ["date_ambiguous"],
    });
  });

  it("is never silently wrong when the model has no reading", () => {
    for (const [text, currency, day] of [...READ, ...FLAGGED]) {
      const resolved = resolve(text, { currency });
      if (resolved.date !== day) expect([text, resolved.reasons.length]).toEqual([text, 1]);
    }
  });

  it("reads every month name and abbreviation the runtime knows for the eight languages", () => {
    const missed: string[] = [];
    for (const locale of ["en", "fr", "de", "es", "pt", "it", "nl", "id"])
      for (const month of ["long", "short"] as const)
        for (let index = 0; index < 12; index++) {
          const text = new Intl.DateTimeFormat(locale, {
            day: "numeric",
            month,
            year: "numeric",
            timeZone: "UTC",
          }).format(Date.UTC(2026, index, 17));
          const day = `2026-${String(index + 1).padStart(2, "0")}-17`;
          if (resolve(text).date !== day) missed.push(`${locale} ${text}`);
        }
    expect(missed).toEqual([]);
  });

  it("reads a label word that is also a month name as a label, never silently as the month", () => {
    const labels =
      "ago apr dec des dez dic ene fev gen giu jan jun lug mag mai mar marco mars may mei nop oct ott out sep set";
    const orders = [
      ["2026-12-05", "05/12/2026", "GBP"],
      ["2026-12-05", "05 12 2026", "EUR"],
      ["2026-12-05", "12/05/26", "USD"],
      ["2026-12-05", "12 05 26", "USD"],
      ["2025-12-26", "25.12.26", "KRW"],
      ["2025-12-26", "25 12 26", "JPY"],
      ["2026-12-05", "2026-12-05", "SEK"],
      ["2026-12-05", "20261205", "CNY"],
      ["2026-12-05", "2026年12月5日", "JPY"],
      ["2026-11-12", "12 Nov 2026", "GBP"],
      ["2026-11-12", "12 Nov 26", "GBP"],
      ["2026-11-12", "Nov 12, 2026", "USD"],
      ["2026-11-12", "Nov 12 26", "USD"],
      ["2026-11-12", "2026 Nov 12", "SEK"],
    ] as const;
    const wrong: string[] = [];
    for (const label of labels.split(" "))
      for (const [day, printed, currency] of orders)
        for (const text of [`${label} ${printed}`, `${label}. ${printed}`, `${printed} ${label}`])
          for (const modelReading of [day, null]) {
            const { date, reasons } = resolve(text, { currency, modelReading });
            if (date !== day && (modelReading || reasons.length === 0))
              wrong.push(`${text} ${currency} ${date}`);
          }
    expect(wrong).toEqual([]);
  });

  it("never reads the second day of a range or a list as a year or as the date", () => {
    const wrong: string[] = [];
    for (let first = 1; first <= 30; first++)
      for (let second = first + 1; second <= 31; second++)
        for (const text of [
          `Oct ${first}-${second}, 2026`,
          `Oct ${first} - ${second} 2026`,
          `Oct ${first} - Oct ${second}, 2026`,
          `Oct ${first}, ${second} & 31 2026`,
          `${first}-${second} Oct 2026`,
          `${first} Oct - ${second} Oct 2026`,
          `${first}, ${second} & 31 Oct 26`,
        ])
          for (const currency of ["USD", "GBP"])
            for (const modelReading of [`2026-10-${String(first).padStart(2, "0")}`, null]) {
              const { date, reasons } = resolve(text, { currency, modelReading });
              const right = date === `2026-10-${String(first).padStart(2, "0")}`;
              if (!right && (modelReading || reasons.length === 0)) wrong.push(`${text} ${date}`);
            }
    expect(wrong).toEqual([]);
  });

  it("reads only the start of a long text", () => {
    const long = `5 Dec 2026${" ".repeat(60)}7 Jan 2025`;
    expect(resolve(long, { currency: "GBP" })).toMatchObject({ date: "2026-12-05", reasons: [] });
    // Cut inside its year, a date is not read as an older one.
    expect(resolve(`${" ".repeat(55)}5 Dec 2026`, { currency: "GBP" }).date).toBeNull();
    const started = performance.now();
    resolve(`dec${" ".repeat(40_000)}5${" ".repeat(40_000)}`);
    expect(performance.now() - started).toBeLessThan(100);
  });

  it("keeps an old printed date the model's reading shares no day and month with", () => {
    const old = { date: "2022-06-13", calendar: "gregory", reasons: ["date_ambiguous"] };
    for (const modelReading of [uploadDay, "2026-06-06"])
      expect(resolve("13/06/22", { currency: "GBP", modelReading })).toEqual(old);
    // The month is named, so its number is not a printed day.
    expect(resolve("11-Feb-21", { modelReading: "2026-11-02" }).date).toBe("2021-02-11");
  });

  it("uses the currency's order when the model gives no reading, flagged", () => {
    for (const [text, currency] of [
      ["12/05/2026", "USD"],
      ["05/12/2026", "GBP"],
    ] as const)
      expect(resolve(text, { currency })).toMatchObject({
        date: "2026-12-05",
        reasons: ["date_ambiguous"],
      });
  });

  it("keeps null when an unread date may be Bikram Sambat, whatever the model read", () => {
    for (const date of [
      { text: "32/03/2081" },
      { text: "81.07.15" },
      { text: "20810715" },
      { text: "?? ?? 2083" },
      { text: "smudged", label: "Miti" },
      { text: "smudged", calendar: "bikram-sambat" },
    ])
      expect(resolve("", { dates: [date], currency: "NPR", modelReading: "2026-10-31" })).toEqual({
        date: null,
        calendar: null,
        reasons: ["date_implausible"],
      });
  });

  it("keeps null when the printed text has no digits", () => {
    for (const text of ["Date:", "smudged", ""])
      expect(resolve(text, { currency: "GBP", modelReading: uploadDay })).toEqual({
        date: null,
        calendar: null,
        reasons: ["date_implausible"],
      });
  });

  it("keeps null when the model's reading is out of range too", () => {
    for (const modelReading of ["2027-01-05", "1998-12-05", "2026-02-30", "5 Dec", null])
      expect(resolve("5 grudnia 2026", { modelReading })).toMatchObject({
        date: null,
        reasons: ["date_implausible"],
      });
  });
});

/** Every day of 2026 printed all-digit and read right by the model, uploaded a month later. */
describe("a correctly read all-digit date", () => {
  const flagged = (monthFirst: boolean, currency: string | null) => {
    let count = 0;
    for (let index = 0; index < 365; index++) {
      const day = new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
      const [y, m, d] = day.split("-");
      const resolved = resolveReceiptDate({
        dates: [{ text: monthFirst ? `${m}/${d}/${y}` : `${d}/${m}/${y}` }],
        modelReading: day,
        uploadDay: new Date(Date.UTC(2026, 0, 31 + index)).toISOString().slice(0, 10),
        currency,
      });
      expect(resolved.date).toBe(day);
      if (resolved.reasons.length > 0) count++;
    }
    return count;
  };

  it("is flagged only where the order is not known", () => {
    expect([flagged(true, "USD"), flagged(false, "GBP"), flagged(false, "INR")]).toEqual([0, 0, 0]);
    expect(flagged(true, null)).toBeGreaterThan(0);
    expect(flagged(true, "NPR")).toBeGreaterThan(0);
  });
});
