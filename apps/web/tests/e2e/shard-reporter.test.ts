import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { deal, secondsOf } from "@/e2e/shard-reporter";

const run = promisify(execFile);

/** What Playwright itself says it would run, one `[project] › file:line › title` each. */
async function listed(...args: string[]) {
  const { stdout } = await run("bunx", ["playwright", "test", "--list", ...args], {
    cwd: path.join(import.meta.dirname, "../.."),
    // Skipped tests count for nothing, so this turns on what CI's shards run. Without CI there is no
    // HTML report, which these runs side by side would write to one folder.
    env: {
      ...process.env,
      CI: "",
      E2E_UPLOAD: "1",
      E2E_VISITOR_ANALYTICS: "1",
      RECEIPT_TO_CSV_PAGE: "1",
    },
  });
  const tests = stdout.split("\n").filter((line) => line.startsWith("  ["));
  expect(stdout).toContain(`Total: ${tests.length} tests in`);
  return tests;
}
/** These need a build of their own, so they skip themselves in the shards. */
const ELSEWHERE = ["turnstile.spec.ts", "consent-ga.spec.ts", "receipt-to-csv-off.spec.ts"];
const fileOf = (test: string) => /› (\S+\.spec\.ts):/.exec(test)![1]!;

describe("e2e shards", () => {
  it("run every test of the suite once, serial files whole, in about equal time", async () => {
    const total = 4;
    // Alone first: it fills Playwright's compile cache. Processes filling it side by side can read a
    // file before its source map is there, and then list a test under its compiled line.
    const all = await listed();
    const shards = await Promise.all(
      Array.from({ length: total }, (_, i) => listed(`--shard=${i + 1}/${total}`)),
    );
    expect(shards.flat().sort()).toEqual([...all].sort());
    expect(new Set(shards.flat()).size).toBe(all.length);
    for (const file of ["mobile-nav.spec.ts", "app-shell-phone.spec.ts", "backups.spec.ts"]) {
      expect(shards.filter((tests) => tests.some((t) => fileOf(t) === file))).toHaveLength(1);
    }
    const seconds = shards.map((tests) =>
      tests
        .map(fileOf)
        .filter((file) => !ELSEWHERE.includes(file))
        .reduce((sum, file) => sum + secondsOf(file), 0),
    );
    expect(Math.max(...seconds) - Math.min(...seconds)).toBeLessThanOrEqual(2);
  }, 60_000);

  it("deals units to the emptiest shard, large ones first", () => {
    expect(deal([1, 1, 1, 1, 1, 1], 3)).toEqual([0, 1, 2, 0, 1, 2]);
    expect(deal([1, 1, 5, 1, 1, 1, 1], 2)).toEqual([1, 1, 0, 1, 1, 1, 0]);
  });
});
