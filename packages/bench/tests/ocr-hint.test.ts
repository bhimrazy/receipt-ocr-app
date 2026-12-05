import { describe, expect, it } from "vitest";
import { identifierAccuracy, substringDistance } from "../ocr-hint";

describe("substringDistance", () => {
  it("is the fewest edits to any stretch of the text", () => {
    expect(substringDistance("AB12", "XXAB12YY")).toBe(0);
    expect(substringDistance("AB12", "XXAB1ZYY")).toBe(1);
    expect(substringDistance("AB12", "AB2")).toBe(1);
    expect(substringDistance("AB12", "")).toBe(4);
  });
});

describe("identifierAccuracy", () => {
  it("finds the line holding the number, ignoring case, spaces and punctuation", () => {
    const lines = ["SAMPLE STORE", "Bill No : inv-0042/83", "Total 10.00"];
    expect(identifierAccuracy("INV-0042/83", lines)).toEqual({ accuracy: 1, line: 1 });
  });

  it("scores a misread character as a share of the number's length", () => {
    // Two Os read for 0s: two edits in nine key characters.
    const { accuracy } = identifierAccuracy("INV-0042/83", ["Bill No: INV-OO42/83"]);
    expect(accuracy).toBeCloseTo(1 - 2 / 9);
  });

  it("is 0 when nothing was read", () => {
    expect(identifierAccuracy("INV-1", [])).toEqual({ accuracy: 0, line: -1 });
  });
});
