import { cn } from "@receipt-ocr/ui/lib/utils";
import type { TotalsView } from "@/lib/receipt-checks";

/** What the other amounts add up to, and how far the total is from it. */
export function TotalsRows({
  totals,
  className,
  ...props
}: React.ComponentProps<"div"> & { totals: TotalsView }) {
  return (
    <div className={cn("text-sm", className)} {...props}>
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5">
        <dt className="text-muted-foreground">{totals.sumLabel}</dt>
        <dd className="text-right font-mono tabular-nums">{totals.sum}</dd>
        <dt className="text-muted-foreground">{totals.gapLabel}</dt>
        <dd className="text-right font-mono font-semibold tabular-nums">{totals.gap}</dd>
      </dl>
      {totals.note ? <p className="mt-2 text-xs text-muted-foreground">{totals.note}</p> : null}
    </div>
  );
}
