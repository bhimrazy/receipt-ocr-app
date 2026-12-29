/** Medians and table rows for `lighthouse.ts`. */
import type { Result } from "lighthouse";

export const FORM_FACTORS = ["mobile", "desktop"] as const;
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"] as const;
const METRICS = {
  lcp: "largest-contentful-paint",
  fcp: "first-contentful-paint",
  tbt: "total-blocking-time",
  cls: "cumulative-layout-shift",
  si: "speed-index",
} as const;

/** The parts of a Lighthouse result this reads. */
export type Report = {
  categories: Record<
    string,
    { score: number | null; auditRefs: Array<{ id: string; weight: number }> }
  >;
  audits: Record<string, Pick<Result["audits"][string], "score" | "title" | "numericValue">>;
};

export function median(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Why a run can't be used: a category without a score, as when Chrome reports no LCP. */
export function unscored(report: Report): string | undefined {
  const missing = CATEGORIES.filter((id) => report.categories[id]?.score == null);
  return missing.length > 0 ? `no score for ${missing.join(", ")}` : undefined;
}

/** `reports` are runs with every score (`unscored`). */
export function summarize(reports: Report[]) {
  const scores = CATEGORIES.map((id) => reports.map((r) => r.categories[id]!.score! * 100));
  const metric = (id: string) =>
    median(reports.map((r) => r.audits[id]?.numericValue ?? Number.NaN));
  return {
    scores: scores.map(median),
    perfRange: [Math.min(...scores[0]!), Math.max(...scores[0]!)] as const,
    lcp: metric(METRICS.lcp),
    fcp: metric(METRICS.fcp),
    tbt: metric(METRICS.tbt),
    cls: metric(METRICS.cls),
    si: metric(METRICS.si),
  };
}

/** Weighted audits outside the metrics that failed in at least half the runs, worst first. */
export function failingAudits(reports: Report[]): string[] {
  const metrics = new Set<string>(Object.values(METRICS));
  const counts = new Map<string, { title: string; weight: number; failed: number }>();
  for (const report of reports) {
    for (const category of Object.values(report.categories)) {
      for (const { id, weight } of category.auditRefs) {
        const audit = report.audits[id];
        if (!weight || metrics.has(id) || audit?.score == null || audit.score >= 0.9) continue;
        const seen = counts.get(id) ?? { title: audit.title, weight, failed: 0 };
        counts.set(id, { ...seen, failed: seen.failed + 1 });
      }
    }
  }
  return [...counts]
    .filter(([, { failed }]) => failed * 2 >= reports.length)
    .sort(([, a], [, b]) => b.weight - a.weight)
    .map(([id, { title }]) => `${id} (${title})`);
}

export const TABLE_HEAD = [
  "| Page | Form | Perf (range) | A11y | BP | SEO | LCP ms | FCP ms | SI ms | TBT ms | CLS |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
].join("\n");

export function tableRow(page: string, form: string, s: ReturnType<typeof summarize>): string {
  const [perf, ...rest] = s.scores.map((n) => String(Math.round(n)));
  const [low, high] = s.perfRange.map(Math.round);
  const ms = [s.lcp, s.fcp, s.si, s.tbt].map((n) => String(Math.round(n)));
  const cells = [page, form, `${perf} (${low}-${high})`, ...rest, ...ms, s.cls.toFixed(3)];
  return `| ${cells.join(" | ")} |`;
}
