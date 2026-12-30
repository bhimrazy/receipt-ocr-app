import "server-only";
import { parseCategory } from "@receipt-ocr/ai/categories";
import {
  getReceiptWithImage,
  isIsoDay,
  MAX_BULK_DELETE,
  REVIEW_FILTERS,
  ReceiptRepo,
  type ReceiptCounts,
  type ReceiptExportRow,
  type ReceiptFilters,
  type ReceiptScope,
  type ReceiptSummary as CoreReceiptSummary,
  type ReceiptWithItems,
} from "@receipt-ocr/core";
import { Effect } from "effect";
import { cookies } from "next/headers";
import { cache } from "react";
import { z } from "zod";
import { DEFAULT_PAGE_SIZE, viewFromParams, type ListSort } from "@/components/history/list-view";
import { runtime } from "./runtime";
import { requireActiveScope } from "./session";
import { viewerTimeZone } from "./spend";
import { TIME_ZONE_COOKIE } from "./time-zone-cookie";

export type { ReceiptStatus } from "@receipt-ocr/core";
export { getUsageSummary, type UsageSummary } from "./quota";

export type ReceiptSummary = CoreReceiptSummary;

/** The History search and filters, as they appear in the URL and the toolbar. */
export type HistoryFilters = ReceiptFilters;

export type ReceiptListFilters = HistoryFilters & {
  page?: number;
  pageSize?: number;
  /** Newest upload first without one. */
  sort?: ListSort;
};

export type ReceiptSummaryPage = {
  rows: ReceiptSummary[];
  total: number;
  page: number;
  pageSize: number;
};

const MAX_PAGE_SIZE = 100;
/** Highest History page served: keeps OFFSET far inside Postgres' bigint for any `?page=`. */
export const MAX_PAGE = 1_000_000;

/** A 1-based page number from any requested one, within 1..MAX_PAGE. */
export function pageNumber(requested: number | undefined): number {
  const page = Math.trunc(requested ?? 1);
  return Number.isFinite(page) ? Math.min(MAX_PAGE, Math.max(1, page)) : 1;
}
const STATUSES = new Set<string>([
  "uploaded",
  "processing",
  "completed",
  "failed",
  ...REVIEW_FILTERS,
]);

/** The viewer's IANA zone from the time-zone cookie, UTC without one. */
export async function viewerZone() {
  return viewerTimeZone((await cookies()).get(TIME_ZONE_COOKIE)?.value);
}
/** Group filter from `?group=` (repeatable): valid ids only, at most MAX_GROUP_FILTERS. */
export const MAX_GROUP_FILTERS = 20;
const groupFilterSchema = z
  .array(z.string())
  .transform((ids) => [
    ...new Set(ids.filter((id) => z.uuid().safeParse(id).success).map((id) => id.toLowerCase())),
  ])
  .transform((ids) => ids.slice(0, MAX_GROUP_FILTERS));

/** Drops anything malformed, so URL params can be passed straight through. */
export function cleanFilters(input: ReceiptListFilters): ReceiptFilters {
  const q = input.q?.trim().slice(0, 100);
  return {
    q: q || undefined,
    // Old free-text values in a URL still find canonical rows.
    category: input.category ? (parseCategory(input.category) ?? input.category) : undefined,
    status: input.status && STATUSES.has(input.status) ? input.status : undefined,
    from: input.from && isIsoDay(input.from) ? input.from : undefined,
    to: input.to && isIsoDay(input.to) ? input.to : undefined,
    groups: cleanGroups(input.groups),
    ids: input.ids ? cleanIds(input.ids) : undefined,
    timeZone: input.timeZone ? viewerTimeZone(input.timeZone) : undefined,
  };
}

/** A selection's ids: UUIDs only, lower case, deduplicated. Empty stays empty (matches nothing). */
function cleanIds(ids: string[]) {
  return [
    ...new Set(ids.filter((id) => z.uuid().safeParse(id).success).map((id) => id.toLowerCase())),
  ];
}

function cleanGroups(input: string[] | undefined) {
  const parsed = groupFilterSchema.safeParse(input ?? []);
  return parsed.success && parsed.data.length > 0 ? parsed.data : undefined;
}

const FILTER_PARAMS = new Set(["q", "category", "status", "from", "to", "group"]);
const SINGLE_FILTERS = ["q", "category", "status", "from", "to"] as const;

/**
 * History's filters from a query string an action carries ("delete all that match"), or null
 * when it has a key that isn't a filter, a repeated single key, or a value `cleanFilters` would
 * drop: an action must never act on a wider list than the one the person saw.
 */
export function strictFiltersFromQuery(query: string): ReceiptFilters | null {
  const params = new URLSearchParams(query);
  for (const key of new Set(params.keys())) {
    if (!FILTER_PARAMS.has(key)) return null;
    if (key !== "group" && params.getAll(key).length > 1) return null;
  }
  const raw = filtersFromSearchParams(params);
  const clean = cleanFilters({ ...raw, ids: undefined });
  for (const key of SINGLE_FILTERS) if (raw[key] && !clean[key]) return null;
  const groups = new Set(raw.groups?.map((id) => id.toLowerCase()));
  if (groups.size !== (clean.groups?.length ?? 0)) return null;
  return clean;
}

