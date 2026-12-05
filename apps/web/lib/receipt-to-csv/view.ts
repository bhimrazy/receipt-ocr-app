import type { PageResult, Unsupported } from "@receipt-ocr/ocr-local";
import type { ClientErrorKind } from "@/lib/ocr-local/client";
import type { CsvFields } from "./csv";
import { normaliseAmount } from "@receipt-ocr/vision";
import { datesIn } from "./date";
import type { DateGuess, FieldGuess, GuessLine, Guesses } from "./guess";

/**
 * What the signed-out receipt-to-CSV tool shows, worked out from a read. Pure and client-safe, so
 * the copy and rules are tested without a browser. No receipt text leaves these functions except
 * into the page itself.
 */

/** Every sign-up link on the page; `from` is recorded on `signed_up` as `entry`. */
export const SIGN_UP_HREF = "/sign-up?from=receipt-to-csv";

/** The bundled sample: a synthetic receipt we made (decision D1). */
export const SAMPLE = {
  src: "/receipt-to-csv/sample-receipt.png",
  alt: "Sample receipt from Blue Door Bistro",
} as const;

/** A line read below this mean confidence is marked "unsure" in the text and dashed on the photo. */
const UNSURE_CONF = 0.9;

export const isUnsure = (line: Pick<GuessLine, "conf">) => line.conf < UNSURE_CONF;

/**
 * The read as a whole was hard (initial rule, to be tuned on the bench): a low mean confidence,
 * few lines, or many detected boxes dropped under the recogniser's confidence floor.
 */
export function isLowConfidence(result: Pick<PageResult, "lines" | "boxes">): boolean {
  const { lines, boxes } = result;
  if (lines.length === 0) return false;
  const mean = lines.reduce((sum, line) => sum + line.conf, 0) / lines.length;
  const dropped = boxes > 0 ? (boxes - lines.length) / boxes : 0;
  return mean < 0.92 || lines.length < 8 || dropped > 0.3;
}

const FIELD_NAMES = { merchant: "merchant", date: "date", total: "total", tax: "tax" } as const;
type FieldKey = keyof typeof FIELD_NAMES;
const FIELD_KEYS = Object.keys(FIELD_NAMES) as FieldKey[];

function list(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The live-region sentence for a finished read, naming only the fields that were found. */
export function resultSummary(lineCount: number, guesses: Guesses): string {
  const found = FIELD_KEYS.filter((key) => guesses[key] !== null).map((key) => FIELD_NAMES[key]);
  const read = `Read ${plural(lineCount, "line")}.`;
  return found.length === 0
    ? `${read} No fields could be guessed; type them in from the photo.`
    : `${read} Best guesses filled in for ${list(found)}.`;
}

/** "Read in 0.7 s on this device", measured from the read's start to its result. */
export function timingLine(ms: number): string {
  const seconds =
    ms < 9_950 ? (Math.max(ms, 100) / 1000).toFixed(1) : String(Math.round(ms / 1000));
  return `Read in ${seconds} s on this device`;
}

/** Whole percent of the first-visit download, 0 to 100. */
export function downloadPercent(loaded: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((100 * loaded) / total)));
}

/** The quarter crossed between two percents (25, 50, 75 or 100), for a sparse announcement. */
export function crossedQuarter(before: number, after: number): number | null {
  const quarter = Math.floor(after / 25) * 25;
  return quarter > 0 && quarter > before ? quarter : null;
}

/** The three ways a read can fail on this page, each with its own copy. */
export type ToolError = "download" | "image" | "read";

/**
 * Which copy a failure gets. Loading the reader can only fail on the download or its checksum,
 * except a heap that ran out; a read fails on the photo or on this device (memory, time, other).
 * `disposed` is the visitor's own Cancel: no error at all.
 */
export function toolError(phase: "load" | "read", kind: ClientErrorKind): ToolError | null {
  if (kind === "disposed") return null;
  if (phase === "load") return kind === "oom" ? "read" : "download";
  return kind === "image" ? "image" : "read";
}

export function errorCopy(error: ToolError, heic: boolean): { title: string; body: string } {
  switch (error) {
    case "download":
      return {
        title: "Couldn't download the reader",
        body: "Check your connection and try again. Nothing was uploaded.",
      };
    case "image":
      return {
        title: "Couldn't open this photo",
        body: heic ? "Try a JPG or PNG. HEIC photos open only in Safari." : "Try a JPG or PNG.",
      };
    case "read":
      return {
        title: "Couldn't read the photo on this device",
        body: "This device may be short of memory or busy. Close other tabs or apps and try again, or use a smaller photo.",
      };
  }
}

export function unsupportedLine(reason: Unsupported): string {
  switch (reason) {
    case "no-wasm":
    case "no-simd":
      return "It needs WebAssembly with SIMD, which this browser doesn't support. Try a recent Chrome, Edge, Firefox or Safari.";
    case "no-secure-context":
      return "It only runs on a secure (https) page.";
    default:
      return "It needs a newer browser. Try a recent Chrome, Edge, Firefox or Safari (16.4 or later).";
  }
}

