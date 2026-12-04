import { describe, expect, it } from "vitest";
import { keyTokenRecall, printsAmount } from "../../bench/score";

describe("printsAmount", () => {
  it("matches an amount printed with its decimals or thousands separators", () => {
    expect(printsAmount("22.80", 22.8)).toBe(true);
    expect(printsAmount("22,8", 22.8)).toBe(true);
    expect(printsAmount("1,250.00", 1250)).toBe(true);
    expect(printsAmount("1.250,00", 1250)).toBe(true);
    expect(printsAmount("22,800", 22800)).toBe(true);
    expect(printsAmount("1,59,160.50", 159160.5)).toBe(true);
    expect(printsAmount("5", 5)).toBe(true);
  });

  it("does not match digits whose separators say another number", () => {
    expect(printsAmount("228", 22.8)).toBe(false);
    expect(printsAmount("2280", 22.8)).toBe(false);
    expect(printsAmount("5", 5.5)).toBe(false);
    expect(printsAmount("2,28", 228)).toBe(false);
    expect(printsAmount("22,80", 2280)).toBe(false);
  });
});

describe("keyTokenRecall", () => {
  it("joins a number the recogniser split after its separator", () => {
    const recall = keyTokenRecall({ total: 22800, tax: 5.5 }, ["TOTAL 22, 800", "TAX 5"]);
    expect(recall.total).toEqual({ found: 1, of: 1 });
    expect(recall.tax).toEqual({ found: 0, of: 1 });
  });

  it("does not find a whole amount inside a date or a time", () => {
    const lines = ["2020-01-09 13:18", "09/01/2020"];
    expect(keyTokenRecall({ total: 9 }, lines).total).toEqual({ found: 0, of: 1 });
    expect(keyTokenRecall({ total: 18 }, lines).total).toEqual({ found: 0, of: 1 });
    expect(keyTokenRecall({ total: 9 }, ["Rs.9", "-9,00"]).total).toEqual({ found: 1, of: 1 });
    expect(keyTokenRecall({ tax: 2 }, ["Rabat -2,00"]).tax).toEqual({ found: 1, of: 1 });
  });
});
