import type { PhotoIssue } from "../src/quality/check";

/** One labelled photo: what a person says is wrong with it (empty: fine), and what the check said. */
export type Labelled = {
  id: string;
  /** `ok` photos have no bad labels. */
  labels: PhotoIssue[];
  /** A faded thermal receipt: read separately, since low contrast is the main false-warning risk. */
  faded: boolean;
  issues: PhotoIssue[];
};

export type IssueRates = {
  issue: PhotoIssue;
  /** Photos a person labelled with this issue, and the share the check warned about. */
  positives: number;
  catchRate: number | null;
  /** Fine photos, and the share the check warned about this issue anyway. */
  okPhotos: number;
  falseWarning: number | null;
  /** The same for faded fine photos only. */
  fadedPhotos: number;
  fadedFalseWarning: number | null;
};

const share = (n: number, of: number) => (of === 0 ? null : n / of);

/** False-warning and catch rates per issue, at whatever thresholds produced `issues`. */
export function issueRates(samples: Labelled[], issue: PhotoIssue): IssueRates {
  const positives = samples.filter((s) => s.labels.includes(issue));
  const ok = samples.filter((s) => s.labels.length === 0);
  const faded = ok.filter((s) => s.faded);
  const warned = (list: Labelled[]) => list.filter((s) => s.issues.includes(issue)).length;
  return {
    issue,
    positives: positives.length,
    catchRate: share(warned(positives), positives.length),
    okPhotos: ok.length,
    falseWarning: share(warned(ok), ok.length),
    fadedPhotos: faded.length,
    fadedFalseWarning: share(warned(faded), faded.length),
  };
}

export type RocPoint = { threshold: number; catchRate: number; falseWarning: number };

const warns = (value: number, threshold: number, dir: "below" | "above") =>
  dir === "below" ? value < threshold : value > threshold;

/**
 * Cuts a metric allows: halfway between neighbouring values, and one past each end. `dir` is
 * which side warns, strictly like `checkPhoto` does: `below` for a score that falls with damage
 * (sharpness), `above` for one that rises (glare share).
 */
function cuts(values: number[], dir: "below" | "above") {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const mids = sorted.slice(1).map((v, i) => (v + sorted[i]!) / 2);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const out = [first - 1e-9, ...mids, last + 1e-9];
  return dir === "below" ? out : out.reverse();
}

/** Catch and false-warning rates at every cut of a metric, from least to most sensitive. */
export function roc(values: number[], bad: boolean[], dir: "below" | "above"): RocPoint[] {
  const positives = bad.filter(Boolean).length;
  const negatives = bad.length - positives;
  if (positives === 0 || negatives === 0) return [];
  return cuts(values, dir).map((threshold) => {
    let tp = 0;
    let fp = 0;
    values.forEach((v, i) => {
      if (!warns(v, threshold, dir)) return;
      if (bad[i]) tp++;
      else fp++;
    });
    return { threshold, catchRate: tp / positives, falseWarning: fp / negatives };
  });
}

export const MAX_FALSE_WARNING = 0.05;
export const MAX_FADED_FALSE_WARNING = 0.1;
/** Below this catch rate an issue's warning is not worth shipping. */
export const MIN_CATCH_RATE = 0.5;

/**
 * The most sensitive threshold that keeps false warnings on fine photos at or under
 * `maxFalse` (and on faded fine photos under `maxFadedFalse`). Null when none does, or when
 * it would catch under `MIN_CATCH_RATE`.
 */
export function pickThreshold(
  values: number[],
  bad: boolean[],
  faded: boolean[],
  dir: "below" | "above",
  maxFalse = MAX_FALSE_WARNING,
  maxFadedFalse = MAX_FADED_FALSE_WARNING,
): { threshold: number; catchRate: number; falseWarning: number } | null {
  const fadedOk = faded.filter((f, i) => f && !bad[i]).length;
  let best: { threshold: number; catchRate: number; falseWarning: number } | null = null;
  for (const point of roc(values, bad, dir)) {
    let fadedWarned = 0;
    values.forEach((v, i) => {
      if (warns(v, point.threshold, dir) && faded[i] && !bad[i]) fadedWarned++;
    });
    const fadedRate = fadedOk === 0 ? 0 : fadedWarned / fadedOk;
    if (point.falseWarning <= maxFalse && fadedRate <= maxFadedFalse) {
      if (!best || point.catchRate > best.catchRate) best = point;
    }
  }
  return best && best.catchRate >= MIN_CATCH_RATE ? best : null;
}
