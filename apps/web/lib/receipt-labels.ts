import type { ReceiptStatus } from "@receipt-ocr/core";

// The words the app shows for a receipt's state. The list, the filters and the CSV export all read them here.

export const STATUS_LABELS = {
  uploaded: "Scanning",
  processing: "Scanning",
  completed: "Done",
  failed: "Couldn't scan",
} as const satisfies Record<ReceiptStatus, string>;

export const REVIEW_LABELS = {
  "needs-review": "Needs review",
  "not-reviewed": "Not reviewed",
  reviewed: "Reviewed",
} as const;

export type ReviewState = keyof typeof REVIEW_LABELS;

type Reviewable = {
  reviewReasons: readonly string[];
  reviewedAt: Date | string | null;
};

/**
 * A completed receipt's review state, as the list filter and Home count it: Reviewed once someone
 * vouched for it, Needs review while a check failed, else Not reviewed. Never blank.
 */
export function reviewState(receipt: Reviewable): ReviewState {
  if (receipt.reviewedAt) return "reviewed";
  return receipt.reviewReasons.length > 0 ? "needs-review" : "not-reviewed";
}

/** What the list's Status column says: the review state once read, else Scanning or Couldn't scan. */
export function receiptStatusLabel(receipt: Reviewable & { status: ReceiptStatus }): string {
  return receipt.status === "completed"
    ? REVIEW_LABELS[reviewState(receipt)]
    : STATUS_LABELS[receipt.status];
}
