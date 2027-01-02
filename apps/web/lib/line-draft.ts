import type { ReceiptWithItems } from "@receipt-ocr/core";
import {
  MAX_RECEIPT_ITEMS,
  parseAmount,
  parseQuantity,
  parseReceiptItem,
  type ReceiptItemEdit,
} from "@receipt-ocr/core/receipt-fields";
import { lineNeedsCheck, minorUnitDigits } from "@receipt-ocr/core/review-reasons";
import { formatAmount } from "@/lib/format";

type StoredLine = ReceiptWithItems["items"][number];

export const LINE_FIELDS = ["name", "quantity", "unitPrice", "totalPrice"] as const;
export type LineField = (typeof LINE_FIELDS)[number];

/** A line's fields, as typed. */
type Typed = Record<LineField, string>;

/** One line in the edit form. */
export type LineDraft = Typed & {
  key: string;
  /** The stored line and how it was shown; null for an added one. */
  loaded: { item: StoredLine; typed: Typed } | null;
  /** Taken out on save; its place offers Undo until then. */
  removed: boolean;
  /** Nobody typed or printed an amount, so it follows quantity × unit price. */
  autoAmount: boolean;
  /** The fields to show a problem for: the ones that were left. */
  left: ReadonlySet<LineField>;
};

/** The numbers of a line to show; null for one that is missing or can't be read. */
export type LineValues = {
  name: string;
  quantity: number | null;
  unitPrice: string | null;
  totalPrice: string | null;
};

const NONE: ReadonlySet<LineField> = new Set();

/**
 * A stored amount as it goes in an input: with both decimals, which a line's amounts lose when they are read with their
 * receipt (as JSON), and with none when the currency has none.
 */
export function typedAmount(value: string | null, currency: string | null): string {
  if (value === null) return "";
  const amount = Number(value);
  return minorUnitDigits(currency) === 0 && Number.isInteger(amount)
    ? String(amount)
    : amount.toFixed(2);
}

const oneLine = (name: string) => name.replace(/\s+/g, " ").trim();

export function linesFrom(receipt: Pick<ReceiptWithItems, "items" | "currency">): LineDraft[] {
  return receipt.items.map((item) => {
    const typed = {
      name: oneLine(item.name),
      quantity: String(item.quantity),
      unitPrice: typedAmount(item.unitPrice, receipt.currency),
      totalPrice: typedAmount(item.totalPrice, receipt.currency),
    };
    return {
      key: item.id,
      ...typed,
      loaded: { item, typed },
      removed: false,
      autoAmount: typed.totalPrice === "",
      left: NONE,
    };
  });
}

export const newLine = (key: string): LineDraft => ({
  key,
  name: "",
  quantity: "1",
  unitPrice: "",
  totalPrice: "",
  loaded: null,
  removed: false,
  autoAmount: true,
  left: NONE,
});

/** An added line with nothing in it yet. It is never saved, and goes when it is closed. */
export const isBlank = (line: LineDraft) =>
  !line.loaded && ![line.name, line.unitPrice, line.totalPrice].some((text) => text.trim());

/** The lines a save would leave. */
export const keptLines = (lines: readonly LineDraft[]) =>
  lines.filter((line) => !line.removed && !isBlank(line));

export const canAddLine = (lines: readonly LineDraft[]) =>
  keptLines(lines).length < MAX_RECEIPT_ITEMS;

function amountOf(text: string): string | null {
  const parsed = parseAmount(text);
  return "value" in parsed ? parsed.value : null;
}

export function valuesOf(line: LineDraft): LineValues {
  const quantity = parseQuantity(line.quantity);
  return {
    name: line.name.trim(),
    quantity: "value" in quantity ? quantity.value : null,
    unitPrice: amountOf(line.unitPrice),
    totalPrice: amountOf(line.totalPrice),
  };
}

/** Whether a field reads differently from what was loaded: `345` typed over `345.00` doesn't. */
export function fieldChanged({ loaded, ...line }: LineDraft, field: LineField): boolean {
  if (!loaded || line[field] === loaded.typed[field]) return false;
  const [now, then] = [line[field], loaded.typed[field]];
  if (field === "name") return oneLine(now) !== then;
  const read = (text: string) =>
    JSON.stringify((field === "quantity" ? parseQuantity : parseAmount)(text));
  return read(now) !== read(then);
}

export const isChanged = (line: LineDraft) =>
  LINE_FIELDS.some((field) => fieldChanged(line, field));

export const linesChanged = (lines: readonly LineDraft[]) =>
  lines.some((line) =>
    line.loaded ? line.removed || isChanged(line) : !line.removed && !isBlank(line),
  );

/** The line as a save sends it. What wasn't changed goes back as it was loaded, a name's line breaks included. */
function toSend(line: LineDraft): Record<LineField, string | number | null> & { id?: string } {
  const stored = line.loaded?.item;
  const pick = (field: LineField) =>
    stored && !fieldChanged(line, field) ? stored[field] : line[field];
  return {
    ...(stored ? { id: stored.id } : {}),
    name: pick("name"),
    quantity: pick("quantity"),
    unitPrice: pick("unitPrice"),
    totalPrice: pick("totalPrice"),
  };
}

