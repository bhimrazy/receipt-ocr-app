import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { RECEIPT_CATEGORIES } from "@receipt-ocr/ai/categories";
import { describe, expect, it } from "vitest";
import type { ReceiptExtraction } from "@receipt-ocr/ai";
import {
  agreement,
  itemsF1,
  keyedFields,
  percentile,
  scoreReceipt,
  similarity,
  storedPrediction,
  summarizeFields,
  valueFlags,
  wilson,
  type Receipt,
  type ScoredRun,
} from "../score";

const truth = {
  merchant: "Warung Makan Bahagia",
  receiptDate: "2026-10-02",
  category: "Meals",
  currency: "IDR",
  total: 155100,
  tax: 14100,
  tip: null,
  items: [
    { name: "Nasi Goreng", totalPrice: 62000 },
    { name: "Es Teh Manis", totalPrice: 24000 },
  ],
};

describe("scoreReceipt", () => {
  it("passes an exact match", () => {
    const scores = scoreReceipt(truth, { ...truth, merchant: "WARUNG MAKAN BAHAGIA" });
    expect(Object.values(scores).every((v) => v === 1)).toBe(true);
  });

  it("fails the locale-separator misread (31.000 read as 31.00) on amounts", () => {
    const scores = scoreReceipt(truth, { ...truth, total: 155.1, tax: 14.1 });
    expect(scores.total).toBe(0);
    expect(scores.tax).toBe(0);
  });

  it("allows 0.01 on totals but no more", () => {
    expect(scoreReceipt({ total: 10 }, { total: 10.01 }).total).toBe(1);
    expect(scoreReceipt({ total: 10 }, { total: 10.03 }).total).toBe(0);
  });

  it("treats a missing tip and a zero tip as the same", () => {
    expect(scoreReceipt({ tip: null }, { tip: 0 }).tip).toBe(1);
    expect(scoreReceipt({ tip: null }, { tip: 3 }).tip).toBe(0);
  });

  it("skips fields the ground truth does not state", () => {
    expect(Object.keys(scoreReceipt({ currency: "USD" }, { currency: "USD", total: 5 }))).toEqual([
      "currency",
    ]);
  });
});

describe("itemsF1", () => {
  it("needs the price to match as well as the name", () => {
    const wrongPrice = [truth.items[0]!, { name: "Es Teh Manis", totalPrice: 24 }];
    expect(itemsF1(truth.items, wrongPrice)).toBeCloseTo(0.5);
  });

  it("penalises extra items", () => {
    expect(itemsF1(truth.items, [...truth.items, { name: "Ghost", totalPrice: 1 }])).toBeCloseTo(
      0.8,
    );
  });
});

describe("helpers", () => {
  it("similarity ignores case and punctuation", () => {
    expect(similarity("Blue Door Bistro", "blue-door bistro!")).toBe(1);
  });

  it("percentile uses nearest rank", () => {
    expect(percentile([1, 2, 3, 4, 100], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 100], 95)).toBe(100);
  });
});

describe("category scoring", () => {
  it("accepts any of several listed categories", () => {
    const either = { ...truth, category: ["Equipment", "Supplies"] };
    expect(scoreReceipt(either, { ...truth, category: "Supplies" }).category).toBe(1);
    expect(scoreReceipt(either, { ...truth, category: "Equipment" }).category).toBe(1);
    expect(scoreReceipt(either, { ...truth, category: "Office" }).category).toBe(0);
  });

  it("reads a legacy label in the ground truth as the app's canonical category", () => {
    // Without the mapping this scores 0%: "Restaurant" can never equal the schema's "Meals".
    expect(scoreReceipt({ ...truth, category: "Restaurant" }, truth).category).toBe(1);
  });
});

type PrintedDates = NonNullable<ReceiptExtraction["dates"]>;
type Fixture = Receipt & { _meta?: { uploadDay?: string; printedDates?: PrintedDates } };
const first = <T>(value: T | readonly T[]) => (Array.isArray(value) ? value[0] : value) as T;

/** What a model that read every printed character right would return for a fixture. */
function perfectReply(truth: Fixture): ReceiptExtraction {
  const dates = truth._meta?.printedDates ?? [];
  return {
    merchant: first(truth.merchant ?? null),
    // No AD reading of its own, so the stored date comes from the printed text alone.
    receiptDate: null,
    dates,
    invoiceNumber: truth.invoiceNumber ?? null,
    merchantTaxId: truth.merchantTaxId ?? null,
    category: first(truth.category ?? "Other") as ReceiptExtraction["category"],
    currency: truth.currency ?? null,
    subtotal: truth.subtotal ?? null,
    discount: truth.discount ?? null,
    serviceCharge: truth.serviceCharge ?? null,
    tax: truth.tax ?? null,
    tip: truth.tip ?? null,
    total: truth.total ?? null,
    confidence: 0.95,
    items: (truth.items ?? []).map((item) => ({
      name: item.name,
      quantity: item.quantity ?? 1,
      unitPrice: item.unitPrice ?? item.totalPrice ?? 0,
      totalPrice: item.totalPrice ?? 0,
      confidence: 0.95,
    })),
  };
}

