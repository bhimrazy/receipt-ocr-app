import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { receiptCsv } from "@/lib/receipt-to-csv/csv";
import { guessFields, type GuessLine, type Guesses } from "@/lib/receipt-to-csv/guess";
import {
  amountError,
  copyText,
  crossedQuarter,
  dateError,
  dateNote,
  downloadPercent,
  errorCopy,
  initialFields,
  isHeic,
  isLowConfidence,
  isPhotoFile,
  resultSummary,
  shownLineCount,
  SIGN_UP_HREF,
  sourceOf,
  timingLine,
  toolError,
  unsupportedLine,
} from "@/lib/receipt-to-csv/view";
import { parseSignUpEntry } from "@/lib/sign-up-entry";

const today = new Date("2026-12-04T10:00:00Z");

// The on-device reader's own output for the bundled sample (packages/bench/fixtures/usd-tip.png).
const recorded = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, "../../../../../packages/bench/ocr-lines/synthetic.json"),
    "utf8",
  ),
) as Record<string, GuessLine[]>;
const sample = recorded["usd-tip.png"]!;

const none: Guesses = { merchant: null, date: null, total: null, tax: null, currency: null };

describe("the sample receipt", () => {
  const guesses = guessFields(sample, { today });

  it("fills all four fields from the reader's lines", () => {
    expect(initialFields(guesses)).toEqual({
      merchant: "Blue Door Bistro",
      date: "2026-10-21",
      currency: "$",
      total: "100.42",
      tax: "6.82",
    });
  });

  it("names the line each guess came from, numbered as the text list shows it", () => {
    expect(sourceOf(guesses.merchant, sample)).toEqual({
      indexes: [0],
      label: "From line 1",
      text: "Blue Door Bistro",
    });
    expect(sourceOf(null, sample)).toBeNull();
  });

  it("names both the label and the amount when the amount is printed beside it", () => {
    const total = sourceOf(guesses.total, sample)!;
    expect(total.text).toBe("TOTAL $100.42");
    expect(total.label).toMatch(/^From lines \d+ and \d+$/);
    expect(total.indexes.map((i) => sample[i]!.text)).toEqual(["TOTAL", "$100.42"]);
    expect(sourceOf(guesses.tax, sample)!.text).toMatch(/^Tax \$?6\.82$/);
  });

  it("exports one CSV row with a BOM, as the download writes it", () => {
    expect(receiptCsv(initialFields(guesses))).toBe(
      "﻿merchant,receipt_date,currency,tax,total\nBlue Door Bistro,2026-10-21,$,6.82,100.42\n",
    );
  });

  it("is a clean read, so no low-confidence warning", () => {
    expect(isLowConfidence({ lines: sample as never, boxes: sample.length })).toBe(false);
  });
});

describe("resultSummary", () => {
  it("names only the fields found", () => {
    expect(resultSummary(34, guessFields(sample, { today }))).toBe(
      "Read 34 lines. Best guesses filled in for merchant, date, total and tax.",
    );
    const two = {
      ...none,
      merchant: guessFields(sample, { today }).merchant,
      total: guessFields(sample, { today }).total,
    };
    expect(resultSummary(1, two)).toBe(
      "Read 1 line. Best guesses filled in for merchant and total.",
    );
  });

  it("says so when nothing could be guessed", () => {
    expect(resultSummary(3, none)).toBe(
      "Read 3 lines. No fields could be guessed; type them in from the photo.",
    );
  });
});

describe("isLowConfidence", () => {
  const line = (conf: number) => ({ text: "x", conf, minConf: conf, box: sample[0]!.box as never });
  const lines = (n: number, conf = 0.99) => Array.from({ length: n }, () => line(conf));

  it("flags a low mean, few lines, or many boxes dropped under the floor", () => {
    expect(isLowConfidence({ lines: lines(10, 0.91), boxes: 10 })).toBe(true);
    expect(isLowConfidence({ lines: lines(7), boxes: 7 })).toBe(true);
    expect(isLowConfidence({ lines: lines(10), boxes: 15 })).toBe(true);
    expect(isLowConfidence({ lines: lines(10), boxes: 14 })).toBe(false);
  });

  it("leaves an empty read to the nothing-read state", () => {
    expect(isLowConfidence({ lines: [], boxes: 6 })).toBe(false);
  });
});

describe("download progress", () => {
  it("is a whole percent, clamped", () => {
    expect(downloadPercent(0, 0)).toBe(0);
    expect(downloadPercent(999, 1000)).toBe(99);
    expect(downloadPercent(2000, 1000)).toBe(100);
  });

  it("is announced only when a new quarter is crossed", () => {
    expect(crossedQuarter(0, 24)).toBeNull();
    expect(crossedQuarter(0, 26)).toBe(25);
    expect(crossedQuarter(25, 49)).toBeNull();
    expect(crossedQuarter(25, 80)).toBe(75);
    expect(crossedQuarter(75, 100)).toBe(100);
    expect(crossedQuarter(100, 100)).toBeNull();
  });
});

