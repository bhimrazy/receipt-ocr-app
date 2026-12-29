/**
 * proved-by-pr.sh against real git repositories and a stand-in `gh`: each case is one way the slow jobs
 * could be skipped on main without having passed on the same files.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const script = path.join(import.meta.dirname, "../proved-by-pr.sh");
const repo = "example/app";
const dir = mkdtempSync(path.join(tmpdir(), "proved-by-pr-"));
const origin = path.join(dir, "origin");
const bin = path.join(dir, "bin");
const api = path.join(dir, "api");

function git(cwd: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  if (status !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
  return stdout.trim();
}
/** Commits `files` on top of `parent` and returns the commit. */
function commit(parent: string, files: Record<string, string>) {
  git(origin, "checkout", "-q", "--detach", parent);
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(origin, name), text);
  git(origin, "add", "-A");
  git(origin, "commit", "-q", "-m", "change");
  return git(origin, "rev-parse", "HEAD");
}
const treeOf = (sha: string) => git(origin, "rev-parse", `${sha}^{tree}`);
/** The commit GitHub makes for a squash merge: `head`'s files on top of `parent`. */
const squash = (parent: string, head: string) =>
  git(origin, "commit-tree", treeOf(head), "-p", parent, "-m", "squashed");

let base: string;
let head: string;
let merged: string;

type Job = { name: string; conclusion: string | null; steps?: object[] };
type Fixture = {
  runAttempt?: string;
  pushed: string;
  before: string;
  pulls: unknown[];
  runs: Record<string, unknown>[];
  runsTotal?: number;
  jobs: Job[];
  jobsTotal?: number;
};
const pull = (over = {}) => ({
  number: 7,
  merged_at: "2026-01-01T00:00:00Z",
  merge_commit_sha: merged,
  base: { ref: "main", repo: { full_name: repo } },
  head: { sha: head },
  ...over,
});
const ciRun = (over = {}) => ({
  id: 99,
  run_number: 5,
  event: "pull_request",
  path: ".github/workflows/ci.yml",
  head_sha: head,
  repository: { full_name: repo },
  head_repository: { full_name: repo },
  status: "completed",
  conclusion: "success",
  html_url: "https://ci.test/runs/99",
  ...over,
});
const ciOk = (tree: string, conclusion = "success") => ({
  name: "CI OK",
  conclusion: "success",
  steps: [
    { name: "Set up job", conclusion: "success" },
    { name: `Tested tree ${tree}`, conclusion },
  ],
});
const jobs = (...extra: Job[]): Job[] => [
  { name: "Typecheck, test, build", conclusion: "success", steps: [] },
  { name: "Docker image", conclusion: "success", steps: [] },
  ...extra,
];

let fixture: Fixture;

function prove() {
  const checkout = mkdtempSync(path.join(dir, "checkout-"));
  git(checkout, "init", "-q");
  git(checkout, "remote", "add", "origin", `file://${origin}`);
  git(checkout, "fetch", "-q", "--depth=2", "origin", fixture.pushed);
  git(checkout, "checkout", "-q", "FETCH_HEAD");
  const answers = {
    pulls: fixture.pulls,
    runs: { total_count: fixture.runsTotal ?? fixture.runs.length, workflow_runs: fixture.runs },
    jobs: { total_count: fixture.jobsTotal ?? fixture.jobs.length, jobs: fixture.jobs },
  };
  for (const [name, body] of Object.entries(answers)) {
    if (!existsSync(path.join(api, name))) {
      writeFileSync(path.join(api, name), JSON.stringify(body));
    }
  }
  const { status, stdout, stderr } = spawnSync("bash", [script, fixture.before], {
    cwd: checkout,
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      API: api,
      GITHUB_REPOSITORY: repo,
      ...(fixture.runAttempt && { GITHUB_RUN_ATTEMPT: fixture.runAttempt }),
      PROOF_RETRY_SECONDS: "0",
    },
  });
  return { status, stdout, stderr };
}
/** Makes one API call answer `body` as is; `null` makes it fail as `gh` does on an HTTP error. */
const answer = (call: "pulls" | "runs" | "jobs", body: string | null) =>
  writeFileSync(path.join(api, call), body ?? "HTTP 502");

