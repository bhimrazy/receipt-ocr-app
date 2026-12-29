import { apiRequest, OFFLINE_MESSAGE, type ApiResult } from "@/lib/api-request";
import type { HistoryFilters } from "@/lib/receipts";
import { exportHref, filterQuery } from "./history-href";
import type { ListSort, ListView } from "./list-view";
import type { Selection } from "./selection";

export type DeleteResult = { deleted: number; skipped: number; notFound: number };

/**
 * Deletes the selection; "all that match" sends the filters and the count the person confirmed.
 * Every request names the workspace the selection was made in.
 */
export const deleteRequest = (organizationId: string, target: Selection, filters: HistoryFilters) =>
  apiRequest<DeleteResult>(
    "/api/receipts/delete",
    "POST",
    target.kind === "all"
      ? { organizationId, filter: filterQuery(filters), expected: target.total }
      : { organizationId, ids: [...target.ids] },
  );

/** The ids "all that match" stands for, up to the server's limit. */
export function matchingIdsRequest(organizationId: string, filters: HistoryFilters) {
  const query = filterQuery(filters);
  const org = new URLSearchParams({ org: organizationId });
  return apiRequest<{ ids: string[]; truncated: boolean }>(
    `/api/receipts/ids?${org}${query ? `&${query}` : ""}`,
    "GET",
  );
}

export type ExportResult = { rows: number; failedLeftOut: number; truncated: boolean };

/** Fetches a CSV from the export route and saves it through a temporary link; nothing is saved when it has no rows. */
async function saveExport(url: string, init?: RequestInit): Promise<ApiResult<ExportResult>> {
  let res: Response;
  let file: Blob;
  try {
    res = await fetch(url, init);
    file = await res.blob();
  } catch {
    return { ok: false, error: OFFLINE_MESSAGE };
  }
  if (!res.ok) {
    const json = await file
      .text()
      .then(JSON.parse)
      .catch(() => null);
    return {
      ok: false,
      error: (json as { error?: string } | null)?.error ?? "Try again in a minute.",
    };
  }
  const data = {
    rows: Number(res.headers.get("x-export-rows")),
    failedLeftOut: Number(res.headers.get("x-export-failed-left-out")),
    truncated: res.headers.has("x-export-truncated"),
  };
  if (data.rows > 0) {
    const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = name ?? "receipts.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }
  return { ok: true, data };
}

/** Saves the CSV of every receipt matching the filters. `organizationId` ties it to a selection's workspace. */
export function exportMatching(filters: HistoryFilters, view: ListView, organizationId?: string) {
  const href = exportHref(filters, view);
  if (!organizationId) return saveExport(href);
  const org = new URLSearchParams({ org: organizationId });
  return saveExport(`${href}${href.includes("?") ? "&" : "?"}${org}`);
}

/** Saves the CSV of the selected receipts; failed scans only when the list is filtered to them. */
export const exportSelected = (
  organizationId: string,
  ids: readonly string[],
  sort: ListSort | undefined,
  filters: HistoryFilters,
) =>
  saveExport("/api/receipts/export", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      organizationId,
      ids,
      ...(sort ? { sort } : {}),
      ...(filters.status === "failed" ? { includeFailed: true } : {}),
    }),
  });
