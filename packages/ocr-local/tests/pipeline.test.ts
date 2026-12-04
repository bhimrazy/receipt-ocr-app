import { describe, expect, it } from "vitest";
import { SUMOOCR_TINY } from "../src/models";
import { readPage, type Engine } from "../src/pipeline";
import { CtcDecoder } from "../src/post/ctc";

const CLASSES = ["blank", "H", "I", "4", " "];

/** Probability rows spelling `text` (each char followed by a blank frame). */
function spell(text: string, conf: number) {
  const steps = text.length * 2;
  const probs = new Float32Array(steps * CLASSES.length);
  [...text].forEach((ch, i) => {
    probs[i * 2 * CLASSES.length + CLASSES.indexOf(ch)] = conf;
    probs[i * 2 * CLASSES.length] = 1 - conf;
    probs[(i * 2 + 1) * CLASSES.length] = 1;
  });
  return { probs, steps };
}

/**
 * A stub engine: the detector marks two text rows in its probability map, and the recogniser
 * reads each line by its order of arrival.
 */
function stubEngine(reads: { text: string; conf: number }[]) {
  const seen: { width: number; height: number }[] = [];
  let call = 0;
  const engine: Engine = {
    async detect(_input, width, height) {
      seen.push({ width, height });
      const map = new Float32Array(width * height);
      for (const [y0, y1] of [
        [20, 30],
        [60, 70],
      ] as const) {
        for (let y = y0; y < y1; y++) map.fill(0.9, y * width + 20, y * width + 200);
      }
      return map;
    },
    async recognise(input, width, height) {
      expect(height).toBe(SUMOOCR_TINY.rec.height);
      expect(width % 8).toBe(0);
      expect(input).toHaveLength(3 * width * height);
      return spell(reads[call]!.text, reads[call++]!.conf);
    },
  };
  return { engine, seen };
}

const page = (width: number, height: number) => ({
  data: new Uint8ClampedArray(width * height * 4).fill(255),
  width,
  height,
});

describe("readPage", () => {
  it("detects at the model's input size and returns lines in page pixels, in reading order", async () => {
    const { engine, seen } = stubEngine([
      { text: "HI", conf: 0.95 },
      { text: "44", conf: 0.99 },
    ]);
    const decoder = new CtcDecoder(CLASSES, { blank: 0, spaceBias: 2 });
    // 2560 x 1280 halves to 1280 x 640, so page coordinates are twice the map's.
    const result = await readPage(page(2560, 1280), SUMOOCR_TINY, decoder, engine);
    expect(seen).toEqual([{ width: 1280, height: 640 }]);
    expect(result.boxes).toBe(2);
    expect(result.lines.map((l) => l.text)).toEqual(["HI", "44"]);
    const [first] = result.lines;
    expect(first!.box[0].x).toBeGreaterThan(20);
    expect(first!.box[0].x).toBeLessThan(40);
    expect(first!.box[2].x).toBeGreaterThan(400);
    expect(first!.conf).toBeCloseTo(0.95, 6);
    expect(result.timings.totalMs).toBeGreaterThanOrEqual(0);
  });

  it("drops lines under the confidence floor and empty reads, but counts their boxes", async () => {
    const { engine } = stubEngine([
      { text: "HI", conf: 0.6 },
      { text: "", conf: 1 },
    ]);
    const decoder = new CtcDecoder(CLASSES, { blank: 0, spaceBias: 2 });
    const result = await readPage(page(1280, 640), SUMOOCR_TINY, decoder, engine);
    expect(result.boxes).toBe(2);
    expect(result.lines).toEqual([]);
  });
});
