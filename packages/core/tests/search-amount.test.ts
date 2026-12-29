import { describe, expect, it } from "vitest";
import { searchAmount } from "../src/search-amount";

describe("searchAmount", () => {
  it.each([
    ["118", "118.00"],
    ["1,180.50", "1180.50"],
    ["1.180,50", "1180.50"],
    ["1.180,50 €", "1180.50"],
    ["-1.180,5", "-1180.50"],
    ["1.234.567,89", "1234567.89"],
    ["1.180.500", "1180500.00"],
    ["Rs 500", "500.00"],
    ["Rs. 500", "500.00"],
    ["rs.1,180.50", "1180.50"],
    ["NPR 500", "500.00"],
    ["Rs ५००", "500.00"],
  ])("reads %s as %s", (q, expected) => {
    expect(searchAmount(q)).toBe(expected);
  });

  // 1.180 is 1.18 to one reader and 1180 to another.
  it.each(["1.180", "12.34,50", "1.18,50", "INV 1031", "Rs", "NPR trip", "2026-12-29", "%", ""])(
    "does not read %j as an amount",
    (q) => {
      expect(searchAmount(q)).toBeNull();
    },
  );
});