describe("v3 fields, scored on what the app stores", () => {
  const uploadDay = "2026-11-10";
  const reply = (overrides: Partial<ReceiptExtraction>): ReceiptExtraction => ({
    ...perfectReply({ merchant: "Example Tea House", currency: "NPR", total: 100, items: [] }),
    ...overrides,
  });

  it("scores the resolved date, not the model's own conversion of a BS date", () => {
    const truth = { receiptDate: "2025-11-01", receiptDateCalendar: "bikram-sambat" };
    const dates: PrintedDates = [
      { text: "15/07/2082", label: "Miti", calendar: "bikram-sambat", role: "transaction" },
    ];
    // Off by two days, as models converting BS themselves were; the stored date ignores it.
    const got = storedPrediction(reply({ receiptDate: "2025-11-03", dates }), uploadDay);
    expect(scoreReceipt(truth, got)).toEqual({ receiptDate: 1, receiptDateCalendar: 1 });
    expect(got.modelReceiptDate).toBe("2025-11-03");
  });

  it("fails a bill number that is really the PAN, and passes one that differs only in spacing", () => {
    const truth = { invoiceNumber: "7311", merchantTaxId: "999000021" };
    const pan = storedPrediction(
      reply({ invoiceNumber: "999000021", merchantTaxId: "999 000 021" }),
      uploadDay,
    );
    expect(scoreReceipt(truth, pan)).toEqual({ invoiceNumber: 0, merchantTaxId: 1 });
    expect(scoreReceipt({ invoiceNumber: null }, { invoiceNumber: "88" }).invoiceNumber).toBe(0);
    expect(scoreReceipt({ invoiceNumber: null }, {}).invoiceNumber).toBe(1);
  });

  it("compares review reasons as a set, so a missing flag fails", () => {
    const truth = { reviewReasons: ["date_ambiguous"] };
    expect(scoreReceipt(truth, { reviewReasons: ["date_ambiguous"] }).reviewReasons).toBe(1);
    expect(scoreReceipt(truth, { reviewReasons: [] }).reviewReasons).toBe(0);
  });

  it("scores a discount the model signed as the unsigned amount the app stores", () => {
    expect(scoreReceipt({ discount: 60 }, { discount: -60 }).discount).toBe(1);
    expect(scoreReceipt({ serviceCharge: 163 }, { serviceCharge: null }).serviceCharge).toBe(0);
  });
});

describe("bench fixtures", () => {
  // The synthetic set, plus the committed real sets (packages/bench/fixtures-real/<set>/) when present.
  const benchDir = path.join(import.meta.dirname, "..");
  const dirs = ["fixtures", "fixtures-real"]
    .map((name) => path.join(benchDir, name))
    .filter((dir) => existsSync(dir));
  const truths = dirs.flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".json"))
      .map(
        (file) =>
          [
            path.relative(benchDir, path.join(dir, file)),
            JSON.parse(readFileSync(path.join(dir, file), "utf8")) as Receipt,
          ] as const,
      ),
  );
  const listOf = (value: string | readonly string[]) => (Array.isArray(value) ? value : [value]);

  it("exist", () => {
    expect(truths.length).toBeGreaterThan(0);
  });

  it.each(truths)("%s uses only categories the extraction schema can produce", (_, receipt) => {
    if (receipt.category == null) return;
    const accepted = listOf(receipt.category);
    expect(accepted.length).toBeGreaterThan(0);
    for (const category of accepted) expect(RECEIPT_CATEGORIES).toContain(category);
  });

  // The answer key must be what the app stores for a perfect reading, or a perfect model would score below 100%.
  it.each(truths.filter(([, receipt]) => (receipt as Fixture)._meta?.printedDates))(
    "%s scores 100% for a perfect transcription",
    (_, receipt) => {
      const truth = receipt as Fixture;
      const scores = scoreReceipt(
        truth,
        storedPrediction(perfectReply(truth), truth._meta!.uploadDay!),
      );
      expect(Object.entries(scores).filter(([, score]) => score !== 1)).toEqual([]);
    },
  );

  // A copy too poor to read: the model returns null for each field and no printed date, but still gives a date of
  // its own (the upload day, as the prompt's "Today is" invites). Nothing may be stored as if it had been read.
  it.each(truths.filter(([, receipt]) => (receipt as Fixture)._meta?.uploadDay))(
    "%s stores no guessed value when the fields can't be read",
    (_, receipt) => {
      const truth = receipt as Fixture;
      const uploadDay = truth._meta!.uploadDay!;
      const unreadable: ReceiptExtraction = {
        ...perfectReply(truth),
        merchant: null,
        receiptDate: uploadDay,
        dates: [],
        invoiceNumber: null,
        currency: null,
        tax: null,
        total: null,
      };
      const got = storedPrediction(unreadable, uploadDay);
      expect(got).toMatchObject({ receiptDate: null, invoiceNumber: null });
      const flags = valueFlags(truth, got);
      for (const field of [
        "merchant",
        "receiptDate",
        "invoiceNumber",
        "currency",
        "tax",
        "total",
      ]) {
        expect(flags[field]?.madeUp ?? false).toBe(false);
      }
      expect(got.reviewReasons).toEqual(
        expect.arrayContaining(["no_merchant", "no_date", "no_total", "no_currency"]),
      );
    },
  );

  it.each(truths)("%s has a usable merchant and an AD receiptDate", (_, receipt) => {
    if (receipt.merchant != null) {
      const names = listOf(receipt.merchant);
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) expect(name.trim()).not.toBe("");
    }
    // The AD date; a printed Bikram Sambat date belongs in _meta or _notes. BS runs about 57
    // years ahead (2081 BS is 2024 AD), so an AD year from 1990 to 2069 tells the two apart.
    if (receipt.receiptDate != null) {
      expect(receipt.receiptDate).toMatch(
        /^(199\d|20[0-6]\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
      );
    }
  });
});

