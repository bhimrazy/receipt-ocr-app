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
  /** A review is being saved, so `next` is on its way and its row keeps its height. */
  nextPending: boolean;
  /** "Not a duplicate" was saved, before the refresh takes the reason away and after. */
  notDuplicate: boolean;
  setReviewed: (reviewed: boolean) => Promise<void>;
  /** A correction was saved, which also marks the receipt reviewed. */
  corrected: (next: Next) => void;
  /** "Not a duplicate" was saved, or undone. */
  duplicateSettled: (notDuplicate: boolean, next?: Next) => void;
  /** Where focus goes: the outcome line, "Looks right" after an undo, or the checks that are left. */
  statusRef: React.RefObject<HTMLParagraphElement | null>;
  looksRightRef: React.RefObject<HTMLButtonElement | null>;
  checksRef: React.RefObject<HTMLHeadingElement | null>;
};

const ReviewContext = createContext<ReviewState | null>(null);

export function useReview() {
  const value = useContext(ReviewContext);
  if (!value) throw new Error("useReview needs ReceiptReviewProvider");
  return value;
}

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
  const [nextPending, setNextPending] = useState(false);
  const [notDuplicate, setNotDuplicate] = useState(false);
  if (serverKey !== syncedKey) {
    setSyncedKey(serverKey);
    setReview(server);
  }
  // Not `disabled` while saving: the control that just appeared must be able to take focus.
  const saving = useRef(false);
  // What replaces the control just used takes focus, so keyboard users aren't dropped to <body>. After a review
  // that is the outcome line, not its Undo: a second Enter would undo it.
  const statusRef = useRef<HTMLParagraphElement>(null);
  const looksRightRef = useRef<HTMLButtonElement>(null);
  const checksRef = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef<React.RefObject<HTMLElement | null>[]>([]);

  // On every render: a click made before hydration is replayed after it, so the first one can still have the old
  // state, without the element to focus.
  useEffect(() => {
    const target = focusNext.current.find((ref) => ref.current)?.current;
    if (!target) return;
    focusNext.current = [];
    target.focus();
  });

  async function setReviewed(reviewed: boolean) {
    if (saving.current) return;
    saving.current = true;
    const previous = review;
    focusNext.current = [reviewed ? statusRef : looksRightRef];
    setReview(reviewed ? { at: new Date(), name: viewerName } : null);
    setNext(undefined);
    setNextPending(reviewed);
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
    setNextPending(false);
    if (status === null || status >= 400) {
      focusNext.current = [previous ? statusRef : looksRightRef];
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
    // The form that had focus is gone, and on a phone the line it leads to is off screen.
    focusNext.current = [statusRef];
    setReview({ at: new Date(), name: viewerName });
    setNext(following);
  }

  function duplicateSettled(settled: boolean, following?: Next) {
    // With other checks left, they come next rather than another receipt.
    if (settled) focusNext.current = [statusRef, checksRef];
    setNotDuplicate(settled);
    setNext(following);
  }

  const needsReview =
    !review &&
    receipt.reviewReasons.some((reason) => reason !== "possible_duplicate" || !notDuplicate);

  return (
    <ReviewContext.Provider
      value={{
        review,
        needsReview,
        next,
        nextPending,
        notDuplicate,
        setReviewed,
        corrected,
        duplicateSettled,
        statusRef,
        looksRightRef,
        checksRef,
      }}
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
  const { notDuplicate, duplicateSettled } = useReview();
  const [saving, setSaving] = useState(false);

  async function setDismissed(dismissed: boolean) {
    setSaving(true);
    const { status, body } = await fetch(`/api/receipts/${receiptId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duplicate: !dismissed }),
    })
      .then(async (res) => ({
        status: res.status,
        body: (await res.json().catch(() => null)) as { next?: string | null } | null,
      }))
      .catch(() => ({ status: null, body: null }));
    setSaving(false);
    if (status === null || status >= 400) {
      notify.error(
        dismissed ? "Couldn't mark it as not a duplicate" : "Couldn't undo Not a duplicate",
        { description: reviewFailure(status), id: `duplicate-${receiptId}` },
      );
      return;
    }
    duplicateSettled(dismissed, body?.next);
    if (dismissed) {
      notify.success("Marked as not a duplicate", {
        actionProps: { children: "Undo", onClick: () => void setDismissed(false) },
      });
    }
    router.refresh();
  }

  if (notDuplicate) return null;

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

/** Where to go after the viewer's own review: the next receipt, or that there is none. */
function NextReceipt() {
  const { next, nextPending } = useReview();
  if (next === undefined && !nextPending) return null;
  return (
    // As tall as its button from the start, so Export CSV below doesn't move under a tap.
    <div
      aria-live="polite"
      className="flex min-h-11 flex-wrap items-center gap-x-2 text-sm text-muted-foreground max-md:w-full md:min-h-10"
    >
      {next ? (
        <Link
          className={buttonVariants({ className: "max-md:w-full" })}
          href={`/app/receipts/${next}`}
        >
          Review the next receipt
          <ArrowRight aria-hidden="true" />
        </Link>
      ) : next === null ? (
        <>
          <span>All done. Nothing left for you to review.</span>
          <Link
            className="inline-flex items-center rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
            href="/app/receipts"
          >
            Go to Receipts
          </Link>
        </>
      ) : null}
    </div>
  );
}

/**
 * The "check before you use this" card, or once someone has marked the receipt
 * reviewed, one line saying who and when, with a link to the next one after the viewer's own
 * review. Editors can mark it reviewed and undo that.
 */
export function ReceiptChecks({
  checks,
  likely,
  canEdit,
  onCorrect,
  busy = false,
}: {
  checks: string[];
  /** The answer to fill (`likelyAnswer`); null fills neither. */
  likely: "correct" | "confirm" | null;
  canEdit: boolean;
  /** Opens the edit form; omitted while it is open, when Save changes is the filled button instead. */
  onCorrect?: () => void;
  /** The form can't be opened yet. */
  busy?: boolean;
}) {
  const { review, notDuplicate, setReviewed, statusRef, looksRightRef, checksRef } = useReview();

  if (review || (notDuplicate && checks.length === 0)) {
    const date = review ? formatDate(review.at) : null;
    return (
      <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p
          className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-sm text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          id="review-status"
          ref={statusRef}
          tabIndex={-1}
        >
          <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <span>
            {!review ? "Not a duplicate" : review.name ? `Reviewed by ${review.name}` : "Reviewed"}
          </span>
          {date ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{date}</span>
            </>
          ) : null}
          {review && canEdit ? (
            <>
              <span aria-hidden="true">·</span>
              <button
                aria-label="Undo review"
                className="rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
                onClick={() => void setReviewed(false)}
                type="button"
              >
                Undo
              </button>
            </>
          ) : null}
        </p>
        <NextReceipt />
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
        <h2
          className="rounded-sm text-sm font-medium text-warning outline-none focus-visible:ring-2 focus-visible:ring-ring"
          id="checks-heading"
          ref={checksRef}
          tabIndex={-1}
        >
          Check before you use this
        </h2>
        <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-sm text-muted-foreground marker:text-warning">
          {checks.map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>
        {canEdit ? (
          <>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                aria-describedby="looks-right-hint"
                onClick={() => void setReviewed(true)}
                ref={looksRightRef}
                size="sm"
                variant={onCorrect && likely === "confirm" ? "default" : "outline"}
              >
                <Check aria-hidden="true" />
                Looks right
              </Button>
              {onCorrect ? (
                <Button
                  disabled={busy}
                  onClick={onCorrect}
                  size="sm"
                  variant={likely === "correct" ? "default" : "outline"}
                >
                  <Pencil aria-hidden="true" />
                  Correct details
                </Button>
              ) : null}
            </div>
            <p className="mt-2 text-xs text-muted-foreground" id="looks-right-hint">
              Looks right marks this receipt reviewed.
            </p>
          </>
        ) : null}
      </div>
    </section>
  );
}
