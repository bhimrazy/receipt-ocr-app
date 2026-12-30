/**
 * Applies the migrations in a folder (`apps/web/drizzle`) with drizzle-orm's migrator, the same one
 * `drizzle-kit migrate` wraps, and says why when it fails: drizzle-kit swallows the error and
 * prints only its spinner. Run by `bun run db:migrate` (locally, CI and
 * .github/workflows/db-migrate.yml).
 *
 *   bun packages/db/src/migrate.ts <migrations folder>
 *
 * Connects with DIRECT_URL, else DATABASE_URL, verified against DATABASE_SSL_CA when set, as
 * drizzle.config.ts does. The log of db-migrate.yml is public: it prints migration tags and the
 * Postgres error's code and object names, and its message only for the error classes below; never
 * the URL, the SQL's parameters or the error's DETAIL (which can quote row values).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { tlsOptions } from "./index";

type Journal = { entries: { tag: string; when: number }[] };

/**
 * SQLSTATE classes whose message names only objects from the migration's own SQL: constraints (23),
 * transaction state (25, 40), dependent objects (2B), syntax and names (42), limits (54) and locks
 * or cancellation (55, 57). Others can quote a row value (22) or the connection's user (28, XX).
 */
const PUBLIC_MESSAGE_CLASSES = new Set(["23", "25", "2B", "40", "42", "54", "55", "57"]);

/** The Postgres error inside drizzle's wrapper, as fields that are safe in a public log. */
export function migrationErrorSummary(error: unknown): Record<string, string> {
  type PgFields = {
    code?: unknown;
    message?: unknown;
    severity?: unknown;
    schema?: unknown;
    table?: unknown;
    column?: unknown;
    constraint?: unknown;
    query?: unknown;
    cause?: unknown;
  };
  // Drizzle's wrapper holds the statement, which is the migration's own SQL from this repository
  // (never parameters): its first line says which step failed.
  let statement: string | undefined;
  for (let current = error as PgFields | null, depth = 0; current && depth < 4; depth++) {
    if (typeof current.query === "string") {
      statement ??= current.query
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line && !line.startsWith("--"))
        ?.slice(0, 120);
    }
    if (typeof current.code === "string" && typeof current.severity === "string") {
      const summary: Record<string, string> = { code: current.code };
      if (statement) summary.statement = statement;
      for (const key of ["message", "schema", "table", "column", "constraint"] as const) {
        if (key === "message" && !PUBLIC_MESSAGE_CLASSES.has(current.code.slice(0, 2))) continue;
        const value = current[key];
        if (typeof value === "string" && value) summary[key] = value.slice(0, 300);
      }
      return summary;
    }
    current = current.cause as PgFields | null;
  }
  // A connection or TLS failure: Node's own code (`ECONNREFUSED`, `SELF_SIGNED_CERT_IN_CHAIN`).
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  return {
    code:
      typeof code === "string" && /^[A-Z0-9_]{3,40}$/.test(code) ? code : "not_a_postgres_error",
    class: typeof name === "string" ? name : "unknown",
  };
}

/**
 * The tags of journal entries with no recorded migration. The migrator runs only files whose `when` is
 * newer than the newest recorded one, so an older one is skipped without an error.
 */
export function unappliedTags(
  entries: readonly { tag: string; when: number }[],
  recorded: readonly number[],
): string[] {
  const applied = new Set(recorded);
  return entries.filter((entry) => !applied.has(entry.when)).map((entry) => entry.tag);
}

async function main() {
  const folder = resolve(process.argv[2] ?? "drizzle");
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) {
    console.error("db:migrate: set DIRECT_URL or DATABASE_URL.");
    process.exit(1);
  }
  const journal = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, "utf8")) as Journal;
  const client = new pg.Client(tlsOptions(url));
  try {
    await client.connect();
    // The same test the migrator applies: a migration runs when it is newer than the newest one
    // recorded (by its journal `when`, not its hash).
    const last = await client
      .query<{ created_at: string }>(
        "select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1",
      )
      .then((result) => Number(result.rows[0]?.created_at ?? 0))
      .catch(() => 0);
    const pending = journal.entries.filter((entry) => entry.when > last).map((e) => e.tag);
    console.log(
      pending.length ? `db:migrate: applying ${pending.join(", ")}` : "db:migrate: nothing pending",
    );
    await migrate(drizzle(client), { migrationsFolder: folder });
    if (pending.length) console.log("db:migrate: applied");
    const recorded = await client.query<{ created_at: string }>(
      "select created_at from drizzle.__drizzle_migrations",
    );
    const skipped = unappliedTags(
      journal.entries,
      recorded.rows.map((row) => Number(row.created_at)),
    );
    if (skipped.length) {
      const message = `not applied: ${skipped.join(", ")}. Its journal "when" is older than a migration this database already ran, so it was skipped. See docs/runbook.md, Migration failed.`;
      console.error(`db:migrate: ${message}`);
      if (process.env.GITHUB_ACTIONS === "true") console.log(`::error::Migration ${message}`);
      process.exitCode = 1;
    }
  } catch (error) {
    const summary = Object.entries(migrationErrorSummary(error))
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join(" ");
    // One transaction for every pending file: a failure applied none of them.
    console.error(`db:migrate: failed, nothing applied. ${summary}`);
    if (process.env.GITHUB_ACTIONS === "true") {
      console.log(`::error::Migration failed: ${summary}`);
    }
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

if (import.meta.main) await main();
