import type { Pixels } from "@receipt-ocr/vision";
import { describe, expect, it } from "vitest";
import { SUMOOCR_TINY } from "../src/models";
import type { Engine } from "../src/pipeline";
import { rotateCcw } from "../src/post/crop";
import { CtcDecoder } from "../src/post/ctc";
import {
  axialGap,
  detectUpright,
  lineShapes,
  lineVote,
  pageDirection,
  readingQuad,
  rotate180,
  turnFor,
  type Line,
} from "../src/upright";

const CLASSES = ["blank", "T", "O", "A", "L", " "];
const decoder = new CtcDecoder(CLASSES, { blank: 0, spaceBias: 1 });

/** Probability rows spelling `text` at `conf`, each character followed by a blank frame. */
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
 * Text lines are grey bars with a black head where a line starts. The detector stub marks every
 * non-white pixel as text. The recogniser stub reads a crop well when its left end is black (the
 * line seen the right way round) and badly otherwise, unless `script` says it can't read the
 * lines at all, as with Devanagari.
 */
function stubEngine(script: "latin" | "other" = "latin") {
  const calls = { detect: 0, recognise: 0 };
  const engine: Engine = {
    async detect(input, width, height) {
      calls.detect++;
      const map = new Float32Array(width * height);
      // Input is `x * 2/255 - 1`; white paper is 1.
      for (let i = 0; i < map.length; i++) map[i] = input[i]! < 0.9 ? 0.9 : 0;
      return map;
    },
    async recognise(input, width, height) {
      calls.recognise++;
      if (script === "other") return spell("TA", 0.5);
      let left = 0;
      let right = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < Math.floor(width / 4); x++) {
          left += input[y * width + x]!;
          right += input[y * width + (width - 1 - x)]!;
        }
      }
      return left < right ? spell("TOTAL", 0.99) : spell("TOTAL", 0.6);
    },
  };
  return { engine, calls };
}

/** An upright page: white, with six lines of text running across it. */
function uprightPage(): Pixels {
  const width = 320;
  const height = 400;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const fill = (x0: number, y0: number, w: number, h: number, v: number) => {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) data.set([v, v, v, 255], (y * width + x) * 4);
    }
  };
  for (let i = 0; i < 6; i++) {
    const y = 40 + i * 55;
    fill(30, y, 240, 16, 150);
    fill(30, y, 40, 16, 0);
  }
  return { data, width, height };
}

/** The page turned clockwise by `turn` degrees. */
function turned(page: Pixels, turn: 0 | 90 | 180 | 270): Pixels {
  let out = page;
  // Three quarter turns counter-clockwise make one clockwise.
  for (let i = 0; i < ((360 - turn) % 360) / 90; i++) out = rotateCcw(out);
  return out;
}

const line = (degrees: number, length = 100, height = 10): Line => {
  const r = (degrees * Math.PI) / 180;
  return { centre: { x: 50, y: 50 }, dir: { x: Math.cos(r), y: Math.sin(r) }, length, height };
};

describe("detectUpright", () => {
  for (const turn of [0, 90, 180, 270] as const) {
    it(`turns a page turned ${turn} degrees back upright`, async () => {
      const { engine } = stubEngine();
      const result = await detectUpright(
        turned(uprightPage(), turn),
        SUMOOCR_TINY,
        decoder,
        engine,
      );
      expect(result).toMatchObject({ sure: true, turn: (360 - turn) % 360 });
    });
  }

  it("stops reading once enough lines agree", async () => {
    const { engine, calls } = stubEngine();
    const result = await detectUpright(uprightPage(), SUMOOCR_TINY, decoder, engine);
    expect(result.votes).toEqual({ forward: 3, flipped: 0 });
    expect(calls).toEqual({ detect: 1, recognise: 6 });
  });

  it("leaves a page it can't read either way round as it is, after a second look", async () => {
    const { engine, calls } = stubEngine("other");
    const result = await detectUpright(turned(uprightPage(), 90), SUMOOCR_TINY, decoder, engine);
    expect(result).toMatchObject({ sure: false, turn: 0, reason: "unread" });
    expect(calls.detect).toBe(2);
  });

  it("leaves a blank page as it is", async () => {
    const { engine } = stubEngine();
    const blank = { data: new Uint8ClampedArray(200 * 300 * 4).fill(255), width: 200, height: 300 };
    const result = await detectUpright(blank, SUMOOCR_TINY, decoder, engine);
    expect(result).toMatchObject({ sure: false, turn: 0, reason: "few-lines" });
  });
});

