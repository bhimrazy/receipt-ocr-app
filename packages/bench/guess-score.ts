// Scores the receipt-to-csv field guesses against fixture ground truth. Pure, so it is unit-tested.
import type { Guesses } from "../../apps/web/lib/receipt-to-csv/guess";

export const GUESS_FIELDS = ["merchant", "date", "total", "tax", "currency"] as const;
export type GuessField = (typeof GUESS_FIELDS)[number];

export type GuessTruth = {
  merchant?: string | readonly string[] | null;
  receiptDate?: string | null;
  currency?: string | null;
  tax?: number | null;
  total?: number | null;
  /** The receipt prints no date we can read, so the right answer is none. */
  noDate?: boolean;
  _meta?: { printedDates?: readonly { calendar?: string | null }[] };
};

/**
 * `correct`: the guessed value is right. `abstained`: nothing was guessed and nothing was right to
 * guess (no tax printed, a Bikram Sambat-only date). `empty`: nothing was guessed but there was
 * something to find. `skipped`: the fixture has no ground truth for the field, so nothing is scored.
 */
export type Verdict = "correct" | "abstained" | "wrong" | "empty" | "skipped";

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function merchantOk(guess: string, truth: string | readonly string[]): boolean {
  const g = squash(guess);
  return [truth].flat().some((t) => {
    const x = squash(t);
    const close = Math.min(g.length, x.length) >= 0.6 * Math.max(g.length, x.length);
    return g === x || (close && (g.includes(x) || x.includes(g)));
  });
}

const sameAmount = (guess: string, truth: number) => Math.abs(Number(guess) - truth) < 0.005;

/** A date printed only in Bikram Sambat must come out empty: its ground truth is a converted date. */
const bsOnly = (truth: GuessTruth) => {
  const printed = truth._meta?.printedDates;
  return !!printed?.length && printed.every((d) => d.calendar === "bikram-sambat");
};

export function scoreOne(field: GuessField, guesses: Guesses, truth: GuessTruth): Verdict {
  switch (field) {
    case "merchant": {
      if (!truth.merchant) return "skipped";
      if (!guesses.merchant) return "empty";
      return merchantOk(guesses.merchant.value, truth.merchant) ? "correct" : "wrong";
    }
    case "date": {
      if (bsOnly(truth) || truth.noDate) return guesses.date ? "wrong" : "abstained";
      if (!truth.receiptDate) return "skipped";
      if (!guesses.date) return "empty";
      return guesses.date.value === truth.receiptDate ? "correct" : "wrong";
    }
    case "total":
    case "tax": {
      const expected = truth[field];
      const guess = guesses[field];
      if (expected === undefined) return "skipped";
      // No tax printed (or a printed zero): nothing, or zero, is right.
      if (!expected) {
        if (!guess) return "abstained";
        return sameAmount(guess.value, 0) ? "correct" : "wrong";
      }
      if (!guess) return "empty";
      return sameAmount(guess.value, expected) ? "correct" : "wrong";
    }
    case "currency": {
      if (!truth.currency) return "skipped";
      if (!guesses.currency) return "empty";
      // A bare `$` or `Rs` names no code, so it can't be right or wrong.
      if (!guesses.currency.code) return "skipped";
      return guesses.currency.code === truth.currency ? "correct" : "wrong";
    }
  }
}

export type Tally = Record<Verdict, number>;

export function tally(verdicts: readonly Verdict[]): Tally {
  const out: Tally = { correct: 0, abstained: 0, wrong: 0, empty: 0, skipped: 0 };
  for (const v of verdicts) out[v] += 1;
  return out;
}
