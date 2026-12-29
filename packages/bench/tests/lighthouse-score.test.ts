import { describe, expect, it } from "vitest";
import {
  failingAudits,
  median,
  summarize,
  tableRow,
  unscored,
  type Report,
} from "../lighthouse-score";

/** A run with one weighted audit (`contrast`) and one metric (LCP). */
const report = (perf: number | null, lcp: number, contrast: number): Report => ({
  categories: {
    performance: {
      score: perf,
      auditRefs: [{ id: "largest-contentful-paint", weight: 25 }],
    },
    accessibility: { score: 0.95, auditRefs: [{ id: "contrast", weight: 7 }] },
    "best-practices": { score: 1, auditRefs: [] },
    seo: { score: 1, auditRefs: [] },
  },
  audits: {
    "largest-contentful-paint": { score: 0.5, title: "LCP", numericValue: lcp },
    contrast: { score: contrast, title: "Contrast is too low" },
  },
});

describe("median", () => {
  it("takes the middle run, or the mean of the middle two", () => {
    expect(median([9, 1, 5])).toBe(5);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });
});

describe("summarize", () => {
  it("prints medians with the perf range", () => {
    const runs = [report(0.9, 2000, 1), report(1, 1000, 1), report(0.95, 1500, 1)];
    expect(tableRow("/", "mobile", summarize(runs))).toMatch(
      /^\| \/ \| mobile \| 95 \(90-100\) \| 95 \| 100 \| 100 \| 1500 \| /,
    );
  });
});

describe("unscored", () => {
  it("rejects a run without a score, which would make the median NaN", () => {
    expect(unscored(report(null, 1500, 1))).toBe("no score for performance");
    expect(unscored(report(0, 1500, 1))).toBeUndefined();
  });
});

describe("failingAudits", () => {
  it("lists weighted audits that failed in at least half the runs, not the metrics", () => {
    const failing = report(1, 1000, 0);
    const passing = report(1, 1000, 1);
    expect(failingAudits([failing, failing, passing])).toEqual(["contrast (Contrast is too low)"]);
    expect(failingAudits([failing, passing, passing])).toEqual([]);
  });
});
