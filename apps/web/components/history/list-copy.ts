import type { ReceiptGroupRef } from "@receipt-ocr/core/group-rules";
import { formatReceiptDate } from "@/lib/format";
import type { HistoryFilters } from "@/lib/receipts";
import { isFiltered } from "./history-href";
import { SORT_OPTIONS, sortValue, type ListSort } from "./list-view";
import { receiptCount } from "./selection";

/**
 * The line under the title. `order` names a sort other than the default, which below lg shows
 * nowhere else. Null for an empty list with nothing filtered: the empty state says that itself.
 */
export function countLine(total: number, filtered: boolean, sort?: ListSort) {
  if (total === 0) {
    return filtered ? { count: "No matching receipts", workspace: false, order: null } : null;
  }
  const label = sort && SORT_OPTIONS.find((o) => sortValue(o.sort) === sortValue(sort))?.label;
  return {
    count: filtered
      ? `${total.toLocaleString("en")} matching ${total === 1 ? "receipt" : "receipts"}`
      : receiptCount(total),
    workspace: !filtered,
    // "Total, highest first" reads as "total highest first" mid-sentence.
    order: label ? label.charAt(0).toLowerCase() + label.slice(1).replace(",", "") : null,
  };
}

/** What an empty list says when a search or filter left nothing. */
export function noMatch(filters: HistoryFilters) {
  const others = isFiltered({ ...filters, q: undefined });
  const searched = filters.q ? `“${filters.q}”` : null;
  return {
    title: searched
      ? `No receipts match ${searched}${others ? " with these filters" : ""}`
      : "No receipts match these filters",
    description: searched
      ? "Search looks at the merchant, exact total, bill number, group and file name."
      : "Try a different status, category, group or date range.",
    clear: searched && !others ? "Clear search" : "Clear filters",
  };
}

export type ActiveFilter = {
  key: string;
  label: string;
  /** The query parameter that set it; `value` picks one of several. */
  param: "category" | "from" | "to" | "group";
  value?: string;
};

/**
 * The chips below lg for the category, dates and groups set in the filter sheet. Search and
 * status have their own controls on screen, and a sort is named in the count line.
 */
export function activeFilters(
  filters: HistoryFilters,
  groups: ReceiptGroupRef[] | null,
): ActiveFilter[] {
  const active: ActiveFilter[] = [];
  const { category, from, to } = filters;
  if (category) active.push({ key: "category", label: category, param: "category" });
  if (from) {
    active.push({ key: "from", label: `From ${formatReceiptDate(from, null)}`, param: "from" });
  }
  if (to) active.push({ key: "to", label: `To ${formatReceiptDate(to, null)}`, param: "to" });
  for (const id of filters.groups ?? []) {
    active.push({
      key: `group-${id}`,
      label: groups?.find((group) => group.id === id)?.name ?? "Group",
      param: "group",
      value: id,
    });
  }
  return active;
}

export function removeFilter(params: URLSearchParams, { param, value }: ActiveFilter) {
  if (value === undefined) return params.delete(param);
  const kept = params.getAll(param).filter((other) => other !== value);
  params.delete(param);
  for (const other of kept) params.append(param, other);
}
