"use client";

import { RECEIPT_CATEGORIES } from "@receipt-ocr/ai/categories";
import type { ReceiptGroup } from "@receipt-ocr/core/group-rules";
import { Button, buttonVariants } from "@receipt-ocr/ui/components/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@receipt-ocr/ui/components/drawer";
import { Field, FieldLabel } from "@receipt-ocr/ui/components/field";
import { Input } from "@receipt-ocr/ui/components/input";
import { Label } from "@receipt-ocr/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@receipt-ocr/ui/components/select";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Search, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { GroupFilter } from "@/components/groups/group-filter";
import { isFiltered } from "@/components/history/history-href";
import { activeFilters, type ActiveFilter } from "@/components/history/list-copy";
import { SORT_OPTIONS, sortValue, viewFromParams } from "@/components/history/list-view";
import { REVIEW_LABELS, STATUS_LABELS } from "@/lib/receipt-labels";
import type { HistoryFilters } from "@/lib/receipts";

const STATUS_CHIPS = [
  { value: undefined, label: "All" },
  { value: "needs-review", label: REVIEW_LABELS["needs-review"] },
  { value: "not-reviewed", label: REVIEW_LABELS["not-reviewed"] },
  { value: "reviewed", label: REVIEW_LABELS.reviewed },
  { value: "duplicate", label: "Possible duplicate" },
  { value: "failed", label: STATUS_LABELS.failed },
  { value: "processing", label: STATUS_LABELS.processing },
] as const;

const SORT_ITEMS = SORT_OPTIONS.map((option) => ({
  value: sortValue(option.sort),
  label: option.label,
}));

const CATEGORY_ITEMS = [
  { value: null, label: "All categories" },
  ...RECEIPT_CATEGORIES.map((category) => ({
    value: category as string,
    label: category as string,
  })),
];

/**
 * Search box, status chips and the other filters; every change updates the URL. From lg the
 * category, dates and sort are on the page; below it they're in a sheet, with chips for what's set.
 */