/** Filters from URL search params (History page and the export route share these). */
export function filtersFromSearchParams(
  params: URLSearchParams | Record<string, string | string[] | undefined>,
): ReceiptListFilters {
  const get = (key: string) => {
    const value = params instanceof URLSearchParams ? params.get(key) : params[key];
    return (Array.isArray(value) ? value[0] : value) ?? undefined;
  };
  const page = Number.parseInt(get("page") ?? "", 10);
  const view = viewFromParams(params);
  const groups = params instanceof URLSearchParams ? params.getAll("group") : params.group;
  return {
    q: get("q"),
    category: get("category"),
    status: get("status") as ReceiptListFilters["status"],
    from: get("from"),
    to: get("to"),
    groups: groups === undefined ? undefined : Array.isArray(groups) ? groups : [groups],
    page: Number.isFinite(page) ? page : undefined,
    pageSize: view.size,
    sort: view.sort,
  };
}

/** Server-side search and filtering of the active workspace's receipts, one page at a time. */
export async function listReceiptSummaries(
  filters: ReceiptListFilters,
): Promise<ReceiptSummaryPage> {
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(filters.pageSize ?? DEFAULT_PAGE_SIZE)),
  );
  const page = pageNumber(filters.page);
  const clean = { ...cleanFilters(filters), timeZone: await viewerZone() };

  const scope = await requireActiveScope();
  const { rows, total } = await runtime.runPromise(
    Effect.flatMap(ReceiptRepo, (repo) =>
      repo.list(scope, clean, {
        limit: pageSize,
        offset: (page - 1) * pageSize,
        sort: filters.sort,
      }),
    ),
  );
  return { rows, total: total ?? 0, page, pageSize };
}

/** The newest `limit` receipts of the active workspace, without counting all of them. */
export async function listRecentReceipts(limit: number): Promise<ReceiptSummary[]> {
  const scope = await requireActiveScope();
  const { rows } = await runtime.runPromise(
    Effect.flatMap(ReceiptRepo, (repo) => repo.list(scope, {}, { limit, offset: 0, total: false })),
  );
  return rows;
}

export const MAX_EXPORT_ROWS = 5000;

/**
 * Rows for the CSV export: the same filters as History, up to MAX_EXPORT_ROWS, without failed
 * or unfinished scans unless a status filter or `includeUnread` asks for them.
 */
export const exportRows = (
  scope: { organizationId: string; userId: string },
  filters: ReceiptListFilters,
  includeUnread?: boolean,
) =>
  Effect.all([ReceiptRepo, Effect.promise(viewerZone)]).pipe(
    Effect.flatMap(([repo, timeZone]) =>
      repo.exportRows(
        scope,
        { ...cleanFilters(filters), timeZone },
        { limit: MAX_EXPORT_ROWS + 1, sort: filters.sort, includeUnread },
      ),
    ),
    Effect.map(
      ({ rows, leftOut }): { rows: ReceiptExportRow[]; truncated: boolean; leftOut: number } => ({
        rows: rows.slice(0, MAX_EXPORT_ROWS),
        truncated: rows.length > MAX_EXPORT_ROWS,
        leftOut,
      }),
    ),
  );

/**
 * Ids of every receipt matching History's filters, for acting on "all that match" where the
 * action takes ids. `truncated` when more than MAX_BULK_DELETE match.
 */
export const matchingReceiptIds = (scope: ReceiptScope, filters: ReceiptListFilters) =>
  Effect.all([ReceiptRepo, Effect.promise(viewerZone)]).pipe(
    Effect.flatMap(([repo, timeZone]) =>
      repo.matchingIds(
        scope,
        { ...cleanFilters(filters), ids: undefined, timeZone },
        MAX_BULK_DELETE + 1,
        filters.sort,
      ),
    ),
    Effect.map((ids) => ({
      ids: ids.slice(0, MAX_BULK_DELETE),
      truncated: ids.length > MAX_BULK_DELETE,
    })),
  );

/** Deduplicated per request: the receipt page and its title share one read. */
export const getReceiptForWorkspace = cache(
  async (id: string): Promise<ReceiptWithItems | null> => {
    const scope = await requireActiveScope();
    return runtime.runPromise(getReceiptWithImage({ receiptId: id, scope }));
  },
);

/** Counts across the whole workspace, deduplicated per request. */
export const getReceiptCounts = cache(async (): Promise<ReceiptCounts> => {
  const scope = await requireActiveScope();
  return runtime.runPromise(Effect.flatMap(ReceiptRepo, (repo) => repo.counts(scope)));
});

/** For a `409`: a selection was made in one workspace and the session has since moved to another. */
export const WORKSPACE_CHANGED =
  "You switched workspace since selecting these receipts. Reload the page and select them again.";
