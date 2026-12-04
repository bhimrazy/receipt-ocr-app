import type { Pixels } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { SUMOOCR_TINY } from "../src/models";
import { inputSize, pageTiles, readPage, type Engine } from "../src/pipeline";
import { CtcDecoder } from "../src/post/ctc";

const CLASSES = ["blank", "H", "I", "4", " "];
const decoder = new CtcDecoder(CLASSES, { blank: 0, spaceBias: 2 });

/** Probability rows spelling `text` (each char followed by a blank frame). */
function spell(text: string, conf: number) {
  const steps = Math.max(1, text.length * 2);
  const probs = new Float32Array(steps * CLASSES.length);
  if (!text) probs[0] = 1;
  [...text].forEach((ch, i) => {
    probs[i * 2 * CLASSES.length + CLASSES.indexOf(ch)] = conf;
    probs[i * 2 * CLASSES.length] = 1 - conf;
    probs[(i * 2 + 1) * CLASSES.length] = 1;
  });
  return { probs, steps };
}

/**
 * The detector stub marks dark input pixels as text, so a page drawn with dark bars has one text
 * line per bar. The recogniser stub reads lines in the order they arrive.
 */
function stubEngine(reads: { text: string; conf: number }[] = []) {
  const detectorInputs: { width: number; height: number }[] = [];
  let call = 0;
  const engine: Engine = {
    async detect(input, width, height) {
      detectorInputs.push({ width, height });
      const map = new Float32Array(width * height);
      for (let i = 0; i < map.length; i++) map[i] = input[i]! < 0 ? 0.9 : 0;
      return map;
    },
    async recognise(input, width, height) {
      expect(height).toBe(SUMOOCR_TINY.rec.height);
      expect(width % 8).toBe(0);
      expect(input).toHaveLength(3 * width * height);
      const read = reads[call++] ?? { text: "HI", conf: 0.99 };
      return spell(read.text, read.conf);
    },
  };
  return { engine, detectorInputs };
}

type Bar = { x: number; y: number; w: number; h: number };

