import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOLDOUT, inSet } from "../split";

const real = ["fixtures-real/cord", "fixtures-real/commons"].flatMap((dir) =>
  readdirSync(path.join(import.meta.dirname, "..", dir))
    .filter((f) => f.endsWith(".json"))
    .map((f) => path.basename(f, ".json")),
);

describe("tune/holdout split", () => {
  it("puts every fixture in exactly one of tune and holdout", () => {
    for (const id of [...real, "npr-lakh", "idr-dot"]) {
      expect(inSet(id, "tune")).toBe(!inSet(id, "holdout"));
      expect(inSet(id, "all")).toBe(true);
    }
  });

  it("holds out only fixtures that exist", () => {
    for (const id of HOLDOUT) expect(real).toContain(id);
    expect(real.filter((id) => inSet(id, "holdout"))).toHaveLength(3);
  });

  it("keeps a new fixture in tune", () => {
    expect(inSet("brand-new", "tune")).toBe(true);
    expect(inSet("brand-new", "holdout")).toBe(false);
  });
});
