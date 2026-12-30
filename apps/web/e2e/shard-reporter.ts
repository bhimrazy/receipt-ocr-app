/**
 * Decides which tests `--shard=i/n` runs. Playwright's own split cuts the suite into consecutive blocks,
 * which puts the whole camera project, the slowest tests, on the last machine. This deals tests out one
 * at a time, so a slow file is spread over every machine, and a new spec needs no upkeep.
 */
import type { FullConfig, Reporter, Suite, TestCase, TestRun } from "@playwright/test/reporter";

/** The shard, from 0, of each unit: largest first, each to the shard with the fewest tests so far. */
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
    const sizes = groups.map((tests) => tests.filter((t) => t.expectedStatus !== "skipped").length);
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