describe("pageDirection", () => {
  it("averages lines as axes, so lines just either side of straight down agree", () => {
    expect(pageDirection([line(88), line(-88), line(90)], 0.7)).toBeCloseTo(90, 5);
    expect(pageDirection([line(3), line(-3), line(180)], 0.7)).toBeCloseTo(0, 5);
  });

  it("has no direction when the lines cross each other", () => {
    expect(pageDirection([line(0), line(90)], 0.7)).toBeNull();
    expect(pageDirection([], 0.7)).toBeNull();
  });

  it("weights lines by length", () => {
    expect(pageDirection([line(0, 400), line(90, 50)], 0.7)).toBeCloseTo(0, 5);
  });
});

describe("lineShapes", () => {
  it("keeps long thin boxes with the direction of their long side, whatever the corner order", () => {
    const across = lineShapes(
      [
        [
          { x: 0, y: 0 },
          { x: 60, y: 0 },
          { x: 60, y: 10 },
          { x: 0, y: 10 },
        ],
      ],
      3,
    );
    expect(across).toHaveLength(1);
    expect(Math.abs(across[0]!.dir.x)).toBeCloseTo(1);
    const down = lineShapes(
      [
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 60 },
          { x: 0, y: 60 },
        ],
      ],
      3,
    );
    expect(Math.abs(down[0]!.dir.y)).toBeCloseTo(1);
    expect(down[0]).toMatchObject({ length: 60, height: 10, centre: { x: 5, y: 30 } });
  });

  it("drops boxes too square to have a direction", () => {
    const square = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 10 },
      { x: 0, y: 10 },
    ] as const;
    expect(lineShapes([[...square] as never], 3)).toEqual([]);
  });
});

describe("readingQuad", () => {
  it("starts at the top of the line's start and goes round clockwise", () => {
    const q = readingQuad(line(0, 100, 10), { x: 1, y: 0 });
    expect(q.map((p) => [Math.round(p.x) + 0, Math.round(p.y) + 0])).toEqual([
      [0, 45],
      [100, 45],
      [100, 55],
      [0, 55],
    ]);
  });

  it("reads a line running down from top to bottom, its top to the right", () => {
    const q = readingQuad(line(-90, 100, 10), { x: 0, y: 1 });
    expect(q.map((p) => [Math.round(p.x) + 0, Math.round(p.y) + 0])).toEqual([
      [55, 0],
      [55, 100],
      [45, 100],
      [45, 0],
    ]);
  });
});

describe("turnFor", () => {
  it("gives the clockwise quarter turn that brings the reading direction across", () => {
    expect(turnFor(0, 15)).toBe(0);
    expect(turnFor(90, 15)).toBe(270);
    expect(turnFor(180, 15)).toBe(180);
    expect(turnFor(-90, 15)).toBe(90);
    expect(turnFor(270, 15)).toBe(90);
    expect(turnFor(25, 15)).toBe(0);
    expect(turnFor(-25, 15)).toBe(0);
  });

  it("has no turn for text near a diagonal", () => {
    expect(turnFor(45, 15)).toBeNull();
    expect(turnFor(31, 15)).toBeNull();
    expect(turnFor(-135, 15)).toBeNull();
  });
});

describe("lineVote", () => {
  const read = (text: string, conf: number, minConf = conf) => ({ text, conf, minConf });

  it("votes for the reading that is clearly surer", () => {
    expect(lineVote(read("TOTAL", 0.99), read("1V10L", 0.85, 0.2))).toBe("forward");
    expect(lineVote(read("1V10L", 0.85, 0.2), read("TOTAL", 0.99))).toBe("flipped");
  });

  it("casts no vote when both readings are poor, close, or too short", () => {
    expect(lineVote(read("TA", 0.5), read("AT", 0.4))).toBeNull();
    expect(lineVote(read("TOTAL", 0.9), read("TOTAL", 0.85))).toBeNull();
    expect(lineVote(read("T A", 0.99), read("A", 0.2))).toBeNull();
  });
});

describe("helpers", () => {
  it("rotate180 turns the pixels half way round", () => {
    const px = {
      data: new Uint8ClampedArray([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]),
      width: 3,
      height: 1,
    };
    expect([...rotate180(px).data]).toEqual([3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1]);
  });

  it("axialGap measures between axes, at most 90 degrees", () => {
    expect(axialGap(10, -10)).toBe(20);
    expect(axialGap(85, -85)).toBe(10);
    expect(axialGap(0, 180)).toBe(0);
  });
});
