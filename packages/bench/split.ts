// Tune/holdout split of the benchmark fixtures, by fixture id. Tune is for editing the prompt; holdout is
// only reported. Never read holdout misses while editing the prompt.
export const SETS = ["all", "tune", "holdout"] as const;
export type FixtureSet = (typeof SETS)[number];

/**
 * Frozen list: 3 of the 9 real receipts (two CORD, one Commons), chosen from those whose specifics the prompt and field
 * definitions don't quote (review P1-2). Every other fixture, synthetic ones included, is tune. Adding a fixture never moves another;
 * a new one is tune unless it is added here on purpose.
 */
export const HOLDOUT: ReadonlySet<string> = new Set([
  "cord-000033",
  "cord-000750",
  "hk-seafood-bill-2026",
]);

export const inSet = (id: string, set: FixtureSet) =>
  set === "all" || (set === "holdout") === HOLDOUT.has(id);
