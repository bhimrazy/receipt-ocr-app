/**
 * Migration 0018 (one row per rate-limit key) on a scratch database next to DATABASE_URL's, over a table that already
 * holds repeated and null keys. Skipped unless INTEGRATION=1.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const enabled = process.env.INTEGRATION === "1";
const dir = path.join(import.meta.dirname, "..", "..", "drizzle");
const scratch = `migration_0018_probe_${process.pid}`;
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const target = files.find((f) => f.startsWith("0018_"))!;
const sqlOf = (file: string) => readFileSync(path.join(dir, file), "utf8");

describe.skipIf(!enabled)("migration 0018 on existing rows", () => {
  const url = new URL(process.env.DATABASE_URL ?? "postgres://localhost/x");
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  const scratchUrl = new URL(url);
  scratchUrl.pathname = `/${scratch}`;
  const db = postgres(scratchUrl.toString(), { max: 3, onnotice: () => {} });

  beforeAll(async () => {
    await admin.unsafe(`drop database if exists ${scratch} with (force)`);
    await admin.unsafe(`create database ${scratch}`);
    for (const file of files.filter((f) => f < target)) await db.unsafe(sqlOf(file));

    await db`insert into rate_limit (id, key, count, last_request) values
      ('single', 'one', 2, 100),
      ('low', 'repeated', 1, 300), ('high', 'repeated', 5, 200), ('empty', 'repeated', null, null),
      ('older', 'tied', 1, 100), ('newer', 'tied', 1, 200),
      ('null-1', null, 9, 900), ('null-2', null, 1, 100)`;

    // A request whose insert is still open when the migration starts.
    const open = await db.reserve();
    await open`begin`;
    await open`insert into rate_limit (id, key, count, last_request) values ('late', 'one', 1, 400)`;
    const migrated = db.begin((tx) => tx.unsafe(sqlOf(target)));
    await vi.waitFor(async () => {
      const waiting = await db`select 1 from pg_locks where not granted
        and database = (select oid from pg_database where datname = current_database())`;
      expect(waiting).toHaveLength(1);
    });
    await open`commit`;
    open.release();
    await migrated;
  });

  afterAll(async () => {
    await db.end();
    await admin.unsafe(`drop database if exists ${scratch} with (force)`);
    await admin.end();
  });

  it("keeps each key's highest count, then its latest request, and drops null keys", async () => {
    const rows = await db`select id, key, count from rate_limit order by key`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { id: "single", key: "one", count: 2 },
      { id: "high", key: "repeated", count: 5 },
      { id: "newer", key: "tied", count: 1 },
    ]);
  });

  it("refuses a second row for a key, and a null key", async () => {
    const insert = (id: string, key: string | null) =>
      db`insert into rate_limit (id, key, count, last_request) values (${id}, ${key}, 1, 500)`;
    await expect(insert("again", "one")).rejects.toMatchObject({
      code: "23505",
      constraint_name: "rate_limit_key_idx",
    });
    await expect(insert("null-3", null)).rejects.toMatchObject({ code: "23502" });
    await expect(insert("new", "two")).resolves.toBeDefined();
  });
});
