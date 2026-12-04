import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUMOOCR_TINY } from "../src/models";

const publicDir = path.join(import.meta.dirname, "../../../apps/web/public");
const read = (name: string) => readFileSync(path.join(publicDir, SUMOOCR_TINY.baseUrl, name));

describe("SUMOOCR_TINY", () => {
  it("matches the committed files byte for byte", () => {
    for (const file of Object.values(SUMOOCR_TINY.files)) {
      const bytes = read(file.name);
      expect(bytes.length, file.name).toBe(file.bytes);
      expect(createHash("sha256").update(bytes).digest("hex"), file.name).toBe(file.sha256);
    }
  });

  it("ships the upstream licence and notice beside the weights", () => {
    expect(read("LICENSE").toString()).toContain("Apache License");
    expect(read("NOTICE").toString()).toContain("PaddleOCR");
  });

  it("has the class layout the decoder relies on: blank first, space last", () => {
    const classes = JSON.parse(read(SUMOOCR_TINY.files.classes.name).toString()) as string[];
    const config = JSON.parse(read("config.json").toString()) as { H: number; classes: number };
    expect(classes).toHaveLength(config.classes);
    expect(classes[SUMOOCR_TINY.rec.blank]).toBe("blank");
    expect(classes.at(-1)).toBe(" ");
    expect(config.H).toBe(SUMOOCR_TINY.rec.height);
  });
});