describe("merchant scoring", () => {
  it("keeps Devanagari vowel signs, so a different name doesn't pass as the same", () => {
    const name = "भाटभटेनी सुपरमार्केट";
    expect(similarity(name, name)).toBe(1);
    // Only the vowel signs differ; with marks stripped these compared as identical.
    expect(similarity(name, "भटभटन सपरमरकट")).toBeLessThan(0.8);
  });

  it("treats composed and decomposed accents as the same letter", () => {
    const composed = "Bäckerei Sonnenschein";
    expect(similarity(composed, composed.normalize("NFD"))).toBe(1);
    expect(similarity("Café Mozart", "CAFÉ MOZART")).toBe(1);
  });

  it("accepts any of several spellings", () => {
    const truthNames = {
      ...truth,
      merchant: ["Bhat-Bhateni Super Market", "Bhatbhateni Supermarket"],
    };
    expect(
      scoreReceipt(truthNames, { ...truth, merchant: "BHATBHATENI SUPERMARKET" }).merchant,
    ).toBe(1);
    expect(
      scoreReceipt(truthNames, { ...truth, merchant: "Bhat Bhateni Super Market" }).merchant,
    ).toBe(1);
    expect(scoreReceipt(truthNames, { ...truth, merchant: "Salesberry" }).merchant).toBe(0);
  });
});

describe("null keys are scored", () => {
  it("fails a merchant the model invented where the key has none", () => {
    expect(scoreReceipt({ merchant: null }, { merchant: "Invented Cafe" }).merchant).toBe(0);
    expect(scoreReceipt({ merchant: null }, { merchant: null }).merchant).toBe(1);
  });

  it("keeps skipping a field the key leaves out", () => {
    expect(scoreReceipt({}, { merchant: "Anything" })).toEqual({});
  });
});

describe("valueFlags", () => {
  it("flags a value where the key has none as made up", () => {
    const flags = valueFlags(
      { total: 10, tip: null, merchant: null },
      { total: 10, tip: 2, merchant: "X" },
    );
    expect(flags.tip).toEqual({ madeUp: true, dropped: false });
    expect(flags.merchant).toEqual({ madeUp: true, dropped: false });
    expect(flags.total).toEqual({ madeUp: false, dropped: false });
  });

  it("flags a missing value where the key has one as dropped", () => {
    const flags = valueFlags({ total: 10, currency: "EUR" }, { total: null, currency: undefined });
    expect(flags.total).toEqual({ madeUp: false, dropped: true });
    expect(flags.currency).toEqual({ madeUp: false, dropped: true });
  });

  it("counts a wrong value as neither, and zero as no value", () => {
    const flags = valueFlags({ total: 10, tip: 0 }, { total: 11, tip: null });
    expect(flags.total).toEqual({ madeUp: false, dropped: false });
    expect(flags.tip).toEqual({ madeUp: false, dropped: false });
  });

  it("skips fields the key leaves out", () => {
    expect(valueFlags({}, { total: 5 })).toEqual({});
  });
});

