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
});