/** `items` for the save: every line, because the list replaces the stored one. */
export const linesToSend = (lines: readonly LineDraft[]) => keptLines(lines).map(toSend);

/** What the server would refuse in a line, in its words, in the fields' order. */
export function lineProblems(line: LineDraft): Partial<Record<LineField, string>> {
  if (line.removed || isBlank(line)) return {};
  const parsed:
    { value: Omit<ReceiptItemEdit, "id"> } | { errors: Partial<Record<LineField, string>> } =
    parseReceiptItem(toSend(line));
  return "errors" in parsed ? parsed.errors : {};
}

/** The problems to show: those of the fields that were left. */
export function shownProblems(line: LineDraft): { field: LineField; message: string }[] {
  const problems = lineProblems(line);
  return LINE_FIELDS.flatMap((field) => {
    const message = line.left.has(field) ? problems[field] : undefined;
    return message ? [{ field, message }] : [];
  });
}

const problemFields = (line: LineDraft) => Object.keys(lineProblems(line)) as LineField[];

/** Typing in a field. A name is one line of text, and an amount nobody gave is worked out. */
export function typeInLine(
  line: LineDraft,
  field: LineField,
  text: string,
  currency: string | null,
): LineDraft {
  const next = { ...line, [field]: field === "name" ? text.replace(/\s*\n\s*/g, " ") : text };
  if (field === "totalPrice") next.autoAmount = text === "";
  if ((field === "quantity" || field === "unitPrice") && next.autoAmount) {
    next.totalPrice = typedAmount(productOf(valuesOf(next), currency), currency);
  }
  return next;
}

/** Folds an open line back into the list: an added one left empty goes, and any other shows its problems. */
export const foldLine = (lines: readonly LineDraft[], key: string): LineDraft[] =>
  lines.flatMap((line) => {
    if (line.key !== key) return [line];
    return isBlank(line) ? [] : [{ ...line, left: new Set(problemFields(line)) }];
  });

/** Shows every problem, for a save that was refused. */
export const showProblems = (lines: readonly LineDraft[]): LineDraft[] =>
  lines.map((line) => ({ ...line, left: new Set(problemFields(line)) }));

/** The line as it was loaded. */
export const revertLine = (line: LineDraft): LineDraft =>
  line.loaded
    ? { ...line, ...line.loaded.typed, autoAmount: line.loaded.typed.totalPrice === "", left: NONE }
    : line;

/** Quantity × unit price, rounded to what the currency prints; null when either is missing. */
function productOf({ quantity, unitPrice }: LineValues, currency: string | null): string | null {
  if (quantity === null || unitPrice === null) return null;
  // In whole numbers (a quantity has 3 decimals, a price 2), so 1.005 × 100 doesn't come out a cent short.
  const cents = (Math.round(quantity * 1000) * Math.round(Number(unitPrice) * 100)) / 1000;
  const unit = 10 ** Math.max(0, 2 - minorUnitDigits(currency));
  return ((Math.round(cents / unit) * unit) / 100).toFixed(2);
}

/** The amount a line's quantity and unit price give, when the one it has disagrees by more than rounding. */
export function suggestedAmount(values: LineValues, currency: string | null): string | null {
  const { quantity, unitPrice, totalPrice } = values;
  if (quantity === null || unitPrice === null || totalPrice === null) return null;
  return lineNeedsCheck({ quantity, unitPrice, totalPrice }, currency)
    ? productOf(values, currency)
    : null;
}

/** An amount without its symbol, with a real minus sign. */
export const plainAmount = (value: string, currency: string | null) =>
  (minorUnitDigits(currency) === 0
    ? (formatAmount(value) ?? value).replace(/\.00$/, "")
    : (formatAmount(value) ?? value)
  ).replace("-", "−");

/** What was done to a line; `was` is the amount it had, when that changed. */
export function lineNote(
  line: LineDraft,
  currency: string | null,
): { text: string; was: string | null } | null {
  if (!line.loaded) return { text: "Added", was: null };
  if (!isChanged(line)) return null;
  if (!fieldChanged(line, "totalPrice")) return { text: "Edited", was: null };
  const { totalPrice } = line.loaded.item;
  const was = totalPrice === null ? null : plainAmount(totalPrice, currency);
  return { text: `Edited, was ${was ?? "empty"}`, was };
}

/** "2 × 345.00", or "× 2" without a unit price; empty when it says no more than the amount does. */
export function calculation(
  { quantity, unitPrice, totalPrice }: LineValues,
  currency: string | null,
): string {
  if (quantity === null) return "";
  if (unitPrice === null) return quantity === 1 ? "" : `× ${quantity}`;
  if (quantity === 1 && Number(unitPrice) === Number(totalPrice)) return "";
  return `${quantity} × ${plainAmount(unitPrice, currency)}`;
}

/** "2 × 345.00 is 690.00, not 790.00." when a line's numbers disagree, else null. */
export function lineMark(values: LineValues, currency: string | null): string | null {
  const suggested = suggestedAmount(values, currency);
  return suggested === null || values.totalPrice === null
    ? null
    : `${calculation(values, currency)} is ${plainAmount(suggested, currency)}, not ${plainAmount(values.totalPrice, currency)}.`;
}
