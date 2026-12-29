"use client";

import type { ReceiptWithItems } from "@receipt-ocr/core";
import { Button, buttonVariants } from "@receipt-ocr/ui/components/button";
import { notify } from "@receipt-ocr/ui/components/toast";
import {
  ArrowRight,
  Check,
  CircleCheck,
  Copy,
  ExternalLink,
  Pencil,
  TriangleAlert,
} from "lucide-react";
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

/** The next receipt to review by id, null when none is left, undefined until a save has answered. */
type Next = string | null | undefined;

type ReviewState = {
  review: Review;
  /** It has reasons to check and nobody has reviewed it. */
  needsReview: boolean;
  next: Next;
  setReviewed: (reviewed: boolean) => Promise<void>;
  /** A correction was saved, which also marks the receipt reviewed. */
  corrected: (next: Next) => void;
  /** Where focus goes after the person's own review or undo. */
  undoRef: React.RefObject<HTMLButtonElement | null>;
  looksRightRef: React.RefObject<HTMLButtonElement | null>;
};

const ReviewContext = createContext<ReviewState | null>(null);

export function useReview() {
  const value = useContext(ReviewContext);
  if (!value) throw new Error("useReview needs ReceiptReviewProvider");
  return value;
}

const STATUS_LINE_ID = "review-status";

/**
 * Review state shared by the header badge, the export button and the checks card, which sit in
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
  const [next, setNext] = useState<Next>();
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
    setNext(undefined);
    const { status, body } = await fetch(`/api/receipts/${receipt.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reviewed }),
    })
      .then(async (res) => ({
        status: res.status,
        body: (await res.json().catch(() => null)) as { next?: string | null } | null,
      }))
      .catch(() => ({ status: null, body: null }));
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
    setNext(body?.next);
    router.refresh();
  }

  function corrected(following: Next) {
    setReview({ at: new Date(), name: viewerName });
    setNext(following);
    // The form that had focus is gone, and on a phone the line it leads to is off screen.
    requestAnimationFrame(() => document.getElementById(STATUS_LINE_ID)?.focus());
  }

  const needsReview = receipt.reviewReasons.length > 0 && !review;

  return (
    <ReviewContext.Provider
      value={{ review, needsReview, next, setReviewed, corrected, undoRef, looksRightRef }}
    >
      {children}
    </ReviewContext.Provider>
  );
}

/**
 * The header's review state: Reviewed, Needs review while it has reasons, else Not reviewed. Who
 * reviewed it is on the line under the header.
 */
export function ReviewStateBadge() {
  const { review, needsReview } = useReview();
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
  primary = false,
}: {
  receiptId: string;
  /** The older receipt; null when none matches now: it was deleted, or either one was corrected. */
  duplicateOf: string | null;
  canEdit: boolean;
  /** The only thing to check, so its first action is the page's filled button. */
  primary?: boolean;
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
            : "A receipt added earlier looked like the same bill. None matches this one now."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {duplicateOf ? (
            <Link
              className={buttonVariants({ size: "sm", variant: primary ? "default" : "outline" })}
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
              variant={duplicateOf ? "ghost" : primary ? "default" : "outline"}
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
 * reviewed, one line saying who and when, with a link to the next one after the viewer's own
 * review. Editors can mark it reviewed and undo that.
 */
export function ReceiptChecks({
  checks,
  canEdit,
  onCorrect,
}: {
  checks: string[];
  canEdit: boolean;
  /** Opens the edit form; omitted while it is open, when Save changes is the filled button instead. */
  onCorrect?: () => void;
}) {
  const { review, next, setReviewed, undoRef, looksRightRef } = useReview();

  if (review) {
    const date = formatDate(review.at);
    return (
      <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p
          className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-sm text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          id={STATUS_LINE_ID}
          tabIndex={-1}
        >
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
        {canEdit ? (
          <div aria-live="polite" className="text-sm max-md:w-full">
            {next ? (
              <Link
                className={buttonVariants({ variant: "outline", className: "max-md:w-full" })}
                href={`/app/receipts/${next}`}
              >
                Review the next receipt
                <ArrowRight aria-hidden="true" />
              </Link>
            ) : next === null ? (
              <span className="text-muted-foreground">Nothing left for you to review.</span>
            ) : null}
          </div>
        ) : null}
      </div>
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
              variant={onCorrect ? "default" : "outline"}
            >
              <Check aria-hidden="true" />
              Looks right
            </Button>
            {onCorrect ? (
              <Button onClick={onCorrect} size="sm" variant="outline">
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