describe("keyedFields", () => {
  it("lists every scored field, null keys included", () => {
    expect(keyedFields({ merchant: null, total: 3, items: [] }).sort()).toEqual([
      "itemsF1",
      "merchant",
      "total",
    ]);
  });
});

describe("wilson", () => {
  it("matches known values", () => {
    const { low, high } = wilson(8, 10);
    expect(low).toBeCloseTo(0.4902, 3);
    expect(high).toBeCloseTo(0.9433, 3);
  });

  it("stays inside 0 to 1 at the edges and is wide for small n", () => {
    expect(wilson(0, 5).low).toBe(0);
    expect(wilson(5, 5).high).toBe(1);
    expect(wilson(5, 5).low).toBeLessThan(0.6);
    expect(Number.isNaN(wilson(0, 0).low)).toBe(true);
  });
});

describe("summarizeFields", () => {
  const good = (extra: Partial<ScoredRun> = {}): ScoredRun => ({
    ok: true,
    keyed: ["total", "tip"],
    scores: { total: 1, tip: 1 },
    ...extra,
  });
  const failed: ScoredRun = { ok: false, keyed: ["total", "tip"], scores: {} };

  it("counts a failed call as wrong, so failures can't hide behind the successes", () => {
    const runs = [
      ...Array.from({ length: 21 }, () => good()),
      ...Array.from({ length: 10 }, () => failed),
    ];
    const total = summarizeFields(runs)["total"]!;
    expect(total.ofOk).toBe(1);
    expect(total.all).toBeCloseTo(21 / 31, 5);
    expect(total.n).toBe(31);
    expect(total.nOk).toBe(21);
    expect(total.high).toBeLessThan(0.9);
  });

  it("counts made-up and dropped on successful runs only", () => {
    const runs: ScoredRun[] = [
      good({ scores: { total: 0, tip: 0 }, flags: { tip: { madeUp: true, dropped: false } } }),
      good({ scores: { total: 0, tip: 1 }, flags: { total: { madeUp: false, dropped: true } } }),
      good(),
      failed,
    ];
    const s = summarizeFields(runs);
    expect(s["tip"]).toMatchObject({ madeUp: 1, dropped: 0, n: 4, nOk: 3 });
    expect(s["total"]).toMatchObject({ madeUp: 0, dropped: 1 });
  });

  it("uses each run's own keyed list, so a field keyed on some fixtures has a smaller n", () => {
    const s = summarizeFields([good(), { ok: true, keyed: ["total"], scores: { total: 1 } }]);
    expect(s["total"]!.n).toBe(2);
    expect(s["tip"]!.n).toBe(1);
  });
});

describe("similarity with a missing name", () => {
  it("scores a null name as empty instead of throwing", () => {
    expect(similarity(null, "")).toBe(1);
    expect(similarity(null, "Tea")).toBe(0);
    expect(
      itemsF1([{ name: null as never, totalPrice: 5 }], [{ name: "Tea", totalPrice: 5 }]),
    ).toBe(0);
  });
});

describe("agreement", () => {
  const keyed = ["total", "itemsF1"];
  const run = (fixture: string, total: number | null, ok = true) => ({
    fixture,
    ok,
    keyed,
    got: ok ? { total, items: [{ name: "Tea", totalPrice: 50 }] } : undefined,
  });

  it("counts a fixture as agreeing only when every call gave the same value", () => {
    const out = agreement([run("a", 100), run("a", 100), run("b", 100), run("b", 90)]);
    expect(out.total).toEqual({ n: 2, share: 0.5 });
    expect(out.itemsF1).toEqual({ n: 2, share: 1 });
  });

  it("ignores what the scorer ignores: item confidence, case and punctuation", () => {
    const a = {
      fixture: "a",
      ok: true,
      keyed,
      got: { total: 1, items: [{ name: "Tea-1", totalPrice: 5, confidence: 0.9 }] },
    };
    const b = {
      fixture: "a",
      ok: true,
      keyed,
      got: { total: 1, items: [{ name: "tea 1", totalPrice: 5, confidence: 0.4 }] },
    };
    expect(agreement([a, b] as never).itemsF1?.share).toBe(1);
  });

  it("treats a zero amount and an absent one as the same value", () => {
    const a = { fixture: "a", ok: true, keyed: ["discount"], got: { discount: 0 } };
    const b = { fixture: "a", ok: true, keyed: ["discount"], got: { discount: null } };
    expect(agreement([a, b] as never).discount?.share).toBe(1);
  });

  it("treats a failed call as disagreement and skips single-call fixtures", () => {
    const out = agreement([run("a", 100), run("a", 100, false), run("c", 100)]);
    expect(out.total).toEqual({ n: 1, share: 0 });
  });
});
