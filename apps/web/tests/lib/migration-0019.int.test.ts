/**
 * Migration 0019 (decimal quantities) against rows written before it, on a scratch database next to DATABASE_URL's:
 * whole numbers stay equal, the first reading's fractions come back only where the match is certain, and the old
 * code's whole-number insert still works. Skipped unless INTEGRATION=1.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const enabled = process.env.INTEGRATION === "1";
const dir = path.join(import.meta.dirname, "..", "..", "drizzle");
const scratch = `migration_0019_probe_${process.pid}`;
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();
const target = files.find((f) => f.startsWith("0019_"))!;
const sqlOf = (file: string) => readFileSync(path.join(dir, file), "utf8");

type Line = { name: string; quantity: number; position?: number };
type Case = { reading: unknown; stored: Line[]; after: number[] };
const items = (...lines: [string, unknown][]) => ({
  items: lines.map(([name, quantity]) => ({ name, quantity })),
});

const cases: Record<string, Case> = {
  "brings back weights, and leaves the counts beside them": {
    reading: items(["Apples", 0.75], ["Fuel", 33.912], ["Nuts", 0.4], ["Bread", 2]),
    stored: [
      { name: "Apples", quantity: 1 },
      { name: "Fuel", quantity: 34 },
      { name: "Nuts", quantity: 1 },
      { name: "Bread", quantity: 2 },
    ],
    after: [0.75, 33.912, 0.4, 2],
  },
  "rounds a longer fraction to 3 decimals": {
    reading: items(["Cheese", 1.23456]),
    stored: [{ name: "Cheese", quantity: 1 }],
    after: [1.235],
  },
  "leaves a receipt whose line count differs from the reading": {
    reading: items(["Apples", 0.75], ["Bread", 2]),
    stored: [{ name: "Apples", quantity: 1 }],
    after: [1],
  },
  "leaves a line with another name at that position": {
    reading: items(["Apples", 0.75], ["Pears", 1.5]),
    stored: [
      { name: "Pears", quantity: 1 },
      { name: "Apples", quantity: 2 },
    ],
    after: [1, 2],
  },
  "leaves a receipt whose lines share a position": {
    reading: items(["Apples", 0.75], ["Apples", 1.25]),
    stored: [
      { name: "Apples", quantity: 1, position: 0 },
      { name: "Apples", quantity: 1, position: 0 },
    ],
    after: [1, 1],
  },
  "leaves a quantity that isn't the reading's, rounded": {
    reading: items(["Apples", 0.75]),
    stored: [{ name: "Apples", quantity: 3 }],
    after: [3],
  },
  "leaves a reading out of range or not a number": {
    reading: items(["A", 0.0004], ["B", -0.5], ["C", 1_000_000.4], ["D", "0.75"], ["E", null]),
    stored: [
      { name: "A", quantity: 1 },
      { name: "B", quantity: 1 },
      { name: "C", quantity: 1_000_000 },
      { name: "D", quantity: 1 },
      { name: "E", quantity: 1 },
    ],
    after: [1, 1, 1_000_000, 1, 1],
  },
  "leaves a receipt without a reading": {
    reading: null,
    stored: [{ name: "Apples", quantity: 7 }],
    after: [7],
  },
  "leaves a receipt whose reading has no item list": {
    reading: { items: "bad" },
    stored: [{ name: "Apples", quantity: 7 }],
    after: [7],
  },
};

describe.skipIf(!enabled)("migration 0019 on existing rows", () => {
  const url = new URL(process.env.DATABASE_URL ?? "postgres://localhost/x");
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  const scratchUrl = new URL(url);
  scratchUrl.pathname = `/${scratch}`;
  const db = postgres(scratchUrl.toString(), { max: 1, onnotice: () => {} });
  const ids: Record<string, string> = {};

  const quantities = async (id: string) =>
    (
      await db`select quantity from receipt_items where receipt_id = ${id} order by position, ctid`
    ).map((r) => Number(r.quantity));

  beforeAll(async () => {
    await admin.unsafe(`drop database if exists ${scratch} with (force)`);
    await admin.unsafe(`create database ${scratch}`);
    for (const file of files.filter((f) => f < target)) await db.unsafe(sqlOf(file));

    await db`insert into "user" (id, name, email) values ('u1', 'Test', 'test@example.com')`;
    await db`insert into organization (id, name, slug) values ('o1', 'Test', 'test')`;
    for (const [name, { reading, stored }] of Object.entries(cases)) {
      const raw = reading === null ? null : db.json(reading as never);
      const [row] = await db`insert into receipts (organization_id, user_id, status, raw_json)
        values ('o1', 'u1', 'completed', ${raw}) returning id`;
      ids[name] = row!.id;
      for (const [index, line] of stored.entries()) {
        await db`insert into receipt_items (receipt_id, name, quantity, position)
          values (${row!.id}, ${line.name}, ${line.quantity}, ${line.position ?? index})`;
      }
    }

    await db.begin((tx) => tx.unsafe(sqlOf(target)));
  });

  afterAll(async () => {
    await db.end();
    await admin.unsafe(`drop database if exists ${scratch} with (force)`);
    await admin.end();
  });

  it.each(Object.entries(cases))("%s", async (name, { after }) => {
    expect(await quantities(ids[name]!)).toEqual(after);
  });

  it("changes nothing when the backfill runs again", async () => {
    const backfill = sqlOf(target).split("--> statement-breakpoint").at(-1)!;
    expect((await db.unsafe(backfill)).count).toBe(0);
  });

  it("takes the old code's whole numbers and the default, and refuses 0", async () => {
    const [receipt] = await db`insert into receipts (organization_id, user_id)
      values ('o1', 'u1') returning id`;
    const insert = (quantity: number) => db`insert into receipt_items (receipt_id, name, quantity)
      values (${receipt!.id}, 'Milk', ${quantity})`;
    await insert(3);
    await db`insert into receipt_items (receipt_id, name) values (${receipt!.id}, 'Milk')`;
    expect(await quantities(receipt!.id)).toEqual([3, 1]);
    await expect(insert(0)).rejects.toThrow(/receipt_items_quantity_check/);
  });
});
