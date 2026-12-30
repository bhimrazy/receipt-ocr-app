import { RowsSkeleton } from "@/components/app-skeletons";
import { GroupFilter } from "@/components/groups/group-filter";
import { getWorkspaceGroups } from "@/lib/groups";
import { ExportLink } from "@/components/history/export-link";
import { isFiltered } from "@/components/history/history-href";
import { EmptyState, HistoryResults } from "@/components/history/history-results";
import { HistoryToolbar } from "@/components/history/history-toolbar";
import { countLine } from "@/components/history/list-copy";
import { ListNavigationProvider } from "@/components/history/list-navigation";
import { DEFAULT_PAGE_SIZE, type ListView } from "@/components/history/list-view";
import { PhoneListActions } from "@/components/history/receipts-actions";
import { SelectionProvider } from "@/components/history/selection-context";
import {
  PageHeader,
  PageHeaderActions,
  PageHeaderContent,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/page-header";
import { ListPoller } from "@/components/processing-poller";
import { SectionBoundary } from "@/components/section-error";
import { isInFlight } from "@/components/receipt-status";
import {
  cleanFilters,
  filtersFromSearchParams,
  getReceiptCounts,
  listReceiptSummaries,
  viewerZone,
  type HistoryFilters,
  type ReceiptListFilters,
} from "@/lib/receipts";
import { TimeZoneCookie } from "@/components/dashboard/time-zone-cookie";
import { requireActiveScope } from "@/lib/session";
import { isSharedWorkspace } from "@/lib/workspaces";
import { Skeleton } from "@receipt-ocr/ui/components/skeleton";
import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import { Suspense, cache } from "react";
import { logPageRender } from "@/lib/page-event";

export const metadata: Metadata = { title: "Receipts" };

// Keyed by a string so the header summary and the results share one query per request.
const loadPage = cache((key: string) =>
  listReceiptSummaries(JSON.parse(key) as ReceiptListFilters),
);

async function Summary({
  query,
  filtered,
  sort,
}: {
  query: string;
  filtered: boolean;
  sort: ListView["sort"];
}) {
  // Results reports a failed read, with a retry; the header just leaves the count out.
  const loaded = await loadPage(query).catch((error: unknown) => {
    unstable_rethrow(error);
    return null;
  });
  const line = loaded && countLine(loaded.total, filtered, sort);
  if (!line) return null;
  return (
    <>
      {line.count}
      {line.workspace ? (
        <span className={line.order ? "max-lg:hidden" : undefined}> in this workspace</span>
      ) : null}
      {line.order ? <span className="lg:hidden">, {line.order}</span> : null}
    </>
  );
}

async function Results({
  query,
  filters,
  view,
}: {
  query: string;
  filters: HistoryFilters;
  view: ListView;
}) {
  const scope = await requireActiveScope();
  const [{ rows, total, page }, counts, groups, shared, timeZone] = await Promise.all([
    loadPage(query),
    getReceiptCounts(),
    getWorkspaceGroups(),
    isSharedWorkspace(scope.organizationId),
    viewerZone(),
  ]);
  return (
    <>
      <TimeZoneCookie current={timeZone} />
      <ListPoller active={rows.some((receipt) => isInFlight(receipt.status))} counts={counts} />
      <HistoryResults
        filters={filters}
        groups={groups}
        page={page}
        receipts={rows}
        shared={shared}
        timeZone={timeZone}
        total={total}
        view={view}
        viewer={{ userId: scope.userId, role: scope.role }}
      />
    </>
  );
}

// The filter sheet lists groups too; the chip row's boundary reports a failed read.
async function Toolbar({ filters }: { filters: HistoryFilters }) {
  const groups = await getWorkspaceGroups().catch((error: unknown) => {
    unstable_rethrow(error);
    return null;
  });
  return <HistoryToolbar filters={filters} groups={groups} />;
}

// groups: the chip row under the toolbar, from lg
async function Groups({ filters }: { filters: HistoryFilters }) {
  return <GroupFilter groups={await getWorkspaceGroups()} selectedIds={filters.groups ?? []} />;
}

export default async function ReceiptsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  logPageRender("/app/receipts");
  const params = await searchParams;
  const { page: requested, pageSize, sort, ...raw } = filtersFromSearchParams(params);
  const filters = cleanFilters(raw);
  const view: ListView = { size: pageSize ?? DEFAULT_PAGE_SIZE, sort };
  const query = JSON.stringify({ ...filters, page: requested, pageSize: view.size, sort });
  const scope = await requireActiveScope();
  // A selection belongs to one workspace and one filtered list.
  const listKey = JSON.stringify([scope.organizationId, filters]);
  // Started here so it overlaps the count; whoever renders it reports a failure.
  loadPage(query).catch(() => {});
  // A failed count shows the full page, where the list reports the error and offers a retry.
  const counts = await getReceiptCounts().catch((error: unknown) => {
    unstable_rethrow(error);
    return null;
  });

  // Nothing to search, filter, select or export yet.
  if (counts?.total === 0) {
    return (
      <div className="mx-auto max-w-6xl">
        <PageHeader>
          <PageHeaderContent>
            <PageHeaderTitle>Receipts</PageHeaderTitle>
          </PageHeaderContent>
        </PageHeader>
        <EmptyState filters={{}} />
      </div>
    );
  }

  return (
    <SelectionProvider filterKey={listKey} organizationId={scope.organizationId}>
      <ListNavigationProvider>
        <div className="mx-auto max-w-6xl">
          {/* Tighter on phones, so receipts start high on the screen. */}
          <PageHeader className="max-md:mb-3">
            <PageHeaderContent>
              <PageHeaderTitle>Receipts</PageHeaderTitle>
              <PageHeaderDescription className="max-md:mt-1">
                {/* Always mounted, so a new count is announced and nothing below it moves. */}
                <div className="min-h-5" role="status">
                  <Suspense fallback={<Skeleton className="h-5 w-48" />}>
                    <Summary filtered={isFiltered(filters)} query={query} sort={view.sort} />
                  </Suspense>
                </div>
              </PageHeaderDescription>
            </PageHeaderContent>
            <PageHeaderActions className="max-md:hidden">
              <ExportLink filters={filters} view={view} />
            </PageHeaderActions>
          </PageHeader>
          <PhoneListActions filters={filters} view={view} />
          <Suspense fallback={<Skeleton className="h-11 w-full" />}>
            <Toolbar filters={filters} />
          </Suspense>
          <div className="max-lg:hidden">
            <SectionBoundary className="mb-5" label="Groups">
              <Suspense fallback={<Skeleton className="mb-5 h-9 w-full" />}>
                <Groups filters={filters} />
              </Suspense>
            </SectionBoundary>
          </div>
          {/* Not keyed on page or sort, so paging and sorting keep focus in the table. */}
          <SectionBoundary key={listKey} label="Receipts">
            <Suspense fallback={<RowsSkeleton />}>
              <Results filters={filters} query={query} view={view} />
            </Suspense>
          </SectionBoundary>
        </div>
      </ListNavigationProvider>
    </SelectionProvider>
  );
}