beforeAll(() => {
  mkdirSync(origin);
  mkdirSync(bin);
  git(origin, "init", "-q", "-b", "main");
  git(origin, "config", "user.name", "Test");
  git(origin, "config", "user.email", "test@example.com");
  git(origin, "config", "commit.gpgsign", "false");
  // The commits these tests push are on no branch.
  git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
  writeFileSync(path.join(origin, "bun.lock"), "lock 1");
  writeFileSync(path.join(origin, "app.ts"), "one");
  git(origin, "add", "-A");
  git(origin, "commit", "-q", "-m", "base");
  base = git(origin, "rev-parse", "HEAD");
  head = commit(base, { "app.ts": "two" });
  merged = squash(base, head);
  writeFileSync(
    path.join(bin, "gh"),
    `#!/usr/bin/env bash
case "$*" in
  *"/commits/"*"/pulls"*) name=pulls ;;
  *"/actions/workflows/ci.yml/runs"*) name=runs ;;
  *"/actions/runs/99/jobs"*) name=jobs ;;
  *) echo "unexpected call: $*" >&2; exit 1 ;;
esac
echo "$name" >> "$API/calls"
if [ "$(cat "$API/$name")" = "HTTP 502" ]; then echo "gh: HTTP 502" >&2; exit 1; fi
cat "$API/$name"
`,
  );
  chmodSync(path.join(bin, "gh"), 0o755);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

beforeEach(() => {
  rmSync(api, { recursive: true, force: true });
  mkdirSync(api);
  fixture = {
    runAttempt: "1",
    pushed: merged,
    before: base,
    pulls: [pull()],
    runs: [ciRun()],
    jobs: jobs(ciOk(treeOf(merged))),
  };
});

const expectFullRun = (reason: string | RegExp) => {
  const result = prove();
  expect(result.stderr).toMatch(reason);
  expect(result).toMatchObject({ status: 1, stdout: "" });
};

describe("proved-by-pr.sh", () => {
  it("names the PR and its run when that run tested the pushed tree", () => {
    expect(prove()).toEqual({ status: 0, stdout: "7 https://ci.test/runs/99\n", stderr: "" });
  });

  it("accepts a run whose only skipped job is the workflow audit, which main runs itself", () => {
    fixture.jobs.push({ name: "Workflow audit (zizmor)", conclusion: "skipped" });
    expect(prove().status).toBe(0);
  });

  it("a re-run, or an unknown attempt: a job that failed on main must run again", () => {
    for (const runAttempt of ["2", undefined]) {
      fixture.runAttempt = runAttempt;
      expectFullRun("This is a re-run");
    }
    expect(existsSync(path.join(api, "calls"))).toBe(false);
  });

  describe("a PR that was behind main when it merged", () => {
    /** main got `other.ts` after the PR's branch point, so the squash holds more than the PR's head. */
    const mergeBehindMain = () => {
      const newerMain = commit(base, { "other.ts": "new on main" });
      const both = commit(newerMain, { "app.ts": "two" });
      Object.assign(fixture, {
        pushed: both,
        before: newerMain,
        pulls: [pull({ merge_commit_sha: both })],
      });
      return both;
    };

    it("is proved when its run tested the merge with main as it still was", () => {
      const both = mergeBehindMain();
      expect(treeOf(both)).not.toBe(treeOf(head));
      fixture.jobs = jobs(ciOk(treeOf(both)));
      expect(prove()).toMatchObject({ status: 0, stdout: "7 https://ci.test/runs/99\n" });
    });

    it("is not when main moved after its run, though its head is what the run was for", () => {
      mergeBehindMain();
      fixture.jobs = jobs(ciOk(treeOf(head)));
      expectFullRun("did not test exactly this tree");
    });
  });

  describe("the pushed commit", () => {
    it("several commits pushed at once", () => {
      const second = commit(merged, { "app.ts": "three" });
      Object.assign(fixture, { pushed: second, before: base });
      expectFullRun("not exactly one commit");
    });

    it("main was moved by a force push", () => {
      fixture.before = head;
      expectFullRun("not exactly one commit");
    });

    it("bun.lock changed, though the PR tested the same tree", () => {
      head = commit(base, { "bun.lock": "lock 2" });
      merged = squash(base, head);
      Object.assign(fixture, {
        pushed: merged,
        pulls: [pull()],
        runs: [ciRun()],
        jobs: jobs(ciOk(treeOf(merged))),
      });
      expectFullRun("bun.lock changed");
      head = commit(base, { "app.ts": "two" });
      merged = squash(base, head);
    });
  });

  describe("the merged PR", () => {
    it("none: a direct push, asked for five times", () => {
      fixture.pulls = [];
      expectFullRun("Found 0 merged PRs");
      expect(readFileSync(path.join(api, "calls"), "utf8")).toBe("pulls\n".repeat(5));
    });

    it("the API fails", () => {
      answer("pulls", null);
      expectFullRun("Found 0 merged PRs");
    });

    it("the answer is cut off", () => {
      answer("pulls", '[{"number": 7,');
      expectFullRun("Can't read the PRs");
    });

    it.each([
      ["open", { merged_at: null }],
      ["merged as another commit", { merge_commit_sha: "0".repeat(40) }],
      ["merged into another branch", { base: { ref: "release", repo: { full_name: repo } } }],
      ["of another repository", { base: { ref: "main", repo: { full_name: "other/app" } } }],
    ])("%s", (_, over) => {
      fixture.pulls = [pull(over)];
      expectFullRun("Found 0 merged PRs");
    });

    it("two match", () => {
      fixture.pulls = [pull(), pull({ number: 8 })];
      expectFullRun("Found 2 merged PRs");
    });
  });

  describe("the PR's CI run", () => {
    it.each([
      ["failed", { conclusion: "failure" }],
      ["was cancelled", { conclusion: "cancelled" }],
      ["is still running", { status: "in_progress", conclusion: null }],
      ["belongs to another event", { event: "push" }],
      ["belongs to another workflow", { path: ".github/workflows/preview.yml" }],
      ["tested another commit", { head_sha: "2".repeat(40) }],
      ["ran in another repository", { repository: { full_name: "other/app" } }],
      ["came from a fork", { head_repository: { full_name: "fork/app" } }],
    ])("%s", (_, over) => {
      fixture.runs = [ciRun(over)];
      expectFullRun("did not succeed");
    });

    it("a newer run failed after an older one passed", () => {
      fixture.runs = [ciRun(), ciRun({ id: 100, run_number: 6, conclusion: "failure" })];
      expectFullRun("did not succeed");
    });

    it("there is none, the list is cut short, or the API fails", () => {
      fixture.runs = [];
      expectFullRun("did not succeed");
      rmSync(path.join(api, "runs"));
      Object.assign(fixture, { runs: [ciRun()], runsTotal: 2 });
      expectFullRun("did not succeed");
      answer("runs", null);
      expectFullRun("Can't list CI runs");
      answer("runs", "");
      expectFullRun("did not succeed");
    });
  });

  describe("the run's jobs", () => {
    it.each(["skipped", "failure", "cancelled", "neutral", null])(
      "one ended %s, though the run succeeded",
      (conclusion) => {
        fixture.jobs.push({ name: "E2E (Playwright 1/3)", conclusion });
        expectFullRun("Not every job ran");
      },
    );

    it("the list is empty, cut short, or the API fails", () => {
      fixture.jobs = [];
      expectFullRun("incomplete job list");
      rmSync(path.join(api, "jobs"));
      Object.assign(fixture, { jobs: jobs(ciOk(treeOf(merged))), jobsTotal: 101 });
      expectFullRun("incomplete job list");
      answer("jobs", null);
      expectFullRun("Can't list the jobs");
    });

    it("they tested other files than were pushed", () => {
      fixture.jobs = jobs(ciOk(treeOf(base)));
      expectFullRun("did not test exactly this tree");
    });

    it("the tested tree wasn't recorded, or its step didn't run", () => {
      fixture.jobs = jobs({ name: "CI OK", conclusion: "success", steps: [] });
      expectFullRun("did not test exactly this tree");
      rmSync(path.join(api, "jobs"));
      fixture.jobs = jobs(ciOk(treeOf(merged), "skipped"));
      expectFullRun("did not test exactly this tree");
    });

    it("another job carries the step", () => {
      fixture.jobs = jobs({ ...ciOk(treeOf(merged)), name: "Lookalike" });
      expectFullRun("did not test exactly this tree");
    });
  });
});
