import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const script = path.join(import.meta.dirname, "../ci-gate.sh");
const workflow = readFileSync(path.join(import.meta.dirname, "../../workflows/ci.yml"), "utf8");
const dir = mkdtempSync(path.join(tmpdir(), "ci-gate-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const HEAVY = ["checks", "docker", "integration", "e2e", "e2e-turnstile"];
const JOBS = ["changes", "static", "audit", "zizmor", ...HEAVY];
const PROOF = "7 https://ci.test/runs/99";

type Outputs = { code: string; app: string; workflows: string; proof: string; unproved?: string };

function gate(
  event: "pull_request" | "push",
  outputs: Partial<Outputs> = {},
  results: Record<string, string> = {},
) {
  const all = { code: "true", app: "true", workflows: "true", proof: "", ...outputs };
  const needs = Object.fromEntries(
    JOBS.map((job) => [
      job,
      { result: results[job] ?? "success", outputs: job === "changes" ? all : {} },
    ]),
  );
  return run(event, needs);
}
function run(event: string, needs: object) {
  const summary = path.join(dir, "summary");
  const output = path.join(dir, "output");
  writeFileSync(summary, "");
  writeFileSync(output, "");
  const { status } = spawnSync("bash", [script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      NEEDS: JSON.stringify(needs),
      GITHUB_EVENT_NAME: event,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_OUTPUT: output,
    },
  });
  return {
    passed: status === 0,
    summary: readFileSync(summary, "utf8"),
    complete: readFileSync(output, "utf8") === "complete=true\n",
  };
}
const skipped = (...names: string[]) => Object.fromEntries(names.map((name) => [name, "skipped"]));

describe("CI OK", () => {
  it("passes and calls the run complete when every job ran", () => {
    expect(gate("pull_request")).toMatchObject({ passed: true, complete: true });
    expect(gate("push")).toMatchObject({ passed: true, complete: true });
  });

  it("still calls it complete without the workflow audit, which a PR may not need", () => {
    const result = gate("pull_request", { workflows: "false" }, skipped("zizmor"));
    expect(result).toMatchObject({ passed: true, complete: true });
  });

  it("passes a docs-only PR, but not as complete", () => {
    const docs = { code: "false", app: "false", workflows: "false" };
    const result = gate("pull_request", docs, skipped("zizmor", ...HEAVY));
    expect(result).toMatchObject({ passed: true, complete: false });
  });

  it("names the PR run it relied on when main skips the slow jobs", () => {
    const result = gate("push", { proof: PROOF }, skipped(...HEAVY));
    expect(result.passed).toBe(true);
    expect(result.summary).toContain("https://ci.test/runs/99, PR #7's run");
  });

  it("says on main why there was no proof", () => {
    expect(gate("push", { unproved: "bun.lock changed." }).summary).toContain("bun.lock changed.");
  });

  it.each(JOBS)("fails when %s failed or was cancelled, with a proof or without", (job) => {
    for (const result of ["failure", "cancelled"]) {
      expect(gate("pull_request", {}, { [job]: result }).passed).toBe(false);
      expect(gate("push", {}, { [job]: result }).passed).toBe(false);
      const others = skipped(...HEAVY.filter((name) => name !== job));
      expect(gate("push", { proof: PROOF }, { ...others, [job]: result }).passed).toBe(false);
    }
  });

  it.each(JOBS)("fails when %s was skipped without a reason", (job) => {
    expect(gate("pull_request", {}, skipped(job)).passed).toBe(false);
    expect(gate("push", {}, skipped(job)).passed).toBe(false);
  });

  it.each(["changes", "static", "audit", "zizmor"])("fails when a proof skips %s", (job) => {
    expect(gate("push", { proof: PROOF }, skipped(job, ...HEAVY)).passed).toBe(false);
  });

  it("doesn't let main skip by changed files, or a PR by a proof", () => {
    const docs = { code: "false", app: "false", workflows: "false" };
    expect(gate("push", docs, skipped("zizmor", ...HEAVY)).passed).toBe(false);
    expect(gate("pull_request", { proof: PROOF }, skipped(...HEAVY)).passed).toBe(false);
  });

  it("fails without jobs to judge", () => {
    expect(run("push", {}).passed).toBe(false);
    expect(run("push", { changes: { result: "success", outputs: { proof: PROOF } } }).passed).toBe(
      false,
    );
  });
});

describe("ci.yml", () => {
  const jobs = new Map(
    workflow
      .slice(workflow.indexOf("\njobs:\n"))
      .split(/\n(?= {2}[\w-]+:\n)/)
      .slice(1)
      .map((text) => [text.trim().split(":")[0]!, text]),
  );

  it("has the jobs these tests know, and CI OK needs every other one", () => {
    expect([...jobs.keys()].sort()).toEqual([...JOBS, "ci-ok"].sort());
    const needs = /needs: \[(.*)\]/.exec(jobs.get("ci-ok")!)![1]!.split(", ");
    expect(needs.sort()).toEqual([...JOBS].sort());
  });

  it("skips only the slow jobs on a proof", () => {
    const skippable = [...jobs].filter(([, text]) => /^ {4}if: .*outputs\.proof/m.test(text));
    expect(skippable.map(([name]) => name).sort()).toEqual([...HEAVY].sort());
  });

  it("calls the workflow audit what proved-by-pr.sh calls it", () => {
    const name = /^ {4}name: (.*)$/m.exec(jobs.get("zizmor")!)![1]!;
    const proof = readFileSync(path.join(import.meta.dirname, "../proved-by-pr.sh"), "utf8");
    expect(proof).toContain(`.name == "${name}"`);
  });
});
