import { describe, expect, it } from "vitest";
import { issueRates, pickThreshold, roc, type Labelled } from "../../bench/quality-metrics";

const photo = (
  labels: Labelled["labels"],
  issues: Labelled["issues"],
  faded = false,
): Labelled => ({
  id: "x",
  labels,
  issues,
  faded,
});

describe("issueRates", () => {
  it("counts false warnings on fine photos and catches on labelled ones", () => {
    const samples = [
      photo([], []),
      photo([], ["blurry"]),
      photo([], [], true),
      photo(["blurry"], ["blurry"]),
      photo(["blurry"], []),
      photo(["dark"], ["blurry"]),
    ];
    const r = issueRates(samples, "blurry");
    expect(r.falseWarning).toBeCloseTo(1 / 3);
    expect(r.fadedFalseWarning).toBe(0);
    expect(r.positives).toBe(2);
    expect(r.catchRate).toBe(0.5);
  });

  it("gives no rate without photos to measure", () => {
    expect(issueRates([], "glare").catchRate).toBeNull();
    expect(issueRates([], "glare").falseWarning).toBeNull();
  });
});

describe("roc and pickThreshold", () => {
  const values = [0.9, 0.8, 0.7, 0.6, 0.2, 0.1];
  const bad = [false, false, false, false, true, true];

  it("cuts between values and warns strictly, like checkPhoto", () => {
    const points = roc(values, bad, "below");
    expect(points[0]).toMatchObject({ catchRate: 0, falseWarning: 0 });
    expect(points.at(-1)).toMatchObject({ catchRate: 1, falseWarning: 1 });
    const cut = points.find((p) => p.threshold === 0.4);
    expect(cut).toEqual({ threshold: 0.4, catchRate: 1, falseWarning: 0 });
    // A value equal to the threshold does not warn.
    expect(roc([0.5, 0.5, 0.9], [true, false, false], "below").map((p) => p.catchRate)).toEqual([
      0, 1, 1,
    ]);
  });

  it("picks the most sensitive cut within the false-warning limit", () => {
    expect(
      pickThreshold(
        values,
        bad,
        values.map(() => false),
        "below",
      )?.threshold,
    ).toBe(0.4);
  });

  it("holds faded fine photos to their own limit", () => {
    const faded = [false, false, false, true, false, false];
    const pick = pickThreshold([0.9, 0.8, 0.7, 0.15, 0.2, 0.1], bad, faded, "below", 0.5, 0);
    expect(pick?.threshold).toBeCloseTo(0.125);
    expect(pick?.catchRate).toBe(0.5);
  });

  it("refuses a warning that would catch under half", () => {
    expect(
      pickThreshold(
        [0.5, 0.5, 0.9, 0.9],
        [true, true, false, false],
        [false, false, false, false],
        "above",
      ),
    ).toBeNull();
  });

  it("needs both kinds of photo", () => {
    expect(roc([1, 2], [false, false], "below")).toEqual([]);
  });
});
