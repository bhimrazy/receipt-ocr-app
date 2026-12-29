import type { ReceiptGroupRef } from "@receipt-ocr/core/group-rules";
import { formatReceiptDate } from "@/lib/format";
import type { HistoryFilters } from "@/lib/receipts";
import { isFiltered } from "./history-href";
import { receiptCount } from "./selection";

/** The line under the title. Null when nothing matches: the empty state says that itself. */
export function countLine(total: number, filtered: boolean): string | null {
  if (total === 0) return null;
  if (!filtered) return `${receiptCount(total)} in this workspace`;
  return `${total.toLocaleString("en")} matching ${total === 1 ? "receipt" : "receipts"}`;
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

export type ActiveFilter = { key: string; label: string; remove: Partial<HistoryFilters> };

/**
 * The filters a phone or tablet can't otherwise see: everything set from the filter sheet.
 * Search and status have their own controls on screen.
 */
export function activeFilters(
  filters: HistoryFilters,
  groups: ReceiptGroupRef[] | null,
): ActiveFilter[] {
  const active: ActiveFilter[] = [];
  const { category, from, to } = filters;
  if (category) active.push({ key: "category", label: category, remove: { category: undefined } });
  if (from) {
    active.push({
      key: "from",
      label: `From ${formatReceiptDate(from, null)}`,
      remove: { from: undefined },
    });
  }
  if (to) {
    active.push({
      key: "to",
      label: `To ${formatReceiptDate(to, null)}`,
      remove: { to: undefined },
    });
  }
  const selected = filters.groups ?? [];
  for (const id of selected) {
    active.push({
      key: `group-${id}`,
      label: groups?.find((group) => group.id === id)?.name ?? "Group",
      remove: { groups: selected.filter((other) => other !== id) },
    });
  }
  return active;
}
