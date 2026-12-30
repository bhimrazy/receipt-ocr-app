import { asciiDigits } from "@receipt-ocr/calendar";
import { parseAmount } from "./receipt-fields";

/** Dots as grouping, where nothing else fits: before a decimal comma (`1.180,50`), or repeated (`1.180.500`). */
const DOT_GROUPED = /^-?\d{1,3}(?:(?:\.\d{3})+,\d{1,2}|(?:\.\d{3}){2,})$/;

/**
 * The total a search means, as a `numeric(12,2)` literal, or null when it isn't an amount. Reads all that
 * `parseAmount` does, plus a leading `Rs` or `NPR` and grouping dots. Kept apart because an edit saves
 * what `parseAmount` reads. `1.180` could be 1.18 or 1180, so it is neither.
 */
export function searchAmount(q: string): string | null {
  const text = asciiDigits(q)
    .replace(/[\s\p{Sc}]/gu, "")
    .replace(/^(-?)(?:Rs\.?|NPR)(?=[-\d])/i, "$1");
  const parsed = parseAmount(
    DOT_GROUPED.test(text) ? text.replaceAll(".", "").replace(",", ".") : text,
  );
  return "value" in parsed ? parsed.value : null;
}
