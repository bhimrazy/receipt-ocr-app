"use client";

import type { ReceiptWithItems } from "@receipt-ocr/core";
import { Button, buttonVariants } from "@receipt-ocr/ui/components/button";
import { notify } from "@receipt-ocr/ui/components/toast";
import { Check, CircleCheck, Copy, ExternalLink, Pencil, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ReviewStatus } from "@/components/receipt-status";
import { formatDate } from "@/lib/format";

type Review = { at: Date | string; name: string | null } | null;

/** What to tell someone whose review didn't save; `status` is null when the request never got a response. */
export function reviewFailure(status: number | null) {
  if (status === null) return "Check your connection and try again.";
  if (status === 404)
    return "This receipt was deleted, or you can no longer change it. Refresh the page to see it as it is now.";
  return "Try again.";
}

const fromReceipt = (receipt: ReceiptWithItems): Review =>
  receipt.reviewedAt ? { at: receipt.reviewedAt, name: receipt.reviewer?.name ?? null } : null;

type ReviewState = {
  review: Review;
  setReviewed: (reviewed: boolean) => Promise<void>;
  /** Where focus goes after the person's own review or undo. */
  undoRef: React.RefObject<HTMLButtonElement | null>;
  looksRightRef: React.RefObject<HTMLButtonElement | null>;
};

const ReviewContext = createContext<ReviewState | null>(null);

function useReview() {
  const value = useContext(ReviewContext);
  if (!value) throw new Error("useReview needs ReceiptReviewProvider");
  return value;
}

/**
 * Review state shared by the header badge and the checks card, which sit in
 * different parts of the page. Marking reviewed shows at once, rolls back if the
 * save fails, and refreshes the page once it succeeds.
 */
