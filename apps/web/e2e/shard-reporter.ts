/**
 * Decides which tests `--shard=i/n` runs. Playwright's own split cuts the suite into consecutive blocks,
 * which puts the whole camera project, the slowest tests, on the last machine. This deals tests out one
 * at a time by how long they take, so every machine finishes at about the same time.
 */
import path from "node:path";
import type { FullConfig, Reporter, Suite, TestCase, TestRun } from "@playwright/test/reporter";

/** Rough seconds a test of these specs takes in CI. Only the slow ones: the rest are about 2. */
const SECONDS: Record<string, number> = {
  "originals.spec.ts": 38,
  "capture.spec.ts": 7,
  "upload.spec.ts": 7,
  "admin.spec.ts": 6,
  "passkey.spec.ts": 6,
  "admin-ops.spec.ts": 5,
  "history-bulk.spec.ts": 5,
  "backups.spec.ts": 4,
  "groups.spec.ts": 4,
  "visitor-analytics.spec.ts": 4,
  "receipt-review.spec.ts": 3,
};
export const secondsOf = (file: string) => SECONDS[path.basename(file)] ?? 2;

/** The shard, from 0, of each unit: largest first, each to the shard with the least so far. */
export function deal(sizes: readonly number[], shards: number): number[] {
  const load = Array.from({ length: shards }, () => 0);
  const shardOf = sizes.map(() => 0);
  const order = sizes.map((_, unit) => unit).sort((a, b) => sizes[b]! - sizes[a]! || a - b);
  for (const unit of order) {
    const shard = load.indexOf(Math.min(...load));
    shardOf[unit] = shard;
    load[shard]! += sizes[unit]!;
  }
  return shardOf;
}

/** The outermost suite whose tests must run in order on one worker, else the test itself. */
function unitOf(test: TestCase, testRun: TestRun): TestCase | Suite {
  let unit: TestCase | Suite = test;
  for (
    let suite: Suite | undefined = test.parent;
    suite && suite.type !== "project" && suite.type !== "root";
    suite = suite.parent
  ) {
    if (testRun.mode(suite) !== "parallel") unit = suite;
  }
  return unit;
}

export default class ShardReporter implements Reporter {
  // An error here ends the run, so a failed split can't pass with fewer tests.
  async preprocess({
    config,
    suite,
    testRun,
  }: {
    config: FullConfig;
    suite: Suite;
    testRun: TestRun;
  }) {
    if (!config.shard) return;
    testRun.skipSharding();
    const units = new Map<TestCase | Suite, TestCase[]>();
    for (const test of suite.allTests()) {
      const unit = unitOf(test, testRun);
      units.set(unit, [...(units.get(unit) ?? []), test]);
    }
    const groups = [...units.values()];
    // Tests skipped by their declaration take no time, so they don't count.
    const sizes = groups.map((tests) =>
      tests
        .filter((t) => t.expectedStatus !== "skipped")
        .reduce((sum, t) => sum + secondsOf(t.location.file), 0),
    );
    const shardOf = deal(sizes, config.shard.total);
    const mine = config.shard.current - 1;
    groups.forEach((tests, i) => {
      if (shardOf[i] !== mine) for (const test of tests) testRun.exclude(test);
    });
  }

  printsToStdio() {
    return false;
  }
}