/** The four boxes and the currency as first shown: the guesses, or empty where none was found. */
export function initialFields(guesses: Guesses): CsvFields {
  return {
    merchant: guesses.merchant?.value ?? "",
    date: guesses.date?.value ?? "",
    // A bare `$` names no single currency, but it is what the receipt prints.
    currency: guesses.currency ? (guesses.currency.code ?? guesses.currency.symbol) : "",
    total: guesses.total?.value ?? "",
    tax: guesses.tax?.value ?? "",
  };
}

/**
 * Where a guess came from, numbered from 1 as the text list shows it: the label's line and, for an
 * amount printed in its own box, that line too ("From lines 18 and 19: TOTAL $100.42").
 */
export function sourceOf(
  guess: Pick<FieldGuess<unknown>, "lineIndex" | "amountLineIndex"> | null,
  lines: readonly Pick<GuessLine, "text">[],
): { indexes: number[]; label: string; text: string } | null {
  if (!guess) return null;
  const indexes = [guess.lineIndex, guess.amountLineIndex]
    .filter((i): i is number => i !== undefined && lines[i] !== undefined)
    .filter((i, at, all) => all.indexOf(i) === at);
  if (indexes.length === 0) return null;
  const numbers = indexes.map((i) => i + 1);
  return {
    indexes,
    label:
      numbers.length === 1 ? `From line ${numbers[0]}` : `From lines ${list(numbers.map(String))}`,
    text: indexes.map((i) => lines[i]!.text).join(" "),
  };
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `2026-11-10` as `10 Nov 2026`: a form no reader can take for the other order. */
function spelledDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTH[month! - 1]} ${year}`;
}

/**
 * The note under a date whose day and month could swap, for the value now in the box, and the
 * other reading to offer as a one-tap swap. Null once the visitor types a date of their own.
 */
export function dateNote(
  guess: Pick<DateGuess, "value" | "alternative"> | null,
  current: string,
): { text: string; other: string; button: string } | null {
  if (!guess?.alternative) return null;
  const readings = [guess.value, guess.alternative];
  if (!readings.includes(current)) return null;
  const other = readings.find((reading) => reading !== current)!;
  return {
    text: `Filled in as ${spelledDate(current)}. It could also be ${spelledDate(other)}; check the photo.`,
    other,
    button: `Use ${spelledDate(other)}`,
  };
}

/** Symbols and codes the visitor may type around an amount; the CSV drops them. */
const AMOUNT_AFFIX = /^(?:[$€£¥₹]|[A-Za-z]{1,3}\.?)\s*|\s*(?:[$€£¥₹]|[A-Za-z]{1,3}\.?)$/g;

/** The error under an amount box on blur, or null. Empty is fine: the cell stays empty. */
export function amountError(typed: string): string | null {
  const body = typed
    .trim()
    .replace(/^[-−(]+|\)+$/g, "")
    .replace(AMOUNT_AFFIX, "");
  if (body === "") return typed.trim() === "" ? null : "Use a number, like 100.42";
  return normaliseAmount(body) === null ? "Use a number, like 100.42" : null;
}

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The error under the date box on blur, or null: an ISO day or a printed date both pass. */
export function dateError(typed: string, today: Date): string | null {
  const text = typed.trim();
  if (text === "") return null;
  const iso = ISO_DAY.exec(text);
  if (iso) {
    const at = new Date(Date.UTC(+iso[1]!, +iso[2]! - 1, +iso[3]!));
    if (at.toISOString().slice(0, 10) === text) return null;
  }
  return datesIn(text, today, false).length > 0 ? null : "Use a date like 2026-10-21";
}

/** "Copy text": the lines in reading order, exactly as read. */
export const copyText = (lines: readonly Pick<GuessLine, "text">[]) =>
  lines.map((line) => line.text).join("\n");

/** Above this many lines only the first `LONG_SHOWN` are listed until "Show all". */
const LONG_RECEIPT = 60;
const LONG_SHOWN = 40;

export const shownLineCount = (total: number, showAll: boolean) =>
  showAll || total <= LONG_RECEIPT ? total : LONG_SHOWN;

const HEIC = /\.(heic|heif)$/i;

/** HEIC opens only in Safari, so the "couldn't open" copy names it. */
export const isHeic = (file: Pick<File, "type" | "name">) =>
  /^image\/hei[cf]/i.test(file.type) || HEIC.test(file.name);

/**
 * Whether a picked or dropped file is worth decoding. Some pickers give HEIC an empty type, so the
 * extension counts too; a PDF or anything else stops here.
 */
export const isPhotoFile = (file: Pick<File, "type" | "name">) =>
  file.type.startsWith("image/") ||
  (file.type === "" && /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name));
