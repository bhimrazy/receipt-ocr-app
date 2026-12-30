import { cn } from "@receipt-ocr/ui/lib/utils";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { ReceiptSummary } from "@/lib/receipts";
import { DuplicateBadge, ReviewStatus, StatusBadge, isInFlight } from "@/components/receipt-status";
import { RetryReceiptButton } from "@/components/retry-receipt-button";
import { formatReceiptDate, formatReceiptMoney } from "@/lib/format";
import { shortReason } from "@/lib/receipt-checks";
import { reviewState } from "@/lib/receipt-labels";
import { canEditReceipt } from "@/lib/receipt-permissions";

/** What a row is called: the merchant once read, the uploaded file name until then. */
export function receiptTitle(receipt: Pick<ReceiptSummary, "status" | "merchant" | "fileName">) {
  if (receipt.status === "completed") {
    return { text: receipt.merchant ?? "Merchant not found", isFile: false };
  }
  return { text: receipt.fileName ?? "Uploaded photo", isFile: true };
}

/**
 * A completed receipt's review state (Needs review, Not reviewed or Reviewed, never blank), with
 * Possible duplicate beside it. It always agrees with the list's filters.
 */
export function ReviewBadge({
  receipt,
  className,
}: {
  receipt: Pick<ReceiptSummary, "reviewReasons" | "reviewedAt" | "reviewerName">;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1.5", className)}>
      <ReviewStatus by={receipt.reviewerName} state={reviewState(receipt)} />
      {receipt.reviewReasons.includes("possible_duplicate") ? <DuplicateBadge /> : null}
    </span>
  );
}

/** The row's title as a link that covers the whole row. */
export const ROW_LINK =
  "min-w-0 truncate text-sm font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset";

/**
 * A row's text: `title` (a link, or plain text while selecting), the amount, and a line with
 * the date and category (the first reason instead, while it needs review) and the review state, or
 * the status and what to do next. `retry` adds Try again to a failed row; leave it out where the
 * row itself is a control. `added` is a last line, such as when it was added.
 */
export function ReceiptRowContent({
  receipt,
  title,
  retry,
  added,
}: {
  receipt: ReceiptSummary;
  title: ReactNode;
  /** Offer Try again on a failed receipt: only to someone who may retry it. */
  retry: boolean;
  added?: string | null;
}) {
  const completed = receipt.status === "completed";
  const amount = completed ? formatReceiptMoney(receipt.total, receipt.currency) : null;
  const date = completed
    ? formatReceiptDate(receipt.receiptDate, receipt.receiptDateCalendar)
    : null;
  // A bare amount is marked here, so the reason needn't say it again.
  const noCurrency = amount !== null && !receipt.currency;
  const detail =
    completed && reviewState(receipt) === "needs-review"
      ? shortReason(
          noCurrency
            ? receipt.reviewReasons.filter((reason) => reason !== "no_currency")
            : receipt.reviewReasons,
        )
      : receipt.category;
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-3">
        {title}
        {amount ? <span className="shrink-0 font-mono text-sm tabular-nums">{amount}</span> : null}
      </div>
      <div className="mt-1.5 flex min-h-6 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-muted-foreground">
        {completed ? (
          <>
            <span>{date ?? "No date"}</span>
            {noCurrency ? (
              <>
                <span aria-hidden="true">·</span>
                <span>No currency</span>
              </>
            ) : null}
            {detail ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{detail}</span>
              </>
            ) : null}
            <ReviewBadge className="ml-auto" receipt={receipt} />
          </>
        ) : (
          <>
            <StatusBadge status={receipt.status} />
            <span className="min-w-0 truncate">
              {isInFlight(receipt.status)
                ? receipt.retryAt
                  ? "Waiting to retry"
                  : "Usually takes a few seconds"
                : "Open it to see why"}
            </span>
            {retry && receipt.status === "failed" ? (
              <RetryReceiptButton
                className="relative z-10 ml-auto"
                receiptId={receipt.id}
                size="sm"
                variant="outline"
              />
            ) : null}
          </>
        )}
      </div>
      {added ? <p className="mt-1 text-xs text-muted-foreground">{added}</p> : null}
    </div>
  );
}

/**
 * Receipts as stacked rows, each one link. Used on Home. Confidence only shows when there's
 * something to check, so the rows that need attention stand out.
 */
export function ReceiptList({
  receipts,
  viewer,
  className,
}: {
  receipts: ReceiptSummary[];
  viewer: { userId: string; role: string };
  className?: string;
}) {
  return (
    <ul className={cn("divide-y divide-border", className)}>
      {receipts.map((receipt) => {
        const title = receiptTitle(receipt);
        return (
          <li
            className="group relative flex items-center gap-3 px-4 py-3 transition-colors focus-within:bg-wash-subtle hover:bg-wash-subtle active:bg-wash"
            key={receipt.id}
          >
            <ReceiptRowContent
              receipt={receipt}
              retry={canEditReceipt(viewer, receipt)}
              title={
                <Link
                  className={cn(ROW_LINK, title.isFile && "font-mono text-xs")}
                  data-touch-row=""
                  href={`/app/receipts/${receipt.id}`}
                >
                  {title.text}
                </Link>
              }
            />
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 max-sm:hidden"
            />
          </li>
        );
      })}
    </ul>
  );
}
