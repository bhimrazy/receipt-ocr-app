/**
 * Global setup of the `int` project: one migrated database per Vitest worker, next to DATABASE_URL's,
 * dropped at the end. Files run in parallel, and suites that read or drain whole tables (jobs, usage,
 * the audit log) would see each other's rows in a shared database. Workers get theirs from
 * int-worker.ts. A query on pg_stat_activity or pg_locks still sees every worker's sessions, so it needs
 * a filter on current_database(). The S3 bucket is shared: suites list only their own prefix.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** Indexed by VITEST_POOL_ID - 1. */
    workerDatabaseUrls: string[];
  }
}

const script = path.join(import.meta.dirname, "../src/migrate.ts");
const migrations = path.join(import.meta.dirname, "../../../apps/web/drizzle");

function migrate(url: string) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn("bun", [script, migrations], {
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
      stdio: ["ignore", "ignore", "inherit"],
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`migrating a test database failed (${code})`)),
    );
  });
}

export default async function setup(project: TestProject) {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error("test:int needs DATABASE_URL (see scripts/test.sh)");
  const admin = new pg.Client(base);
  await admin.connect();
  const names = Array.from(
    { length: Number(project.config.maxWorkers) },
    (_, i) => `int_${process.pid}_${i + 1}`,
  );
  const teardown = async () => {
    for (const name of names) await admin.query(`drop database if exists ${name} with (force)`);
    await admin.end();
  };
  try {
    for (const name of names) await admin.query(`create database ${name}`);
    const urls = names.map((name) => {
      const url = new URL(base);
      url.pathname = `/${name}`;
      return url.toString();
    });
    await Promise.all(urls.map(migrate));
    project.provide("workerDatabaseUrls", urls);
  } catch (error) {
    await teardown();
    throw error;
  }
  return teardown;
}