export function ReceiptReviewProvider({
  receipt,
  viewerName,
  children,
}: {
  receipt: ReceiptWithItems;
  /** Shown as the reviewer until the refresh brings the saved one. */
  viewerName: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const server = fromReceipt(receipt);
  const serverKey = `${server ? new Date(server.at).toISOString() : ""}|${server?.name ?? ""}`;
  const [review, setReview] = useState(server);
  const [syncedKey, setSyncedKey] = useState(serverKey);
  if (serverKey !== syncedKey) {
    setSyncedKey(serverKey);
    setReview(server);
  }
  // Not `disabled` while saving: the control that just appeared must be able to take focus.
  const saving = useRef(false);
  // The control that replaces the one just used takes focus, so keyboard users aren't dropped to <body>.
  // Holds the review state to focus for. A click made before hydration is replayed after it, so the
  // mount effect can run while the state still has its old value; it must not spend the focus then.
  const focusFor = useRef<boolean | null>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const looksRightRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (focusFor.current === null || focusFor.current !== Boolean(review)) return;
    focusFor.current = null;
    (review ? undoRef : looksRightRef).current?.focus();
  }, [review]);

  async function setReviewed(reviewed: boolean) {
    if (saving.current) return;
    saving.current = true;
    const previous = review;
    focusFor.current = reviewed;
    setReview(reviewed ? { at: new Date(), name: viewerName } : null);
    const status = await fetch(`/api/receipts/${receipt.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewed }),
    })
      .then((res) => res.status)
      .catch(() => null);
    saving.current = false;
    if (status === null || status >= 400) {
      focusFor.current = Boolean(previous);
      setReview(previous);
      notify.error(reviewed ? "Couldn't mark this receipt reviewed" : "Couldn't undo the review", {
        description: reviewFailure(status),
        id: `review-${receipt.id}`,
      });
      return;
    }
    router.refresh();
  }

  return (
    <ReviewContext.Provider value={{ review, setReviewed, undoRef, looksRightRef }}>
      {children}
    </ReviewContext.Provider>
  );
}

/**
 * The header's review state: Reviewed, Needs review while it has reasons, else Not reviewed. Who
 * reviewed it is on the line under the header.
 */
export function ReviewStateBadge({ needsReview }: { needsReview: boolean }) {
  const { review } = useReview();
  return (
    <ReviewStatus state={review ? "reviewed" : needsReview ? "needs-review" : "not-reviewed"} />
  );
}

/**
 * Shown while another receipt in the workspace looks like the same bill, reviewed or not: a
 * reviewed copy is still counted twice. "Not a duplicate" clears it for good; the toast can undo it.
 */
export function DuplicateNotice({
  receiptId,
  duplicateOf,
  canEdit,
}: {
  receiptId: string;
  /** The older receipt; null when it was deleted since the check ran. */
  duplicateOf: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  async function setDismissed(dismissed: boolean) {
    setSaving(true);
    const status = await fetch(`/api/receipts/${receiptId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duplicate: !dismissed }),
    })
      .then((res) => res.status)
      .catch(() => null);
    setSaving(false);
    if (status === null || status >= 400) {
      notify.error(
        dismissed ? "Couldn't mark it as not a duplicate" : "Couldn't undo Not a duplicate",
        { description: reviewFailure(status), id: `duplicate-${receiptId}` },
      );
      return;
    }
    if (dismissed) {
      notify.success("Marked as not a duplicate", {
        actionProps: { children: "Undo", onClick: () => void setDismissed(false) },
      });
    }
    router.refresh();
  }

  return (
    <section
      aria-labelledby="duplicate-heading"
      className="mb-6 flex gap-3 rounded-lg border border-warning/30 bg-warning/5 p-4"
    >
      <Copy aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-warning max-sm:hidden" />
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-medium text-warning" id="duplicate-heading">
          Possible duplicate
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {duplicateOf
            ? "A receipt added earlier has the same bill number and seller, or the same merchant, date and total. Check it isn't counted twice."
            : "A receipt added earlier looked like the same bill. It has since been deleted."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {duplicateOf ? (
            <Link
              className={buttonVariants({ size: "sm", variant: "outline" })}
              href={`/app/receipts/${duplicateOf}`}
            >
              <ExternalLink aria-hidden="true" />
              Open the other receipt
            </Link>
          ) : null}
          {canEdit ? (
            <Button
              disabled={saving}
              onClick={() => void setDismissed(true)}
              size="sm"
              variant="ghost"
            >
              <Check aria-hidden="true" />
              Not a duplicate
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/**
 * The "check before you use this" card, or once someone has marked the receipt
 * reviewed, one line saying who and when. Editors can mark it reviewed and undo that.
 */
export function ReceiptChecks({
  checks,
  canEdit,
  onCorrect,
}: {
  checks: string[];
  canEdit: boolean;
  /** Opens the edit form; omitted while it is already open. */
  onCorrect?: () => void;
}) {
  const { review, setReviewed, undoRef, looksRightRef } = useReview();

  if (review) {
    const date = formatDate(review.at);
    return (
      <p className="mb-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <span>{review.name ? `Reviewed by ${review.name}` : "Reviewed"}</span>
        {date ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{date}</span>
          </>
        ) : null}
        {canEdit ? (
          <>
            <span aria-hidden="true">·</span>
            <button
              aria-label="Undo review"
              className="rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
              onClick={() => void setReviewed(false)}
              ref={undoRef}
              type="button"
            >
              Undo
            </button>
          </>
        ) : null}
      </p>
    );
  }

  if (checks.length === 0) return null;

  return (
    <section
      aria-labelledby="checks-heading"
      className="mb-6 flex gap-3 rounded-lg border border-warning/30 bg-warning/5 p-4"
    >
      <TriangleAlert
        aria-hidden="true"
        className="mt-0.5 size-5 shrink-0 text-warning max-sm:hidden"
      />
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-medium text-warning" id="checks-heading">
          Check before you use this
        </h2>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-sm text-muted-foreground marker:text-warning">
          {checks.map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>
        {canEdit ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              onClick={() => void setReviewed(true)}
              ref={looksRightRef}
              size="sm"
              variant="outline"
            >
              <Check aria-hidden="true" />
              Looks right
            </Button>
            {onCorrect ? (
              <Button onClick={onCorrect} size="sm" variant="ghost">
                <Pencil aria-hidden="true" />
                Correct details
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