/** A white page with a black bar for each "text line". */
function page(width: number, height: number, bars: Bar[]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const b of bars) {
    for (let y = b.y; y < b.y + b.h; y++) {
      for (let x = b.x; x < b.x + b.w; x++) data.set([0, 0, 0, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

const centreY = (box: { y: number }[]) => box.reduce((s, p) => s + p.y, 0) / 4;

describe("readPage", () => {
  it("detects at the model's input size and returns lines in page pixels, in reading order", async () => {
    const { engine, detectorInputs } = stubEngine([
      { text: "HI", conf: 0.95 },
      { text: "44", conf: 0.99 },
    ]);
    const bars = [
      { x: 40, y: 40, w: 360, h: 20 },
      { x: 40, y: 120, w: 360, h: 20 },
    ];
    // 2560 x 1280 halves to 1280 x 640, so the map's boxes are scaled back up by two.
    const result = await readPage(page(2560, 1280, bars), SUMOOCR_TINY, decoder, engine);
    expect(detectorInputs).toEqual([{ width: 1280, height: 640 }]);
    expect(result.page).toEqual({ width: 2560, height: 1280 });
    expect(result.boxes).toBe(2);
    expect(result.lines.map((l) => l.text)).toEqual(["HI", "44"]);
    const [first] = result.lines;
    expect(first!.box[0].x).toBeLessThan(40);
    expect(first!.box[2].x).toBeGreaterThan(400);
    expect(centreY(first!.box)).toBeCloseTo(50, -1);
    expect(first!.conf).toBeCloseTo(0.95, 6);
  });

  it("drops lines under the confidence floor and empty reads, but counts their boxes", async () => {
    const { engine } = stubEngine([
      { text: "HI", conf: 0.6 },
      { text: "", conf: 1 },
    ]);
    const bars = [
      { x: 20, y: 20, w: 300, h: 12 },
      { x: 20, y: 80, w: 300, h: 12 },
    ];
    const result = await readPage(page(640, 320, bars), SUMOOCR_TINY, decoder, engine);
    expect(result.boxes).toBe(2);
    expect(result.lines).toEqual([]);
  });

  it("skips a box too long and thin to be a line of text", async () => {
    const { engine } = stubEngine();
    const result = await readPage(
      page(1280, 200, [{ x: 10, y: 90, w: 1260, h: 6 }]),
      SUMOOCR_TINY,
      decoder,
      engine,
    );
    expect(result.boxes).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.lines).toEqual([]);
  });

  it("reads a long receipt in tiles, each line once, wherever the tile edges fall", async () => {
    // Lines in, across and next to the overlaps; shifting the page moves every edge past them.
    const centres = [100, 700, 740, 795, 1200, 1400, 1960];
    for (let offset = 0; offset < 60; offset += 3) {
      const { engine, detectorInputs } = stubEngine();
      const bars = centres.map((c) => ({ x: 50, y: offset + c - 8, w: 300, h: 16 }));
      const result = await readPage(page(400, 2000 + offset, bars), SUMOOCR_TINY, decoder, engine);
      expect(detectorInputs.length).toBeGreaterThan(1);
      // Each tile is detected at its own scale, not the whole page squeezed to 1280 px tall.
      for (const size of detectorInputs) expect(size.width).toBeGreaterThanOrEqual(384);
      const ys = result.lines.map((l) => centreY(l.box) - offset);
      expect(ys).toHaveLength(centres.length);
      ys.forEach((y, i) => expect(y).toBeCloseTo(centres[i]!, -1));
    }
  }, 30_000);

  it("tiles a long receipt shot sideways along its width", async () => {
    const { engine, detectorInputs } = stubEngine();
    const centres = [100, 740, 795, 1400, 1950];
    const bars = centres.map((c) => ({ x: c - 20, y: 150, w: 40, h: 16 }));
    const result = await readPage(page(2000, 400, bars), SUMOOCR_TINY, decoder, engine);
    expect(detectorInputs.length).toBeGreaterThan(1);
    const xs = result.lines.map((l) => l.box.reduce((sum, p) => sum + p.x, 0) / 4);
    expect(xs).toHaveLength(centres.length);
    xs.forEach((x, i) => expect(x).toBeCloseTo(centres[i]!, -1));
  });
});

describe("pageTiles", () => {
  it("keeps an ordinary page whole", () => {
    expect(pageTiles(1000, 2500, 1280)).toEqual([{ x0: 0, y0: 0, x1: 1000, y1: 2500 }]);
    expect(pageTiles(2500, 1000, 1280)).toEqual([{ x0: 0, y0: 0, x1: 2500, y1: 1000 }]);
    // Long but within the detector's own limit: one pass already reads it at full size.
    expect(pageTiles(400, 1200, 1280)).toEqual([{ x0: 0, y0: 0, x1: 400, y1: 1200 }]);
  });

  it("covers a long page with evenly spread tiles that overlap by a quarter width or more", () => {
    for (const height of [2701, 4321, 6000, 6001]) {
      const tiles = pageTiles(1080, height, 1280);
      expect(tiles[0]!.y0).toBe(0);
      expect(tiles.at(-1)!.y1).toBe(height);
      const steps = tiles.slice(1).map((t, i) => t.y0 - tiles[i]!.y0);
      for (const t of tiles) expect([t.x0, t.x1, t.y1 - t.y0]).toEqual([0, 1080, 2160]);
      for (const step of steps) {
        expect(step).toBeLessThanOrEqual(2160 - 270);
        // No near-duplicate last tile.
        expect(step).toBeGreaterThan(Math.min(...steps) - 2);
      }
    }
  });

  it("tiles a wide page along its width", () => {
    const tiles = pageTiles(6000, 1080, 1280);
    expect(tiles.length).toBeGreaterThan(1);
    for (const t of tiles) expect([t.y0, t.y1, t.x1 - t.x0]).toEqual([0, 1080, 2160]);
    expect(tiles.at(-1)!.x1).toBe(6000);
  });
});

describe("inputSize", () => {
  it("fits a 2560 x 2560 pixel budget and leaves smaller images alone", () => {
    expect(inputSize(3024, 4032)).toEqual({ width: 2217, height: 2956 });
    expect(inputSize(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it("keeps a long receipt's width instead of shrinking it by its length", () => {
    expect(inputSize(420, 5429)).toEqual({ width: 420, height: 5429 });
    const tall = inputSize(1080, 12000);
    expect(tall.width).toBeGreaterThan(700);
    expect(tall.width * tall.height).toBeLessThanOrEqual(2560 * 2560 + 12000);
  });
});
