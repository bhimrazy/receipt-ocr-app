import { notify, TOAST_TIMEOUT } from "@receipt-ocr/ui/components/toast";
import type { ApiResult } from "@/lib/api-request";
import type { ExportResult } from "./api";
import { receiptCount, sentence } from "./selection";

/**
 * Whether Excel here probably splits a CSV on `;`, as it does where the comma is the decimal mark,
 * and so opens our file in one column. The browser's language is the nearest thing a page can read
 * to the computer's region setting.
 */
export function splitsOnSemicolon(language: string): boolean {
  const decimal = new Intl.NumberFormat(language)
    .formatToParts(1.5)
    .find((part) => part.type === "decimal");
  return decimal?.value === ",";
}

export type ExportNotice = {
  kind: "success" | "warning";
  title: string;
  description: string | undefined;
};

/** What to say about a finished export: the rows in the file, and what isn't in it. */
export function exportNotice(result: ExportResult, language: string): ExportNotice {
  const { rows, failedLeftOut, truncated } = result;
  const leftOut =
    failedLeftOut > 0 &&
    `${receiptCount(failedLeftOut)} left out: ${failedLeftOut === 1 ? "it couldn't be scanned, so it has" : "they couldn't be scanned, so they have"} no data`;
  if (rows === 0) {
    return {
      kind: "warning",
      title: "Nothing to export",
      description: sentence([leftOut || "There are no receipts in this list"]),
    };
  }
  return {
    kind: truncated ? "warning" : "success",
    title: `Exported ${receiptCount(rows)}`,
    description: sentence([
      truncated && `Only the first ${receiptCount(rows)} that match are in the file`,
      leftOut,
      splitsOnSemicolon(language) &&
        "If Excel shows everything in one column, go to Data, From Text/CSV in Excel and choose the file",
    ]),
  };
}

export function notifyExport(result: ApiResult<ExportResult>) {
  if (!result.ok) {
    notify.error("Couldn't export the receipts", { description: result.error, id: "export-error" });
    return;
  }
  const { kind, title, description } = exportNotice(result.data, navigator.language);
  notify[kind](title, {
    description,
    ...(description ? { timeout: TOAST_TIMEOUT.long } : {}),
  });
}
