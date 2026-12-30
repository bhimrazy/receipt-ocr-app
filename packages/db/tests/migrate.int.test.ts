/**
 * `migrate.ts` as the workflow runs it, on a scratch database next to DATABASE_URL's: a migration whose
 * journal `when` is older than one already applied is skipped by the migrator, and the run must fail.
 * Skipped unless INTEGRATION=1.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const enabled = process.env.INTEGRATION === "1";
const script = path.join(import.meta.dirname, "../src/migrate.ts");
const scratch = `migrate_probe_${process.pid}`;

describe.skipIf(!enabled)("migrate.ts (integration)", () => {
  const url = new URL(process.env.DATABASE_URL ?? "postgres://localhost/x");
  const scratchUrl = new URL(url);
  scratchUrl.pathname = `/${scratch}`;
  let folder = "";

  const admin = async (statement: string) => {
    const client = new pg.Client(url.toString());
    await client.connect();
    await client.query(statement).finally(() => client.end());
  };

  /** Writes a migrations folder where each entry creates the table named by its tag, then runs it. */
  const migrate = (entries: { tag: string; when: number }[]) => {
    for (const { tag } of entries) {
      writeFileSync(path.join(folder, `${tag}.sql`), `CREATE TABLE "${tag}" (id int);`);
    }
    const journal = entries.map((entry, idx) => ({
      idx,
      version: "7",
      breakpoints: true,
      ...entry,
    }));
    writeFileSync(
      path.join(folder, "meta/_journal.json"),
      JSON.stringify({ version: "7", dialect: "postgresql", entries: journal }),
    );
    const { status, stdout, stderr } = spawnSync("bun", [script, folder], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, DIRECT_URL: scratchUrl.toString(), GITHUB_ACTIONS: "true" },
    });
    return { status, stdout, stderr };
  };

  beforeAll(async () => {
    folder = mkdtempSync(path.join(tmpdir(), "migrate-probe-"));
    mkdirSync(path.join(folder, "meta"));
    await admin(`create database ${scratch}`);
  });

  afterAll(async () => {
    rmSync(folder, { recursive: true, force: true });
    await admin(`drop database if exists ${scratch} with (force)`);
  });

  it("applies what is pending, and a second run has nothing to do", () => {
    const entries = [{ tag: "0000_first", when: 3_000 }];
    expect(migrate(entries)).toMatchObject({ status: 0, stderr: "" });
    expect(migrate(entries)).toMatchObject({ status: 0, stderr: "" });
  });

  it("fails and names a migration the migrator skipped, even beside one it applied", () => {
    const result = migrate([
      { tag: "0000_first", when: 3_000 },
      { tag: "0001_older", when: 2_000 },
      { tag: "0002_newer", when: 4_000 },
    ]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not applied: 0001_older.");
    expect(result.stdout).toContain("::error::Migration not applied: 0001_older.");
    expect(result.stdout).toContain("db:migrate: applied");
  });
});
