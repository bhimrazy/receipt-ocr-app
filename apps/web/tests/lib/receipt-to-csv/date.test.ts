import { describe, expect, it } from "vitest";
import { datesIn } from "@/lib/receipt-to-csv/date";

const today = new Date("2026-12-04T10:00:00Z");
const isos = (text: string, monthFirst = false) =>
  datesIn(text, today, monthFirst).map((d) => d.iso);

describe("datesIn", () => {
  it.each([
    ["2026-10-21", "2026-10-21"],
    ["2026/10/18", "2026-10-18"],
    ["21/10/2026", "2026-10-21"],
    ["10/21/2026", "2026-10-21"],
    ["04.11.2026", "2026-11-04"],
    ["21 Oct 2026", "2026-10-21"],
    ["21-Oct-2026", "2026-10-21"],
    ["October 21, 2026", "2026-10-21"],
    ["Date: 21/10/26", "2026-10-21"],
  ])("reads %s", (text, iso) => {
    expect(isos(text)).toEqual([iso]);
  });

  it("never reads a Bikram Sambat date as Gregorian", () => {
    expect(isos("2081/04/09")).toEqual([]);
    expect(isos("09/04/2081")).toEqual([]);
    expect(isos("15/07/2082")).toEqual([]);
  });

  it("rejects future years, impossible days and dates before 2000", () => {
    expect(isos("2027-01-01")).toEqual([]);
    expect(isos("31/02/2026")).toEqual([]);
    expect(isos("01/01/1999")).toEqual([]);
  });

  it("keeps both readings when day and month could swap", () => {
    const [date] = datesIn("05/06/2026", today, false);
    expect(date).toMatchObject({ iso: "2026-06-05", alternative: "2026-05-06" });
    expect(datesIn("05/06/2026", today, true)[0]).toMatchObject({
      iso: "2026-05-06",
      alternative: "2026-06-05",
    });
  });

  it("has no alternative when the day is above 12 or both parts match", () => {
    expect(datesIn("21/10/2026", today, false)[0]?.alternative).toBeNull();
    expect(datesIn("05/05/2026", today, false)[0]?.alternative).toBeNull();
  });

  it("does not find a date inside a longer number", () => {
    expect(isos("Ref 1234-56-7890")).toEqual([]);
    expect(isos("0123456789")).toEqual([]);
  });

  describe("a Gregorian and a Bikram Sambat date glued with a bracket", () => {
    it.each([
      "12/10/2026(26/08/2083)",
      "12/10/26(26/08/2083)",
      "Date: 2026-10-12(2083-06-26)",
      "2083-06-26(2026-10-12)",
    ])("reads only the Gregorian date in %s", (text) => {
      expect(isos(text)).toEqual(["2026-10-12"]);
    });

    it("reads nothing from the Bikram Sambat date alone", () => {
      expect(isos("(26/08/2083)")).toEqual([]);
      expect(isos("(2083-06-26)")).toEqual([]);
    });
  });

  describe("month names", () => {
    it.each([
      ["OCT 17, 2026", "2026-10-17"],
      ["17 Oct 2026", "2026-10-17"],
      ["Oct-17-2026", "2026-10-17"],
      ["17-OCT-2026", "2026-10-17"],
      ["Oct. 17 2026", "2026-10-17"],
      ["Date: 17-OCT-26", "2026-10-17"],
      ["17 Oct 26", "2026-10-17"],
    ])("reads %s", (text, iso) => {
      expect(isos(text)).toEqual([iso]);
    });

    it.each([
      ["Table 5 Date 17 Oct 2026", ["2026-10-17"]],
      ["Bill 12 Date 17 Oct 2026", ["2026-10-17"]],
      ["2 pcs 17-OCT-2026", ["2026-10-17"]],
      ["Oct 17 2026 and 20 Nov 2026", ["2026-10-17", "2026-11-20"]],
      ["Order 7 Oct 17, 2026", ["2026-10-17"]],
    ])("keeps a real date after a rejected word: %s", (text, expected) => {
      expect(isos(text)).toEqual(expected);
    });

    it("marks a two-digit year so it is only trusted next to a label", () => {
      expect(datesIn("17-OCT-26", today, false)[0]?.shortYear).toBe(true);
      expect(datesIn("17-OCT-2026", today, false)[0]?.shortYear).toBe(false);
    });

    it.each([
      ["OC1 17, 2026", "2026-10-17"],
      ["0CT 17 2026", "2026-10-17"],
      ["17 OC1 2026", "2026-10-17"],
      ["N0V 3 2026", "2026-11-03"],
      ["3 N0V 2026", "2026-11-03"],
      ["SEP1 3 2026", "2026-09-03"],
      ["Ju1y 4, 2026", "2026-07-04"],
      ["3 JU1 2026", "2026-07-03"],
      ["Apri1 3 2026", "2026-04-03"],
    ])("repairs the digits OCR put in the month word of %s", (text, iso) => {
      expect(isos(text)).toEqual([iso]);
    });

    it("never builds a date from digits outside a month word", () => {
      expect(isos("101 17 2026")).toEqual([]);
      expect(isos("100 3 2026")).toEqual([]);
      expect(isos("17 100 2026")).toEqual([]);
      expect(isos("Tel 011 17 2026")).toEqual([]);
      expect(isos("OC17 2026")).toEqual([]);
    });

    it("rejects whole words that only contain a month", () => {
      expect(isos("Decaf 12 2024")).toEqual([]);
      expect(isos("Mayo 5 2026")).toEqual([]);
    });

    it("does not read a time, an amount or an invoice number as a short year", () => {
      expect(isos("17 Oct 12:30")).toEqual([]);
      expect(isos("17 Oct 26.50")).toEqual([]);
      expect(isos("17 Oct 26,50")).toEqual([]);
      expect(isos("17 Oct 2026123")).toEqual([]);
      expect(isos("17 Oct 20")).toEqual([]);
    });
  });

  describe("a two-digit year first", () => {
    it("is refused: 26-10-12 would be 2012 day first and a guess year first", () => {
      expect(isos("26-10-12")).toEqual([]);
      expect(isos("Date: 26/10/12")).toEqual([]);
    });

    it("keeps day first when that reading is a recent date", () => {
      expect(isos("12-10-26")).toEqual(["2026-10-12"]);
    });

    it("reads nothing from a year written with three digits", () => {
      expect(isos("083-4-04")).toEqual([]);
    });
  });
});
