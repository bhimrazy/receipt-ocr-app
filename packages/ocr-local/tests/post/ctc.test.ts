import { describe, expect, it } from "vitest";
import { CtcDecoder } from "../../src/post/ctc";

// blank, then letters, then space last (the SumoOCR layout).
const CLASSES = ["blank", "A", "a", "B", "1", " "];
const idx = (ch: string) => CLASSES.indexOf(ch);

/** One frame per entry: `[class, p]`, the rest of the mass on blank (or spread when given). */
function frames(...steps: [string, number, Record<string, number>?][]) {
  const probs = new Float32Array(steps.length * CLASSES.length);
  steps.forEach(([ch, p, rest], t) => {
    const row = t * CLASSES.length;
    probs[row + idx(ch)] = p;
    const others = rest ?? { blank: 1 - p };
    for (const [k, v] of Object.entries(others)) {
      if (k !== ch) probs[row + idx(k)] += v;
    }
  });
  return { probs, steps: steps.length };
}

const plain = new CtcDecoder(CLASSES, { blank: 0, spaceBias: 1 });

describe("CtcDecoder", () => {
  it("collapses repeats and drops blanks", () => {
    const { probs, steps } = frames(["B", 0.9], ["B", 0.9], ["blank", 0.9], ["1", 0.8], ["1", 0.8]);
    expect(plain.decode(probs, steps).text).toBe("B1");
  });

  it("keeps a doubled letter split by a blank", () => {
    const { probs, steps } = frames(["1", 0.9], ["blank", 0.9], ["1", 0.9]);
    expect(plain.decode(probs, steps).text).toBe("11");
  });

  it("reports mean and lowest character confidence, one per emitted character", () => {
    const { probs, steps } = frames(["B", 0.9], ["B", 0.5], ["1", 0.7]);
    const line = plain.decode(probs, steps);
    expect(line.text).toBe("B1");
    // The repeated frame does not count: only the first frame of each run is scored.
    expect(line.conf).toBeCloseTo((0.9 + 0.7) / 2, 6);
    expect(line.minConf).toBeCloseTo(0.7, 6);
  });

  it("returns an empty line with zero confidence when every frame is blank", () => {
    const { probs, steps } = frames(["blank", 1], ["blank", 1]);
    expect(plain.decode(probs, steps)).toEqual({ text: "", conf: 0, minConf: 0 });
  });

  it("ignores frames past `valid` (padding)", () => {
    const { probs, steps } = frames(["B", 0.9], ["1", 0.9]);
    expect(plain.decode(probs, steps, 1).text).toBe("B");
  });

  it("biases the space class into the argmax but scores it unbiased plus blank", () => {
    // Space at 0.4 loses to blank at 0.6 without bias; with bias 2, 0.8 > 0.6 and it wins.
    const { probs, steps } = frames(["B", 0.9], [" ", 0.4, { blank: 0.6 }], ["1", 0.9]);
    expect(plain.decode(probs, steps).text).toBe("B1");
    const biased = new CtcDecoder(CLASSES, { blank: 0, spaceBias: 2 }).decode(probs, steps);
    expect(biased.text).toBe("B 1");
    // The space's confidence is its own 0.4 plus the blank's 0.6, capped at 1.
    expect(biased.minConf).toBeCloseTo(0.9, 6);
  });

  it("counts a letter's other case towards its confidence", () => {
    const { probs, steps } = frames(["A", 0.5, { a: 0.4, blank: 0.1 }]);
    const line = plain.decode(probs, steps);
    expect(line.text).toBe("A");
    expect(line.conf).toBeCloseTo(0.9, 6);
  });

  it("finds the space anywhere in the class list and treats its absence as no bias", () => {
    expect(new CtcDecoder(["blank", " ", "x"], { blank: 0, spaceBias: 2 }).space).toBe(1);
    const noSpace = new CtcDecoder(["blank", "x"], { blank: 0, spaceBias: 2 });
    expect(noSpace.space).toBe(-1);
    const probs = new Float32Array([0.2, 0.8]);
    expect(noSpace.decode(probs, 1).text).toBe("x");
  });
});
