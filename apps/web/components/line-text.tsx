import { cn } from "@receipt-ocr/ui/lib/utils";
import { Mark } from "@/components/receipt-mark";
import { formatReceiptMoney } from "@/lib/format";
import { calculation, type LineValues } from "@/lib/line-draft";

/** A row to check: tinted, with a bar at its edge. */
export const WARNING_ROW = "bg-warning/5 shadow-[inset_3px_0_0_var(--warning)]";

/** The row around `LineText`. `icon` leaves a column for one at the end. Needs an `@container` around the list. */
export const lineRowClass = (icon: boolean) =>
  cn(
    "grid min-h-11 w-full items-start gap-x-3 px-5 py-3 text-left text-sm",
    icon
      ? "grid-cols-[minmax(0,1fr)_auto_0.875rem] @min-[30rem]:grid-cols-[minmax(0,1fr)_auto_minmax(6.5rem,auto)_0.875rem]"
      : "grid-cols-[minmax(0,1fr)_auto] @min-[30rem]:grid-cols-[minmax(0,1fr)_auto_minmax(6.5rem,auto)]",
  );

/**
 * A line to read: its name, "2 × 345.00" when that adds something, and its amount, then what is wrong with it.
 * `data-field` is on the words themselves, for the form to tell which was pressed: their cells also hold empty space.
 */
export function LineText({
  values,
  currency,
  mark,
  children,
}: {
  values: LineValues;
  currency: string | null;
  mark?: string | null;
  /** More notes under the line. */
  children?: React.ReactNode;
}) {
  const sum = calculation(values, currency);
  return (
    <>
      <span className="col-start-1 row-start-1 wrap-anywhere">
        <span className={cn(!values.name && "text-muted-foreground")} data-field="name">
          {values.name || "No name"}
        </span>
      </span>
      {sum ? (
        <span className="col-start-1 font-mono text-xs leading-5 whitespace-nowrap text-muted-foreground tabular-nums @min-[30rem]:col-start-2 @min-[30rem]:row-start-1 @min-[30rem]:text-sm">
          <span data-field="quantity">{sum}</span>
        </span>
      ) : null}
      <span className="col-start-2 row-start-1 text-right font-mono whitespace-nowrap tabular-nums @min-[30rem]:col-start-3">
        {formatReceiptMoney(values.totalPrice, currency) ?? (
          <span className="font-sans text-muted-foreground">No amount</span>
        )}
      </span>
      {mark ? <Mark className="col-span-full">{mark}</Mark> : null}
      {children}
    </>
  );
}
