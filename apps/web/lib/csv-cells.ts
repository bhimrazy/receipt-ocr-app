// CSV quoting and file names with no imports, so a signed-out page can ship them to the browser
// without pulling in the app's export code. `lib/csv.ts` builds on these.

/** Starts every CSV we hand over: Excel on Windows reads a UTF-8 file as ANSI without it (`Bäckerei` breaks). */
export const CSV_BOM = "\uFEFF";

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * RFC 4180 quoting. Also guards against CSV injection: a cell starting with
 * =, +, -, or @ is executed as a formula by Excel and Sheets, and receipt
 * merchant names come from OCR of an untrusted image. Plain numbers are left
 * alone so refunds (-5.00) stay numeric.
 *
 * Excel in locales whose list separator is `;` splits on it and ignores our
 * quotes mid-line, so each `;`-separated segment is guarded the same way, and
 * line breaks become spaces: there a break inside a cell starts a new row.
 * Leading whitespace doesn't hide a trigger (an importer may trim it first), and
 * a line break turned into a space is whitespace like any other.
 */
export function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = String(value).replace(/\r\n|[\r\n]/g, " ");
  if (/^\s*[=+\-@]|^\t/.test(text) && !PLAIN_NUMBER.test(text)) text = `'${text}`;
  text = text.replace(/;([\s"]*)(?=[=+\-@\t])/g, ";$1'");
  if (/[",;]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function row(values: unknown[]): string {
  return values.map(cell).join(",");
}

/** Safe, descriptive download filename. */
export function csvFilename(prefix: string, label?: string | null): string {
  const slug = (label ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const date = new Date().toISOString().slice(0, 10);
  return [prefix, slug, date].filter(Boolean).join("-") + ".csv";
}
