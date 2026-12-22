import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  cornerInput,
  CornerShapeError,
  DOC_CORNER_LEAN,
  readCorners,
} from "../../src/corners/model";

const publicDir = path.join(import.meta.dirname, "../../../../apps/web/public");
const read = (name: string) => readFileSync(path.join(publicDir, DOC_CORNER_LEAN.baseUrl, name));

const SIZE = DOC_CORNER_LEAN.size;
const [MR, MG, MB] = DOC_CORNER_LEAN.mean;
const [SR, SG, SB] = DOC_CORNER_LEAN.std;

/** A 224 x 224 frame where pixel (x, y) is (x, y, (x + y) % 256), alpha 255. */
function fixture() {
  const rgba = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      rgba.set([x, y, (x + y) % 256, 255], i);
    }
  }
  return rgba;
}

describe("DOC_CORNER_LEAN", () => {
  it("matches the committed file byte for byte", () => {
    const bytes = read(DOC_CORNER_LEAN.file.name);
    expect(bytes.length).toBe(DOC_CORNER_LEAN.file.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(DOC_CORNER_LEAN.file.sha256);
  });

  it("ships the MIT licence and the provenance notice beside the weights", () => {
    expect(read("LICENSE").toString()).toContain("MIT License");
    const notice = read("NOTICE").toString();
    expect(notice).toContain(DOC_CORNER_LEAN.source.revision);
    expect(notice).toContain(DOC_CORNER_LEAN.file.sha256);
  });
});

describe("cornerInput", () => {
  const input = cornerInput(fixture(), SIZE, SIZE);
  const at = (x: number, y: number, c: number) => input[(y * SIZE + x) * 3 + c]!;

  it("lays the frame out as NHWC: three values per pixel, row by row, alpha dropped", () => {
    expect(input).toHaveLength(SIZE * SIZE * 3);
    // Pixel (10, 3) is RGB (10, 3, 13).
    expect(at(10, 3, 0)).toBeCloseTo((10 / 255 - MR) / SR, 5);
    expect(at(10, 3, 1)).toBeCloseTo((3 / 255 - MG) / SG, 5);
    expect(at(10, 3, 2)).toBeCloseTo((13 / 255 - MB) / SB, 5);
    // The last pixel, (223, 223), is RGB (223, 223, 190).
    expect(at(223, 223, 0)).toBeCloseTo((223 / 255 - MR) / SR, 5);
    expect(at(223, 223, 2)).toBeCloseTo((190 / 255 - MB) / SB, 5);
  });

  it("normalises black and white to the ImageNet bounds", () => {
    const rgba = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255);
    rgba.fill(0, 0, 4);
    const out = cornerInput(rgba, SIZE, SIZE);
    expect(out[0]).toBeCloseTo(-MR / SR, 5);
    expect(out[3]).toBeCloseTo((1 - MR) / SR, 5);
    expect(out[5]).toBeCloseTo((1 - MB) / SB, 5);
  });

  it("refuses a frame of another size", () => {
    expect(() => cornerInput(new Uint8ClampedArray(256 * 192 * 4), 256, 192)).toThrow(RangeError);
    expect(() => cornerInput(new Uint8ClampedArray(10), SIZE, SIZE)).toThrow(RangeError);
  });
});

describe("readCorners", () => {
  it("turns the logit into a score and the eight numbers into a top-left-first quad", () => {
    const out = readCorners([0.2, 0.1, 0.8, 0.1, 0.8, 0.9, 0.2, 0.9], 0);
    expect(out.score).toBeCloseTo(0.5);
    expect(out.quad[0]).toEqual({ x: 0.2, y: 0.1 });
    expect(out.quad[2]).toEqual({ x: 0.8, y: 0.9 });
    expect(readCorners([0, 0, 1, 0, 1, 1, 0, 1], 8).score).toBeGreaterThan(0.999);
  });

  it("rejects an output of the wrong shape or with non-numbers", () => {
    expect(() => readCorners([0, 0, 1, 0, 1, 1], 1)).toThrow(CornerShapeError);
    expect(() => readCorners([0, 0, 1, 0, 1, Number.NaN, 0, 1], 1)).toThrow(CornerShapeError);
    expect(() => readCorners([0, 0, 1, 0, 1, 1, 0, 1], Number.NaN)).toThrow(CornerShapeError);
  });
});
