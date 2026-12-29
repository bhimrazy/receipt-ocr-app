import { describe, expect, it } from "vitest";
import { isFailing } from "../src/ocr-health";

const run = (scans: number, hours: number) => ({
  scans,
  since: new Date("2026-12-03T09:00:00Z"),
  latest: new Date(Date.parse("2026-12-03T09:00:00Z") + hours * 3_600_000),
});

describe("isFailing", () => {
  it("needs three scans failing over at least six hours", () => {
    expect(isFailing(run(3, 6))).toBe(true);
    expect(isFailing(run(2, 24 * 20))).toBe(false);
    expect(isFailing(run(200, 5.9))).toBe(false);
  });

  it("works at a few scans a week", () => {
    expect(isFailing(run(3, 24 * 10))).toBe(true);
  });
});