describe("errors", () => {
  it("gives loading failures the download copy unless memory ran out", () => {
    expect(toolError("load", "runtime")).toBe("download");
    expect(toolError("load", "model-integrity")).toBe("download");
    expect(toolError("load", "timeout")).toBe("download");
    expect(toolError("load", "oom")).toBe("read");
  });

  it("tells a photo that won't open from a device that couldn't read it", () => {
    expect(toolError("read", "image")).toBe("image");
    for (const kind of ["oom", "timeout", "runtime", "model-integrity"] as const) {
      expect(toolError("read", kind)).toBe("read");
    }
  });

  it("treats the visitor's Cancel as no error", () => {
    expect(toolError("load", "disposed")).toBeNull();
    expect(toolError("read", "disposed")).toBeNull();
  });

  it("names HEIC only when the photo was HEIC, and never shows a raw error", () => {
    expect(errorCopy("image", true).body).toContain("HEIC photos open only in Safari.");
    expect(errorCopy("image", false).body).toBe("Try a JPG or PNG.");
    expect(errorCopy("download", false).body).toContain("Nothing was uploaded.");
  });

  it("explains each unsupported reason in plain words", () => {
    expect(unsupportedLine("no-simd")).toMatch(/WebAssembly with SIMD/);
    expect(unsupportedLine("no-module-worker")).toMatch(/newer browser/);
    expect(unsupportedLine("no-secure-context")).toMatch(/https/);
  });
});

describe("fields", () => {
  it("uses the currency code when read, else the printed symbol, else nothing", () => {
    expect(initialFields({ ...none, currency: { code: "EUR", symbol: "€" } }).currency).toBe("EUR");
    expect(initialFields({ ...none, currency: { code: null, symbol: "Rs" } }).currency).toBe("Rs");
    expect(initialFields(none)).toEqual({
      merchant: "",
      date: "",
      currency: "",
      total: "",
      tax: "",
    });
  });

  it("says which reading of a day/month swap is filled in, and offers the other", () => {
    const guess = { value: "2026-04-03", alternative: "2026-03-04" };
    expect(dateNote(guess, "2026-04-03")).toEqual({
      text: "Filled in as 3 Apr 2026. It could also be 4 Mar 2026; check the photo.",
      other: "2026-03-04",
      button: "Use 4 Mar 2026",
    });
    expect(dateNote(guess, "2026-03-04")?.text).toBe(
      "Filled in as 4 Mar 2026. It could also be 3 Apr 2026; check the photo.",
    );
    expect(dateNote(guess, "2026-05-01")).toBeNull();
    expect(dateNote({ value: "2026-10-21", alternative: null }, "2026-10-21")).toBeNull();
    expect(dateNote(null, "")).toBeNull();
  });

  it("accepts amounts with grouping, either decimal mark and a symbol", () => {
    for (const ok of ["", "100.42", "22,800", "1.234,50", "$ 6.82", "(5.00)", "12 345"]) {
      expect(amountError(ok), ok).toBeNull();
    }
    for (const bad of ["abc", "1,2,3.4.5", "ten"]) {
      expect(amountError(bad), bad).toBe("Use a number, like 100.42");
    }
  });

  it("accepts an ISO day or a printed date, but not a made-up day or a future year", () => {
    for (const ok of ["", "2026-10-21", "10/21/2026", "21 Oct 2026"]) {
      expect(dateError(ok, today), ok).toBeNull();
    }
    for (const bad of ["2026-02-30", "soon", "2081/04/09"]) {
      expect(dateError(bad, today), bad).toBe("Use a date like 2026-10-21");
    }
  });
});

describe("text and files", () => {
  it("copies the lines exactly as read, one per line", () => {
    expect(copyText([{ text: "Blue Door Bistro" }, { text: " TOTAL  $1 " }])).toBe(
      "Blue Door Bistro\n TOTAL  $1 ",
    );
  });

  it("lists the first 40 lines of a long receipt until Show all", () => {
    expect(shownLineCount(60, false)).toBe(60);
    expect(shownLineCount(61, false)).toBe(40);
    expect(shownLineCount(61, true)).toBe(61);
  });

  it("takes photos, including HEIC with no type, and turns away PDFs", () => {
    expect(isPhotoFile({ type: "image/jpeg", name: "a.jpg" })).toBe(true);
    expect(isPhotoFile({ type: "", name: "IMG_1.HEIC" })).toBe(true);
    expect(isPhotoFile({ type: "application/pdf", name: "a.pdf" })).toBe(false);
    expect(isPhotoFile({ type: "", name: "notes.txt" })).toBe(false);
    expect(isHeic({ type: "image/heic", name: "a" })).toBe(true);
    expect(isHeic({ type: "", name: "b.heif" })).toBe(true);
    expect(isHeic({ type: "image/png", name: "c.png" })).toBe(false);
  });

  it("states the read time as measured", () => {
    expect(timingLine(712)).toBe("Read in 0.7 s on this device");
    expect(timingLine(30)).toBe("Read in 0.1 s on this device");
    expect(timingLine(12_400)).toBe("Read in 12 s on this device");
  });
});

describe("sign-up links", () => {
  it("carry an entry the sign-up page accepts", () => {
    const from = new URL(SIGN_UP_HREF, "https://x.test").searchParams.get("from") ?? undefined;
    expect(parseSignUpEntry(from)).toBe("receipt-to-csv");
  });
});
