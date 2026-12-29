import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = path.join(import.meta.dirname, "../drizzle");
const { entries } = JSON.parse(readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as {
  entries: { idx: number; when: number; tag: string }[];
};

describe("drizzle journal", () => {
  // The migrator skips an entry older than the newest one a database has run. A fresh database, as in
  // CI, applies them all, so only this catches it before staging.
  it("has a `when` that strictly increases", () => {
    const outOfOrder = entries.filter((entry, i) => i > 0 && entry.when <= entries[i - 1]!.when);
    expect(
      outOfOrder.map((entry) => entry.tag),
      "regenerate these with `bun run db:generate` so they are newer than the ones before them",
    ).toEqual([]);
  });

  it("lists every migration file, in order", () => {
    const files = readdirSync(dir).filter((file) => file.endsWith(".sql"));
    expect(entries.map((entry) => `${entry.tag}.sql`)).toEqual(files.sort());
    expect(entries.map((entry) => entry.idx)).toEqual(entries.map((_, i) => i));
  });
});
