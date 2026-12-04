import { readdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { checkPhoto, detectQuad, PHOTO_WARNINGS } from "@receipt-ocr/vision";

const real = join(import.meta.dirname, "../fixtures-real");
const synthetic = join(import.meta.dirname, "../fixtures");

async function check(file: string) {
  const { data, info } = await sharp(file)
    .rotate()
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
  const found = detectQuad(pixels);
  return checkPhoto(pixels, found.quad, found.level);
}

const photos = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(jpe?g|png|webp)$/.test(f))
    .map((f) => join(dir, f));

describe("photo check on the bench receipts", () => {
  const files = [...photos(real), ...photos(synthetic)];

  it("finds the bench receipts", () => {
    expect(photos(real)).toHaveLength(9);
    expect(files.length).toBeGreaterThanOrEqual(24);
  });

  // Every one is legible: none may warn in the UI. A blurry reading is allowed (not shown).
  it.each(files.map((f) => [f.split("/").slice(-2).join("/"), f]))(
    "shows no warning for %s",
    async (_name, file) => {
      const { issues } = await check(file!);
      expect(issues.filter((i) => PHOTO_WARNINGS.includes(i))).toEqual([]);
    },
    20_000,
  );
});