export function HistoryToolbar({
  filters,
  groups,
}: {
  filters: HistoryFilters;
  /** For the sheet; null when they couldn't be read. */
  groups: ReceiptGroup[] | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState(filters.q ?? "");
  // Keep the box in step with the URL (back/forward, Clear links): adjust state during render
  // rather than in an effect.
  const [syncedQ, setSyncedQ] = useState(filters.q);
  if (syncedQ !== filters.q) {
    setSyncedQ(filters.q);
    setQuery(filters.q ?? "");
  }
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sheetButton = useRef<HTMLButtonElement>(null);
  const chips = useRef<HTMLDivElement>(null);

  const filtered = isFiltered(filters);
  const sort = sortValue(viewFromParams(searchParams).sort);
  const active = activeFilters(filters, groups);

  // The chosen status can sit past the edge of the scrolling row, e.g. after opening a link.
  useEffect(() => {
    const row = chips.current;
    const chip = row?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!row || !chip) return;
    // Clear of the fade on the right edge.
    const hidden = chip.offsetLeft + chip.offsetWidth - row.clientWidth + 32;
    if (hidden > row.scrollLeft || chip.offsetLeft < row.scrollLeft) row.scrollLeft = hidden;
  }, [filters.status]);

  function applySort(value: string) {
    const [by, dir] = value.split(":");
    const isDefault = value === sortValue(undefined);
    apply({ sort: isDefault ? undefined : by, dir: isDefault ? undefined : dir });
  }

  function apply(patch: Record<string, string | undefined>, groupIds?: string[]) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    if (groupIds) {
      params.delete("group");
      for (const id of groupIds) params.append("group", id);
    }
    params.delete("page");
    const qs = params.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  function removeFilter({ remove }: ActiveFilter) {
    const { groups: groupIds, ...rest } = remove;
    apply(rest as Record<string, string | undefined>, groupIds);
    // The chip is about to go; keep focus in the toolbar.
    sheetButton.current?.focus();
  }

  // Debounced search so typing doesn't fire a request per keystroke.
  useEffect(() => {
    if (query.trim() === (filters.q ?? "")) return;
    // Build from the URL at fire time, and skip if the search changed meanwhile (e.g. a Clear link).
    const scheduledQ = new URLSearchParams(window.location.search).get("q");
    searchTimer.current = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("q") !== scheduledQ) return;
      const q = query.trim();
      if (q) params.set("q", q);
      else params.delete("q");
      params.delete("page");
      const qs = params.toString();
      startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
    }, 350);
    return () => clearTimeout(searchTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  function clearFilters() {
    clearTimeout(searchTimer.current);
    setQuery("");
  }

  const clearLink = (className?: string) =>
    filtered ? (
      <Link
        className={cn(buttonVariants({ variant: "ghost" }), className)}
        href={pathname}
        onClick={clearFilters}
        scroll={false}
      >
        <X aria-hidden="true" />
        Clear filters
      </Link>
    ) : null;

  const fields = <FilterFields apply={apply} applySort={applySort} filters={filters} sort={sort} />;

  return (
    <div aria-busy={pending} className="mb-4 flex flex-col gap-3 lg:mb-5" role="search">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative lg:w-80">
          <Label className="sr-only" htmlFor="history-search">
            Search receipts
          </Label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            className="pl-9 max-lg:h-11"
            id="history-search"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Merchant, exact total, bill no., group"
            type="search"
            value={query}
          />
        </div>
        {/* Below lg the filter sheet's button leads the status chips, so search keeps the full width. */}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Drawer>
            <DrawerTrigger
              render={
                <Button className="h-11 shrink-0 lg:hidden" ref={sheetButton} variant="outline" />
              }
            >
              <SlidersHorizontal aria-hidden="true" />
              <span>
                Filter<span className="sr-only"> and sort</span>
              </span>
              {active.length > 0 ? (
                <>
                  <span aria-hidden="true" className="font-mono text-primary tabular-nums">
                    {active.length}
                  </span>
                  <span className="sr-only">, {active.length} set</span>
                </>
              ) : null}
            </DrawerTrigger>
            <DrawerContent>
              <DrawerHeader>
                <DrawerTitle>Filter and sort</DrawerTitle>
              </DrawerHeader>
              <div className="flex flex-col gap-4 px-5">
                <div className="grid grid-cols-2 gap-3">{fields}</div>
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-medium text-muted-foreground">Groups</p>
                  {groups ? (
                    <GroupFilter groups={groups} selectedIds={filters.groups ?? []} stacked />
                  ) : (
                    <p className="text-sm text-muted-foreground">Couldn&apos;t load your groups.</p>
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  {clearLink("mr-auto")}
                  <DrawerClose render={<Button />}>Done</DrawerClose>
                </div>
              </div>
            </DrawerContent>
          </Drawer>
          <div
            aria-label="Status"
            className="scroll-fade-x relative flex min-w-0 flex-1 gap-2 overflow-x-auto"
            ref={chips}
            role="group"
          >
            {STATUS_CHIPS.map((chip) => {
              const on = filters.status === chip.value;
              return (
                <button
                  aria-pressed={on}
                  className={cn(
                    buttonVariants({ size: "sm", variant: on ? "secondary" : "ghost" }),
                    "max-lg:h-11",
                    on && "border-primary/40 text-primary",
                  )}
                  key={chip.label}
                  onClick={() => apply({ status: chip.value })}
                  type="button"
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {active.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 lg:hidden">
          <ul aria-label="Active filters" className="contents">
            {active.map((item) => (
              <li className="max-w-full" key={item.key}>
                <button
                  className={cn(
                    buttonVariants({ size: "sm", variant: "secondary" }),
                    "max-w-full max-lg:h-11",
                  )}
                  onClick={() => removeFilter(item)}
                  type="button"
                >
                  <span className="sr-only">Remove filter: </span>
                  <span className="truncate">{item.label}</span>
                  <X aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          {clearLink("text-xs max-lg:h-11")}
        </div>
      ) : null}
      <div className="hidden flex-wrap items-end gap-3 lg:flex">
        {fields}
        {clearLink()}
      </div>
    </div>
  );
}

/** Sort, category and receipt-date range: a two-column grid in the sheet, one row on the page. */
function FilterFields({
  filters,
  sort,
  apply,
  applySort,
}: {
  filters: HistoryFilters;
  sort: string;
  apply: (patch: Record<string, string | undefined>) => void;
  applySort: (value: string) => void;
}) {
  // Rendered twice (page and sheet), so the ids can't be fixed.
  const id = useId();
  return (
    <>
      <Field className="col-span-2 lg:order-last lg:w-56 xl:ml-auto">
        <FieldLabel className="text-xs text-muted-foreground" htmlFor={`${id}sort`}>
          Sort
        </FieldLabel>
        <Select
          items={SORT_ITEMS}
          onValueChange={(value) => applySort(value as string)}
          value={sort}
        >
          <SelectTrigger className="w-full" id={`${id}sort`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {SORT_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="col-span-2 lg:w-52">
        <FieldLabel className="text-xs text-muted-foreground" htmlFor={`${id}category`}>
          Category
        </FieldLabel>
        <Select
          items={CATEGORY_ITEMS}
          onValueChange={(value) => apply({ category: (value as string | null) ?? undefined })}
          value={filters.category ?? null}
        >
          <SelectTrigger className="w-full" id={`${id}category`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {CATEGORY_ITEMS.map((item) => (
              <SelectItem key={item.label} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="min-w-0 lg:w-40">
        <FieldLabel className="text-xs text-muted-foreground" htmlFor={`${id}from`}>
          Receipt date from
        </FieldLabel>
        <Input
          id={`${id}from`}
          max={filters.to}
          onChange={(event) => apply({ from: event.target.value || undefined })}
          type="date"
          value={filters.from ?? ""}
        />
      </Field>
      <Field className="min-w-0 lg:w-40">
        <FieldLabel className="text-xs text-muted-foreground" htmlFor={`${id}to`}>
          Receipt date to
        </FieldLabel>
        <Input
          id={`${id}to`}
          min={filters.from}
          onChange={(event) => apply({ to: event.target.value || undefined })}
          type="date"
          value={filters.to ?? ""}
        />
      </Field>
    </>
  );
}
