import { describe, expect, it } from "vitest";
import { cell } from "@/lib/csv-cells";

describe("cell formula guard", () => {
  it.each(["=1+1", "+1", "-1+A1", "@SUM(A1)", "\t=1"])(
    "prefixes a leading trigger: %j",
    (value) => {
      expect(cell(value)).toBe(`'${value}`);
    },
  );

  it.each([
    [" =1+1", "' =1+1"],
    ["  @SUM(A1)", "'  @SUM(A1)"],
    ["\t=1", "'\t=1"],
    ["\r=1", "' =1"],
    ["\n=1", "' =1"],
    ["\r\n=1", "' =1"],
    ["\r\n\t -1+A1", "' \t -1+A1"],
  ])("sees through leading whitespace and line breaks: %j", (value, expected) => {
    expect(cell(value)).toBe(expected);
  });

  it.each(["-5.00", "-5", "12.50", 7, -3.2])("leaves a plain number alone: %j", (value) => {
    expect(cell(value)).toBe(String(value));
  });

  it("leaves ordinary text and blanks alone", () => {
    expect(cell("Corner Store")).toBe("Corner Store");
    expect(cell(" Corner Store")).toBe(" Corner Store");
    expect(cell(null)).toBe("");
    expect(cell(undefined)).toBe("");
  });

  it("still guards each ; segment and quotes the result", () => {
    expect(cell("Cafe; =HYPERLINK(A1)")).toBe(`"Cafe; '=HYPERLINK(A1)"`);
  });
});
