import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { guessFields, type GuessLine } from "../../../apps/web/lib/receipt-to-csv/guess";
import { ADVERSARIAL, layout, rotate, TILTS } from "../guess-cases";
import { GUESS_FIELDS, scoreOne, tally, type GuessTruth } from "../guess-score";

const none = { merchant: null, date: null, total: null, tax: null, currency: null };
const guesses = (over: Partial<ReturnType<typeof guessFields>>) => ({ ...none, ...over });
const field = <T>(value: T) => ({ value, lineIndex: 0, confidence: 1, rule: "label" as const });

describe("scoreOne", () => {
  it("scores amounts as correct, wrong or empty", () => {
    const truth: GuessTruth = { total: 100.42, tax: 6.82 };
    expect(scoreOne("total", guesses({ total: field("100.42") }), truth)).toBe("correct");
    expect(scoreOne("total", guesses({ total: field("100.00") }), truth)).toBe("wrong");
    expect(scoreOne("total", guesses({}), truth)).toBe("empty");
  });

  it("counts no tax, or a printed zero, as right when none was expected", () => {
    expect(scoreOne("tax", guesses({}), { tax: null })).toBe("abstained");
    expect(scoreOne("tax", guesses({ tax: field("0.000") }), { tax: 0 })).toBe("correct");
    expect(scoreOne("tax", guesses({ tax: field("5.00") }), { tax: null })).toBe("wrong");
  });

  it("skips a field the fixture has no truth for", () => {
    expect(scoreOne("merchant", guesses({}), { merchant: null })).toBe("skipped");
    expect(scoreOne("total", guesses({}), {})).toBe("skipped");
  });

  it("expects an empty date when only a Bikram Sambat date is printed", () => {
    const truth: GuessTruth = {
      receiptDate: "2025-11-01",
      _meta: { printedDates: [{ calendar: "bikram-sambat" }] },
    };
    const date = { ...field("2082-07-15"), alternative: null };
    expect(scoreOne("date", guesses({}), truth)).toBe("abstained");
    expect(scoreOne("date", guesses({ date }), truth)).toBe("wrong");
  });

  it("accepts any listed merchant spelling and a name contained in the read one", () => {
    const truth: GuessTruth = {
      merchant: ["Himalayan Electronics Pvt. Ltd.", "Himalayan Electronics"],
    };
    expect(scoreOne("merchant", guesses({ merchant: field("Himalayan Electronics") }), truth)).toBe(
      "correct",
    );
    expect(scoreOne("merchant", guesses({ merchant: field("Thamel Kathmandu") }), truth)).toBe(
      "wrong",
    );
  });

  it("does not score a bare symbol as a currency", () => {
    const currency = { code: null, symbol: "Rs" };
    expect(scoreOne("currency", guesses({ currency }), { currency: "NPR" })).toBe("skipped");
  });

  it("tallies verdicts", () => {
    expect(tally(["correct", "wrong", "correct", "empty", "abstained"])).toEqual({
      correct: 2,
      abstained: 1,
      wrong: 1,
      empty: 1,
      skipped: 0,
    });
  });
});

describe("recorded fixtures", () => {
  const read = (file: string) =>
    JSON.parse(readFileSync(path.join(import.meta.dirname, "..", file), "utf8")) as Record<
      string,
      GuessLine[]
    >;
  const truthOf = (dir: string, image: string) =>
    JSON.parse(
      readFileSync(
        path.join(import.meta.dirname, "..", dir, image.replace(/\.\w+$/, ".json")),
        "utf8",
      ),
    ) as GuessTruth;

  it("never reads a wrong total, tax or date on the synthetic receipts", () => {
    for (const [image, lines] of Object.entries(read("ocr-lines/synthetic.json"))) {
      const g = guessFields(lines, { today: new Date("2026-12-04T10:00:00Z") });
      const truth = truthOf("fixtures", image);
      for (const f of ["total", "tax", "date"] as const) {
        expect(scoreOne(f, g, truth), `${image} ${f}`).not.toBe("wrong");
      }
    }
  });

  it("never reads a wrong field on the synthetic receipts tilted a few degrees", () => {
    for (const [image, lines] of Object.entries(read("ocr-lines/synthetic.json"))) {
      const truth = truthOf("fixtures", image);
      for (const deg of TILTS) {
        const g = guessFields(rotate(lines, deg), { today: new Date("2026-12-04T10:00:00Z") });
        for (const f of GUESS_FIELDS) {
          expect(scoreOne(f, g, truth), `${image} ${f} @${deg}`).not.toBe("wrong");
        }
      }
    }
  });

  it("never reads a wrong field on the hand-made traps", () => {
    for (const { name, rows, truth } of ADVERSARIAL) {
      const g = guessFields(layout(rows), { today: new Date("2026-12-04T10:00:00Z") });
      for (const f of GUESS_FIELDS) {
        expect(scoreOne(f, g, truth), `${name} ${f}`).not.toBe("wrong");
      }
    }
  });
});
