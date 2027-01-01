import type { ReceiptExtraction } from "@receipt-ocr/ai";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  jobs,
  lt,
  lte,
  MAX_EXTRACTION_ATTEMPTS,
  ne,
  ocrCalls,
  ocrRounds,
  or,
  organization,
  receiptItems,
  receiptOriginals,
  receipts,
  sql,
  OCR_CALL_STATUSES,
  type DbClient,
  type NewOcrCall,
  type Receipt,
  type ReceiptFileMeta,
  type ReceiptItem,
  type SQL,
  user,
} from "@receipt-ocr/db";
import { Context, Effect, Layer } from "effect";
import { Conflict, DbError, InvalidInput } from "./errors";
import { liveReceiptJob, STALE_AFTER_MS } from "./jobs/live";
import { enqueueJob } from "./jobs/queue";
import { extractPriority, receiptExtractJob } from "./jobs/receipt-extract-job";
import { addToDeleteTotal, restartDeleteTotal } from "./delete-total";
import { deleteLockedReceipts, enqueueFileDeletes } from "./originals";
import { MAX_BULK_DELETE } from "./bulk-limits";
import type { QuotaVerdict } from "./quota";
import { Db } from "./services";
import { decideStorage, sumStorage, type StorageVerdict } from "./storage-quota";
import {
  countUsage,
  lockQuota,
  type UsageCounts,
  type UsageSubject,
  type UsageWindow,
} from "./usage";
import { isUuid } from "./ids";
import { LOCK_NAMESPACES } from "./locks";
import { merchantKey } from "./merchant-key";
import { storedExtraction } from "./extraction-fields";
import {
  isIsoDay,
  latestReceiptDate as latestReceiptDay,
  parseReceiptDate,
} from "./receipt-fields";
import { editedItems } from "./item-edits";
import type { ReceiptPatch, ReceiptSave } from "./receipt-patch";
import { annotateEvent } from "./telemetry/current";
import {
  editedReasons,
  POSSIBLE_DUPLICATE,
  linesMismatch,
  TOTALS_MISMATCH,
  withLineChecks,
} from "./review-reasons";
import {
  BILL_FIELDS,
  hasOlderCopy,
  isNewerCopyOf,
  oldestCopyOf,
  rowHasOlderCopy,
} from "./duplicates";
import { isTimeZone } from "./analytics/time-buckets";
import { searchAmount } from "./search-amount";

export type ReceiptStatus = Receipt["status"];

/**
 * Receipts belong to a workspace: every member can read them. `userId` is
 * attribution and quota accounting; it never narrows reads, but it does
 * narrow a plain member's edits, retries and deletes to their own uploads.
 */
export type ReceiptScope = {
  organizationId: string;
  userId: string;
  /**
   * Workspace role. Without owner or admin, only the uploader may edit, retry
   * or delete; a receipt whose uploader was deleted (null `userId`) only an owner
   * or admin can.
   */
  role?: string;
  /** The admin acting as this user, when impersonating; product analytics skips their work. */
  impersonatedBy?: string;
};

/** Owners and admins may edit, retry or delete any receipt in the workspace. Fails closed without a role. */
export const canManageAnyReceipt = (role: string | undefined) =>
  (role ?? "").split(",").some((r) => r.trim() === "owner" || r.trim() === "admin");

/** Receipt ids are UUIDs; anything else can't match, and Postgres would reject the cast. */
export const isReceiptId = isUuid;

export type ReceiptStatusView = Pick<
  Receipt,
  "id" | "status" | "merchant" | "total" | "errorMessage" | "updatedAt"
>;

export type ReceiptWithItems = Omit<Receipt, "rawJson" | "model"> & {
  /** `needsCheck`: the line's own numbers disagree; set by `get`. */
  items: (ReceiptItem & { needsCheck?: boolean })[];
  imageUrl?: string;
  /** Who marked it reviewed; set by `get`, null once that user is deleted. */
  reviewer?: { name: string } | null;
  /** Who uploaded it; set by `get`, null once that user is deleted. */
  uploader?: { name: string } | null;
  /** Set by `get` on a possible duplicate: the oldest receipt that looks like the same bill, if still there. */
  duplicateOf?: string | null;
};

/** A History row: table columns only, no items or raw extraction. */
export type ReceiptSummary = {
  id: string;
  status: ReceiptStatus;
  merchant: string | null;
  receiptDate: string | null;
  /** 'gregory' | 'bikram-sambat', or null when unknown (read as 'gregory'). */
  receiptDateCalendar: string | null;
  category: string | null;
  /** ISO 4217; null when none was read, never a guess. */
  currency: string | null;
  total: string | null;
  confidence: number | null;
  /** Codes of the failed checks; a completed receipt with any, not yet reviewed, needs review. */
  reviewReasons: string[];
  fileName: string | null;
  errorMessage: string | null;
  createdAt: Date;
  /** The uploader; null once their account is deleted. */
  userId: string | null;
  /** Set on list and export rows: the uploader's name, null once their account is deleted. */
  uploaderName?: string | null;
  /** When someone marked it reviewed; null until then, and again after a new extraction. */
  reviewedAt: Date | null;
  /** Set on list and export rows: who marked it reviewed, null once their account is deleted. */
  reviewerName?: string | null;
  /** Set on list rows: when a processing receipt's job next runs, if that is still ahead (waiting to retry). */
  retryAt?: Date | null;
};

export type ReceiptExportRow = ReceiptSummary & {
  subtotal: string | null;
  tax: string | null;
  tip: string | null;
  discount: string | null;
  serviceCharge: string | null;
  invoiceNumber: string | null;
  merchantTaxId: string | null;
  itemCount: number;
  /** Names of the receipt's groups, alphabetical. */
  groups: string[];
};

/** The list's review filters, beside the receipt statuses: the labels a completed row shows. */
export const REVIEW_FILTERS = ["needs-review", "not-reviewed", "reviewed", "duplicate"] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

export type ReceiptFilters = {
  /** Part of the merchant, file name, bill number or a group's name; or the exact total. */
  q?: string;
  category?: string;
  status?: ReceiptStatus | ReviewFilter;
  /**
   * Inclusive receipt-date bounds, YYYY-MM-DD. A receipt with no date counts by the day it was added
   * in `timeZone`, as Spending does.
   */
  from?: string;
  to?: string;
  /** IANA zone for undated receipts' added day; UTC when missing or unknown. */
  timeZone?: string;
  /** Group ids: receipts in any of them. */
  groups?: string[];
  /** Only these receipts (a selection); ids that aren't UUIDs match nothing. */
  ids?: string[];
};

/** History's sort orders; `uploaded` (newest first) is the default. */
export type ReceiptSort = {
  by: "uploaded" | "date" | "total" | "merchant";
  dir: "asc" | "desc";
};

const NEWEST_FIRST: ReceiptSort = { by: "uploaded", dir: "desc" };

export { MAX_BULK_DELETE };

/**
 * What a bulk delete removes: chosen receipts, or every receipt matching History's filters.
 * `expected` is the match count the user confirmed; a different count now means the list
 * changed under them, and nothing is deleted.
 */
export type DeleteTarget =
  { ids: readonly string[] } | { filters: ReceiptFilters; expected: number };

/** What the deleted receipts were like, as counts; one receipt can be in several. */
export type DeletedBreakdown = {
  /** Shown as Failed in the list, stuck ones included. */
  failed: number;
  needsReview: number;
  /** Added in the last 24 hours. */
  recent: number;
};

export type BulkDeleteResult =
  | {
      kind: "deleted";
      deleted: string[];
      /** In the workspace, but the caller may not delete them (someone else's upload). */
      skipped: number;
      /** Ids not in this workspace (or gone already). Always 0 for a filter. */
      notFound: number;
      /** The job deleting the stored files; null when none had a file. */
      jobId: string | null;
      breakdown: DeletedBreakdown;
    }
  | { kind: "changed"; matched: number }
  | { kind: "too-many"; deletable: number }
  /** Over CONFIRM_DELETES_PER_DAY without a recent "Confirm it's you". */
  | { kind: "unchecked" };

/** Workspace-wide counts for the home screen; `needsReview` and `failed` are what to act on. */
export type ReceiptCounts = {
  total: number;
  needsReview: number;
  failed: number;
  inFlight: number;
};

/** One `ocr_calls` row, built by the pipeline. */
export type OcrCallRow = Omit<NewOcrCall, "id" | "status"> & {
  userId: string | null;
  organizationId: string;
  status: (typeof OCR_CALL_STATUSES)[number];
};

/**
 * The quota check run under the quota locks (`lockQuota`), in the same transaction that records the
 * new round, so parallel requests can't all pass it.
 */
export type QuotaGate = {
  window: UsageWindow;
  decide: (counts: UsageCounts) => QuotaVerdict;
  /** The workspace's storage cap, checked by `insert` only; null for none. */
  storageBytes: number | null;
};

/** A receipt that already holds an upload id: whether it is the caller's, and its state. */
export type ExistingUpload = {
  mine: boolean;
  id: string;
  status: Receipt["status"];
};

export type InsertResult =
  | { kind: "inserted"; receipt: Receipt; jobId: string }
  /** The id was taken, before or by a request that won the race: nothing was written. */
  | ({ kind: "exists" } & ExistingUpload)
  | { kind: "quota"; verdict: QuotaVerdict }
  | { kind: "storage"; verdict: StorageVerdict };

export type RetryClaim =
  | { kind: "claimed"; round: number; jobId: string }
  | { kind: "quota"; verdict: QuotaVerdict }
  | { kind: "not-found" }
  | { kind: "not-retryable" }
  | { kind: "attempts-exhausted" };

/** Thrown inside the bulk delete transaction to roll it back. */
class ListChanged extends Error {
  constructor(readonly matched: number) {
    super("The receipts changed during the delete");
  }
}

/** The same, for a delete that needs a check first. */
class DeleteTotalReached extends Error {}

/** Upload plus two retries: a receipt that keeps failing can't loop provider calls. */
export { MAX_EXTRACTION_ATTEMPTS };

/** A completed receipt with a failed check (`review-reasons.ts`) that nobody has reviewed yet. */
const needsReview = sql`${receipts.status} = 'completed' and ${receipts.reviewReasons} <> '{}' and ${receipts.reviewedAt} is null`;
const REVIEW_FILTER_SQL: Record<ReviewFilter, SQL> = {
  "needs-review": needsReview,
  "not-reviewed": sql`${receipts.status} = 'completed' and ${receipts.reviewReasons} = '{}' and ${receipts.reviewedAt} is null`,
  reviewed: sql`${receipts.status} = 'completed' and ${receipts.reviewedAt} is not null`,
  duplicate: sql`${receipts.status} = 'completed' and ${POSSIBLE_DUPLICATE} = any(${receipts.reviewReasons})`,
};

/**
 * A `processing` receipt whose job is gone or long overdue (nothing ran the
 * queue, or a final-failure write was lost) reads as failed past this age, and
 * can be retried. While its job is live it reads as processing however long
 * it waits.
 */
export { STALE_AFTER_MS } from "./jobs/live";
export const STALE_MESSAGE = "Reading this receipt took too long. Try again.";
const STILL_READING_MESSAGE =
  "This receipt is still being read. Wait until it finishes, then make your changes.";
const CHANGED_MESSAGE =
  "This receipt was changed after you opened it, so your changes weren't saved.";
export const EXTRACTION_FAILED_MESSAGE =
  "We couldn't read this receipt. It may be blurry, cropped or too dark. Try again, or upload a clearer copy.";

const staleInterval = sql.raw(`interval '${STALE_AFTER_MS / 1000} seconds'`);
// Qualified by hand: Drizzle renders columns unqualified in a single-table
// select, and a bare `id` here would resolve to `jobs.id`.
const hasLiveJob = sql`exists (select 1 from jobs j where j.receipt_id = receipts.id and ${liveReceiptJob("j")})`;
const isStale = sql`(${receipts.status} in ('uploaded', 'processing') and ${receipts.updatedAt} < now() - ${staleInterval} and not ${hasLiveJob})`;
const effectiveStatus = sql<ReceiptStatus>`case when ${isStale} then 'failed' else ${receipts.status}::text end`;
const effectiveError = sql<
  string | null
>`case when ${isStale} then ${STALE_MESSAGE} else ${receipts.errorMessage} end`;

/** Old enough to be stale if no job is live for it; the caller checks the job. */
export function isStaleCandidate(row: Pick<Receipt, "status" | "updatedAt">, now = Date.now()) {
  return (
    (row.status === "uploaded" || row.status === "processing") &&
    row.updatedAt.getTime() < now - STALE_AFTER_MS
  );
}

/** Only the live attempt may write a result: a stale or duplicate run matches no row. */
const currentAttempt = (id: string, scope: ReceiptScope, attempt: number) =>
  and(inScope(id, scope), eq(receipts.status, "processing"), eq(receipts.attempts, attempt));

/** Every read and write is narrowed to the caller's workspace. */
const inScope = (id: string, scope: ReceiptScope) =>
  and(eq(receipts.id, id), eq(receipts.organizationId, scope.organizationId));

/** What the caller may edit, retry or delete within the workspace: their own uploads unless owner or admin. */
const ownUnlessManager = (scope: ReceiptScope) =>
  canManageAnyReceipt(scope.role) ? undefined : eq(receipts.userId, scope.userId);

const writable = (id: string, scope: ReceiptScope) =>
  and(inScope(id, scope), ownUnlessManager(scope));

/** An admin signed in as the user is the one vouching for the values. */
const reviewedBy = (scope: ReceiptScope) => ({
  reviewedAt: sql`now()`,
  reviewedBy: scope.impersonatedBy ?? scope.userId,
});

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

function filterWhere(scope: ReceiptScope, filters: ReceiptFilters): SQL | undefined {
  const conditions: (SQL | undefined)[] = [eq(receipts.organizationId, scope.organizationId)];
  const q = filters.q?.trim();
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const total = searchAmount(q);
    // The key match finds every spelling the Spending page groups under one merchant.
    conditions.push(
      or(
        ilike(receipts.merchant, pattern),
        ilike(receipts.fileName, pattern),
        ilike(receipts.invoiceNumber, pattern),
        total === null ? undefined : eq(receipts.total, total),
        // Not correlated, so Postgres reads the matching groups once rather than per receipt.
        sql`${receipts.id} in (select m.receipt_id from receipt_group_members m join receipt_groups g on g.id = m.group_id where g.organization_id = ${scope.organizationId} and g.name ilike ${pattern})`,
        sql`strpos(${merchantKey(sql`${receipts.merchant}`)}, ${merchantKey(sql`${q}::text`)}) > 0`,
      ),
    );
  }
  if (filters.category) conditions.push(eq(receipts.category, filters.category));
  const reviewFilter = REVIEW_FILTERS.find((f) => f === filters.status);
  if (reviewFilter) {
    conditions.push(REVIEW_FILTER_SQL[reviewFilter]);
  } else if (filters.status === "processing") {
    // Matches the Home "Reading now" count, which includes receipts not yet picked up.
    conditions.push(sql`${effectiveStatus} in ('uploaded', 'processing')`);
  } else if (filters.status) {
    conditions.push(sql`${effectiveStatus} = ${filters.status}`);
  }
  // Only real days reach the date comparison, where Postgres would reject the rest.
  const zone = filters.timeZone && isTimeZone(filters.timeZone) ? filters.timeZone : "UTC";
  const dayStart = (day: string) => sql`((${day}::date)::timestamp at time zone ${zone})`;
  const undated = sql`${receipts.receiptDate} is null`;
  if (filters.from && isIsoDay(filters.from)) {
    conditions.push(
      or(
        gte(receipts.receiptDate, filters.from),
        and(undated, sql`${receipts.createdAt} >= ${dayStart(filters.from)}`),
      ),
    );
  }
  if (filters.to && isIsoDay(filters.to)) {
    conditions.push(
      or(
        lte(receipts.receiptDate, filters.to),
        and(undated, sql`${receipts.createdAt} < ${dayStart(filters.to)} + interval '1 day'`),
      ),
    );
  }
  if (filters.ids) {
    const ids = filters.ids.filter(isReceiptId);
    conditions.push(ids.length > 0 ? inArray(receipts.id, ids) : sql`false`);
  }
  const groupIds = filters.groups?.filter(isReceiptId) ?? [];
  if (groupIds.length > 0) {
    // Qualified by hand, as in exportRows. The group must also be this workspace's.
    conditions.push(
      sql`exists (select 1 from receipt_group_members m join receipt_groups g on g.id = m.group_id where m.receipt_id = receipts.id and g.organization_id = ${scope.organizationId} and m.group_id in (${sql.join(
        groupIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}))`,
    );
  }
  return and(...conditions);
}

/** A processing receipt's job is queued for later: a retry's backoff or a provider cooldown. */
const retryAtColumn = sql<
  Date | string | null
>`case when ${receipts.status} = 'processing' then (select min(j.run_at) from jobs j where j.receipt_id = receipts.id and j.kind like 'receipt.%' and j.state = 'queued' and j.run_at > now()) end`;

const summaryColumns = {
  id: receipts.id,
  status: effectiveStatus,
  merchant: receipts.merchant,
  receiptDate: receipts.receiptDate,
  receiptDateCalendar: receipts.receiptDateCalendar,
  category: receipts.category,
  currency: receipts.currency,
  total: receipts.total,
  confidence: receipts.confidence,
  reviewReasons: receipts.reviewReasons,
  fileName: receipts.fileName,
  errorMessage: effectiveError,
  createdAt: receipts.createdAt,
  userId: receipts.userId,
  reviewedAt: receipts.reviewedAt,
};

// Qualified by hand, as above.
const uploaderNameColumn = sql<
  string | null
>`(select u.name from "user" u where u.id = receipts.user_id)`;
const reviewerNameColumn = sql<
  string | null
>`(select u.name from "user" u where u.id = receipts.reviewed_by)`;

/**
 * A total order for offset paging: the sort key (missing values last either way), then the
 * id. Newest-first keeps the plain form the `(organization_id, created_at)` index serves.
 */
function sortOrder({ by, dir }: ReceiptSort): SQL[] {
  const order = dir === "asc" ? asc : desc;
  if (by === "uploaded") return [order(receipts.createdAt), order(receipts.id)];
  const key =
    by === "date"
      ? receipts.receiptDate
      : by === "total"
        ? receipts.total
        : sql`lower(${receipts.merchant})`;
  return [sql`${key} ${dir === "asc" ? sql`asc` : sql`desc`} nulls last`, order(receipts.id)];
}

type SummaryRow = {
  [K in keyof typeof summaryColumns]: K extends "status"
    ? ReceiptStatus
    : K extends "errorMessage"
      ? string | null
      : (typeof receipts.$inferSelect)[K & keyof typeof receipts.$inferSelect];
};

const toSummary = (row: SummaryRow): ReceiptSummary => ({
  ...row,
  confidence: row.confidence == null ? null : Number(row.confidence),
});

/** The UTC upload day, as the date CHECK counts it. */
const uploadDayOf = (createdAt: Date) => createdAt.toISOString().slice(0, 10);

/**
 * Writes the calls of a round. The workspace or the user may have been
 * deleted while the model ran; the row is then kept unlinked (null) instead
 * of failing the transaction on the foreign key.
 */
async function existingUpload(
  db: Pick<DbClient, "select">,
  id: string,
  scope: ReceiptScope,
): Promise<ExistingUpload | null> {
  const [row] = await db
    .select({
      id: receipts.id,
      status: receipts.status,
      organizationId: receipts.organizationId,
      userId: receipts.userId,
    })
    .from(receipts)
    .where(eq(receipts.id, id))
    .limit(1);
  if (!row) {
    // A deleted receipt leaves its ledger rows, whose unique (receipt_id, round) would fail a re-insert.
    const [round] = await db
      .select({ id: ocrRounds.id })
      .from(ocrRounds)
      .where(eq(ocrRounds.receiptId, id))
      .limit(1);
    return round ? { id, status: "failed", mine: false } : null;
  }
  return {
    id: row.id,
    status: row.status,
    mine: row.organizationId === scope.organizationId && row.userId === scope.userId,
  };
}

async function recordCalls(tx: Pick<DbClient, "insert">, calls: readonly OcrCallRow[]) {
  if (calls.length === 0) return;
  await tx
    .insert(ocrCalls)
    .values(
      calls.map((call) => ({
        ...call,
        organizationId: sql`(select ${organization.id} from ${organization} where ${organization.id} = ${call.organizationId})`,
        userId:
          call.userId === null
            ? null
            : sql`(select ${user.id} from ${user} where ${user.id} = ${call.userId})`,
      })),
    )
    // An attempt's calls written twice (a lost COMMIT ack, then the failure path) count once.
    .onConflictDoNothing();
}

export class ReceiptRepo extends Context.Service<
  ReceiptRepo,
  {
    /**
     * Inserts an uploaded receipt straight into `processing` (its file is
     * already stored), records its first round and enqueues the job that
     * reads it, all in one transaction, if the quota allows. There is never a
     * receipt without a job, or a job without its quota.
     */
    /**
     * Who holds an upload id, across all workspaces, for idempotent uploads. `mine` is true only for the
     * same user in the same workspace; callers must not tell anyone more than that.
     */
    readonly findUpload: (
      id: string,
      scope: ReceiptScope,
    ) => Effect.Effect<ExistingUpload | null, DbError>;
    readonly insert: (
      input: {
        id: string;
        scope: ReceiptScope;
        fileName: string;
        imageObjectKey: string;
        /** The stored object's size, counted against `quota.storageBytes`. */
        fileBytes: number;
        fileMeta: ReceiptFileMeta;
        /** One of several files uploaded together. */
        batch?: boolean;
      },
      quota: QuotaGate,
    ) => Effect.Effect<InsertResult, DbError>;
    /**
     * Persists an extraction, its items (in printed order) and the model that produced it, with the date resolved
     * against the upload day and the review reasons computed. Only the
     * current attempt of a `processing` receipt may complete it; null when the
     * receipt is gone or a newer attempt or a final state superseded this one.
     * `calls` are recorded either way, in the same transaction: they were made.
     */
    readonly complete: (
      id: string,
      scope: ReceiptScope,
      attempt: number,
      extraction: ReceiptExtraction,
      model: string,
      calls: readonly OcrCallRow[],
    ) => Effect.Effect<ReceiptWithItems | null, DbError>;
    /**
     * Marks the current attempt failed; false when it is no longer the current
     * `processing` one. `calls` are recorded either way.
     */
    readonly fail: (
      id: string,
      scope: ReceiptScope,
      attempt: number,
      message: string,
      calls: readonly OcrCallRow[],
    ) => Effect.Effect<boolean, DbError>;
    /** Records calls of an attempt that didn't settle the receipt (its job will retry). */
    readonly recordCalls: (calls: readonly OcrCallRow[]) => Effect.Effect<void, DbError>;
    /**
     * Atomically moves a failed (or stale) receipt back to `processing`,
     * records the new round and enqueues its job, if the quota allows.
     */
    readonly claimRetry: (
      id: string,
      scope: ReceiptScope,
      quota: QuotaGate,
    ) => Effect.Effect<RetryClaim, DbError>;
    readonly get: (
      id: string,
      scope: ReceiptScope,
    ) => Effect.Effect<ReceiptWithItems | null, DbError>;
    /**
     * What the polling client needs, without items, `raw_json` or joins. The same scope and the same
     * stale-to-failed rule as `get`.
     */
    readonly status: (
      id: string,
      scope: ReceiptScope,
    ) => Effect.Effect<ReceiptStatusView | null, DbError>;
    /**
     * One page, newest upload first unless `sort` says otherwise. `total` (all matches) is
     * null when the page asks for none.
     */
    readonly list: (
      scope: ReceiptScope,
      filters: ReceiptFilters,
      page: { limit: number; offset: number; total?: boolean; sort?: ReceiptSort },
    ) => Effect.Effect<{ rows: ReceiptSummary[]; total: number | null }, DbError>;
    /** Ids of the receipts matching `filters`, in `sort` order, at most `limit`. */
    readonly matchingIds: (
      scope: ReceiptScope,
      filters: ReceiptFilters,
      limit: number,
      sort?: ReceiptSort,
    ) => Effect.Effect<string[], DbError>;
    readonly counts: (scope: ReceiptScope) => Effect.Effect<ReceiptCounts, DbError>;
    /**
     * The receipts matching `filters`, at most `limit`, without those that hold no data: failed, or
     * still being scanned. `leftOut` counts them. A status filter, or `includeUnread`, keeps them.
     */
    readonly exportRows: (
      scope: ReceiptScope,
      filters: ReceiptFilters,
      page: { limit: number; sort?: ReceiptSort; includeUnread?: boolean },
    ) => Effect.Effect<{ rows: ReceiptExportRow[]; leftOut: number }, DbError>;
    /**
     * Applies user corrections and rechecks only the review reasons the changed fields affect (`editedReasons`),
     * `possible_duplicate` included unless someone dismissed it.
     * Saving a completed receipt also marks it reviewed, as `setReviewed` does. Gives the receipt's new version, or
     * null when nothing matched or the caller may not edit it. Clearing the date clears the calendar. Fails
     * InvalidInput for a date that isn't a real day from 2000 on or is after the day the receipt was uploaded, and
     * for a calendar on a receipt with no date. Fails Conflict while the receipt is still being
     * read, since that round's result would overwrite the edit.
     *
     * `items` replaces the whole list (`editedItems`) and needs a completed receipt. With `version`, which a caller
     * sending items must give, a receipt saved since fails Conflict with the kind `changed`. Notes on the wide event how
     * many lines changed and whether the totals add up.
     */
    readonly update: (
      id: string,
      scope: ReceiptScope,
      patch: ReceiptPatch,
      save?: ReceiptSave,
    ) => Effect.Effect<Date | null, DbError | InvalidInput | Conflict>;
    /**
     * Marks a completed receipt reviewed by the caller (now), or clears that.
     * While impersonating, the admin (`impersonatedBy`) is recorded as the
     * reviewer. False when nothing matched, the receipt isn't completed, or the
     * caller may not edit it. Saving edits sets the flag; a new extraction
     * (`complete`) clears it.
     */
    readonly setReviewed: (
      id: string,
      scope: ReceiptScope,
      reviewed: boolean,
    ) => Effect.Effect<boolean, DbError>;
    /**
     * The next receipt that needs review and that the caller may review: down the list from `id` (newest first),
     * then from the top. Null when none is left.
     */
    readonly nextToReview: (
      id: string,
      scope: ReceiptScope,
    ) => Effect.Effect<string | null, DbError>;
    /**
     * "Not a duplicate": clears `possible_duplicate` and keeps it cleared through rechecks, or undoes
     * that (the check runs again). False when nothing matched, the receipt isn't completed, or the
     * caller may not edit it.
     */
    readonly setDuplicateDismissed: (
      id: string,
      scope: ReceiptScope,
      dismissed: boolean,
    ) => Effect.Effect<boolean, DbError>;
    /**
     * Deletes the receipts the caller may delete (items and group memberships cascade) and
     * enqueues the deletion of their stored files, in one transaction. Others' uploads are
     * skipped for a plain member; other workspaces' ids count as not found. Refuses, deleting
     * nothing, over MAX_BULK_DELETE or when a filter's match count isn't `expected`. `checked`: the
     * caller passed a recent "Confirm it's you"; without it the deletes count towards the person's
     * total (`addToDeleteTotal`) and are refused past it.
     */
    readonly removeMany: (
      scope: ReceiptScope,
      target: DeleteTarget,
      checked?: boolean,
    ) => Effect.Effect<BulkDeleteResult, DbError>;
    /** Object keys, originals included, of every receipt in a workspace. */
    readonly objectKeys: (owner: { organizationId: string }) => Effect.Effect<string[], DbError>;
    readonly usage: (
      subject: UsageSubject,
      window: UsageWindow,
    ) => Effect.Effect<UsageCounts, DbError>;
    /** Bytes of stored files in a workspace (`sumStorage`), read without a lock. */
    readonly storageUsed: (organizationId: string) => Effect.Effect<number, DbError>;
  }
>()("@receipt-ocr/core/ReceiptRepo") {
  static readonly Live = Layer.effect(
    ReceiptRepo,
    Effect.map(Db, ({ use }) => ({
      findUpload: (id, scope) => use((db) => existingUpload(db, id, scope)),
      insert: (
        { id, scope, fileName, imageObjectKey, fileBytes, fileMeta, batch = false },
        quota,
      ) => {
        // Drizzle sends COMMIT only once the callback returns: a failure after
        // this is set may have committed the row.
        let committing = false;
        const storageCap = quota.storageBytes;
        return use((db) =>
          db.transaction(async (tx): Promise<InsertResult> => {
            // The workspace lock also serializes the storage sum below with every other insert
            // into this workspace, so parallel uploads can't each see room for themselves.
            await lockQuota(
              tx,
              scope,
              quota.window.scope === "workspace" || storageCap !== null,
              quota.window.allowanceKeys[0],
            );
            // A retry of this user's upload is answered before the quota is read: it was counted once.
            const taken = await existingUpload(tx, id, scope);
            if (taken) return { kind: "exists", ...taken };
            const verdict = quota.decide(await countUsage(tx, scope, quota.window));
            if (!verdict.allowed) return { kind: "quota", verdict };
            if (storageCap !== null) {
              const used = await sumStorage(tx, scope.organizationId);
              const storage = decideStorage(used, fileBytes, storageCap);
              if (!storage.allowed) return { kind: "storage", verdict: storage };
            }
            const [row] = await tx
              .insert(receipts)
              .values({
                id,
                organizationId: scope.organizationId,
                userId: scope.userId,
                status: "processing",
                fileName,
                imageObjectKey,
                fileBytes,
                fileMeta,
                // Not the column's 'USD' default: nothing has been read yet.
                currency: null,
              })
              .onConflictDoNothing({ target: receipts.id })
              .returning();
            if (!row) {
              // Another user's request with the same id committed after the check above.
              const raced = await existingUpload(tx, id, scope);
              if (!raced) throw new Error("Insert returned no row");
              return { kind: "exists", ...raced };
            }
            await tx.insert(ocrRounds).values({
              receiptId: id,
              organizationId: scope.organizationId,
              userId: scope.userId,
              round: 1,
              plan: quota.window.plan,
              allowanceKey: quota.window.allowanceKeys[0],
            });
            const job = await enqueueJob(
              tx,
              receiptExtractJob(
                {
                  receiptId: id,
                  organizationId: scope.organizationId,
                  userId: scope.userId,
                  round: 1,
                  ...(scope.impersonatedBy ? { impersonatedBy: scope.impersonatedBy } : {}),
                },
                extractPriority(quota.window.plan, batch),
              ),
            );
            if (!("id" in job)) throw new Error("A new receipt already had a live job");
            committing = true;
            return { kind: "inserted", receipt: row, jobId: job.id };
          }),
        ).pipe(
          Effect.mapError((error) =>
            committing
              ? new DbError({ message: error.message, cause: error.cause, atCommit: true })
              : error,
          ),
        );
      },

      complete: (id, scope, attempt, extraction, model, calls) =>
        use((db) =>
          db.transaction(async (tx) => {
            // The duplicate probes below read only committed rows: without this, two copies
            // completing at once each miss the other and neither is flagged.
            await tx.execute(
              sql`select pg_advisory_xact_lock(${LOCK_NAMESPACES.duplicates}, hashtext(${scope.organizationId}))`,
            );
            await recordCalls(tx, calls);
            const [current] = await tx
              .select({ createdAt: receipts.createdAt })
              .from(receipts)
              .where(currentAttempt(id, scope, attempt));
            if (!current) return null;
            const { items: storedItems, ...fields } = storedExtraction(
              extraction,
              uploadDayOf(current.createdAt),
            );
            const itemRows = storedItems.map((item) => ({ ...item, receiptId: id }));
            const bill = {
              ...fields,
              id,
              organizationId: scope.organizationId,
              createdAt: current.createdAt,
            };
            const copy = await tx.execute<{ older: boolean }>(
              sql`select ${hasOlderCopy(bill)} as older`,
            );
            if (copy.rows[0]?.older)
              fields.reviewReasons = [...fields.reviewReasons, POSSIBLE_DUPLICATE];
            const [row] = await tx
              .update(receipts)
              .set({
                ...fields,
                status: "completed",
                rawJson: extraction,
                model,
                errorMessage: null,
                // A review vouched for the previous values, not these.
                reviewedAt: null,
                reviewedBy: null,
                duplicateDismissedAt: null,
                updatedAt: new Date(),
              })
              .where(currentAttempt(id, scope, attempt))
              .returning();
            if (!row) return null;
            // An older upload read late (a retry): the copies added after it are the duplicates.
            await tx.execute(
              sql`update receipts n set review_reasons = array_append(n.review_reasons, ${POSSIBLE_DUPLICATE})
                where n.status = 'completed' and n.duplicate_dismissed_at is null
                  and not (${POSSIBLE_DUPLICATE} = any(n.review_reasons)) and ${isNewerCopyOf(bill, "n")}`,
            );
            await tx.delete(receiptItems).where(eq(receiptItems.receiptId, id));
            const items =
              itemRows.length === 0
                ? []
                : await tx.insert(receiptItems).values(itemRows).returning();
            return { ...row, items };
          }),
        ),

      recordCalls: (calls) => use((db) => recordCalls(db, calls)),

      fail: (id, scope, attempt, message, calls) =>
        use((db) =>
          db.transaction(async (tx) => {
            await recordCalls(tx, calls);
            const rows = await tx
              .update(receipts)
              .set({ status: "failed", errorMessage: message, updatedAt: new Date() })
              .where(currentAttempt(id, scope, attempt))
              .returning({ id: receipts.id });
            return rows.length > 0;
          }),
        ),

      claimRetry: (id, scope, quota) =>
        use(async (db): Promise<RetryClaim> => {
          if (!isReceiptId(id)) return { kind: "not-found" };
          return db.transaction(async (tx): Promise<RetryClaim> => {
            await lockQuota(
              tx,
              scope,
              quota.window.scope === "workspace",
              quota.window.allowanceKeys[0],
            );
            const verdict = quota.decide(await countUsage(tx, scope, quota.window));
            if (!verdict.allowed) return { kind: "quota", verdict };
            const now = new Date();
            const [claimed] = await tx
              .update(receipts)
              .set({
                status: "processing",
                errorMessage: null,
                attempts: sql`${receipts.attempts} + 1`,
                lastAttemptAt: now,
                updatedAt: now,
              })
              .where(
                and(
                  writable(id, scope),
                  or(eq(receipts.status, "failed"), isStale),
                  lt(receipts.attempts, MAX_EXTRACTION_ATTEMPTS),
                ),
              )
              .returning({ attempts: receipts.attempts });
            if (claimed) {
              const round = claimed.attempts;
              await tx.insert(ocrRounds).values({
                receiptId: id,
                organizationId: scope.organizationId,
                userId: scope.userId,
                round,
                plan: quota.window.plan,
                allowanceKey: quota.window.allowanceKeys[0],
              });
              // A job still live for an older round can no longer write (the
              // round fences it); end it so the new round's job can be enqueued.
              await tx
                .update(jobs)
                .set({
                  state: "cancelled",
                  lastErrorKind: "superseded",
                  lastErrorAt: now,
                  finishedAt: now,
                  lockedBy: null,
                  lockedUntil: null,
                  updatedAt: now,
                })
                .where(
                  // The claim above only matched a failed or stale receipt, so by
                  // `liveReceiptJob` none of these is live any more (an orphan, or an
                  // older round's leftover); they still hold the unique index.
                  sql`${jobs.receiptId} = ${id} and jobs.kind like 'receipt.%' and jobs.state in ('queued', 'running')`,
                );
              const job = await enqueueJob(
                tx,
                receiptExtractJob(
                  {
                    receiptId: id,
                    organizationId: scope.organizationId,
                    userId: scope.userId,
                    round,
                    ...(scope.impersonatedBy ? { impersonatedBy: scope.impersonatedBy } : {}),
                  },
                  // A retry is one receipt someone asked for, even if it came in a batch.
                  extractPriority(quota.window.plan, false),
                ),
              );
              if (!("id" in job)) throw new Error("The new round's job collided with a live one");
              return { kind: "claimed", round, jobId: job.id };
            }
            const [existing] = await tx
              .select({ attempts: receipts.attempts })
              .from(receipts)
              .where(writable(id, scope));
            if (!existing) return { kind: "not-found" };
            return existing.attempts >= MAX_EXTRACTION_ATTEMPTS
              ? { kind: "attempts-exhausted" }
              : { kind: "not-retryable" };
          });
        }),

      get: (id, scope) =>
        use(async (db) => {
          if (!isReceiptId(id)) return null;
          const row = await db.query.receipts.findFirst({
            where: inScope(id, scope),
            // Customers never see the raw reply or which model read it.
            columns: { rawJson: false, model: false },
            with: {
              // Then insertion order (an edit inserts the whole list again): a receipt completed by code that wrote
              // no position has every line at 0.
              items: { orderBy: [asc(receiptItems.position), sql`ctid`] },
              reviewer: { columns: { name: true } },
              uploader: { columns: { name: true } },
            },
          });
          if (!row) return null;
          const checked = { ...row, items: withLineChecks(row.items, row.currency) };
          if (row.status === "completed" && row.reviewReasons.includes(POSSIBLE_DUPLICATE)) {
            const found = await db.execute<{ id: string | null }>(
              sql`select ${oldestCopyOf("r")} as id from receipts r where r.id = ${id}::uuid`,
            );
            return { ...checked, duplicateOf: found.rows[0]?.id ?? null };
          }
          if (!isStaleCandidate(row)) return checked;
          const [live] = await db
            .select({ id: jobs.id })
            .from(jobs)
            .where(and(eq(jobs.receiptId, id), liveReceiptJob("jobs")))
            .limit(1);
          return live
            ? checked
            : { ...checked, status: "failed" as const, errorMessage: STALE_MESSAGE };
        }),

      status: (id, scope) =>
        use(async (db) => {
          if (!isReceiptId(id)) return null;
          const [row] = await db
            .select({
              id: receipts.id,
              status: receipts.status,
              merchant: receipts.merchant,
              total: receipts.total,
              errorMessage: receipts.errorMessage,
              updatedAt: receipts.updatedAt,
            })
            .from(receipts)
            .where(inScope(id, scope))
            .limit(1);
          if (!row || !isStaleCandidate(row)) return row ?? null;
          const [live] = await db
            .select({ id: jobs.id })
            .from(jobs)
            .where(and(eq(jobs.receiptId, id), liveReceiptJob("jobs")))
            .limit(1);
          return live ? row : { ...row, status: "failed" as const, errorMessage: STALE_MESSAGE };
        }),

      list: (scope, filters, page) =>
        use(async (db) => {
          const where = filterWhere(scope, filters);
          const [rows, totals] = await Promise.all([
            db
              .select({
                ...summaryColumns,
                retryAt: retryAtColumn,
                uploaderName: uploaderNameColumn,
                reviewerName: reviewerNameColumn,
              })
              .from(receipts)
              .where(where)
              .orderBy(...sortOrder(page.sort ?? NEWEST_FIRST))
              .limit(page.limit)
              .offset(page.offset),
            page.total === false ? null : db.select({ value: count() }).from(receipts).where(where),
          ]);
          return {
            rows: rows.map((row) => ({
              ...toSummary(row),
              retryAt: row.retryAt ? new Date(row.retryAt) : null,
            })),
            total: totals ? (totals[0]?.value ?? 0) : null,
          };
        }),

      matchingIds: (scope, filters, limit, sort = NEWEST_FIRST) =>
        use(async (db) => {
          const rows = await db
            .select({ id: receipts.id })
            .from(receipts)
            .where(filterWhere(scope, filters))
            .orderBy(...sortOrder(sort))
            .limit(limit);
          return rows.map((row) => row.id);
        }),

      counts: (scope) =>
        use(async (db) => {
          const [row] = await db
            .select({
              total: sql<number>`count(*)::int`,
              needsReview: sql<number>`(count(*) filter (where ${needsReview}))::int`,
              failed: sql<number>`(count(*) filter (where ${effectiveStatus} = 'failed'))::int`,
              inFlight: sql<number>`(count(*) filter (where ${effectiveStatus} in ('uploaded', 'processing')))::int`,
            })
            .from(receipts)
            .where(eq(receipts.organizationId, scope.organizationId));
          return {
            total: row?.total ?? 0,
            needsReview: row?.needsReview ?? 0,
            failed: row?.failed ?? 0,
            inFlight: row?.inFlight ?? 0,
          };
        }),

      exportRows: (scope, filters, { limit, sort = NEWEST_FIRST, includeUnread = false }) =>
        use(async (db) => {
          const match = filterWhere(scope, filters);
          // Any status filter already decides whether unread ones are in.
          const leaveOut = !includeUnread && !filters.status;
          const exported = db
            .select({
              ...summaryColumns,
              subtotal: receipts.subtotal,
              tax: receipts.tax,
              tip: receipts.tip,
              discount: receipts.discount,
              serviceCharge: receipts.serviceCharge,
              invoiceNumber: receipts.invoiceNumber,
              merchantTaxId: receipts.merchantTaxId,
              uploaderName: uploaderNameColumn,
              reviewerName: reviewerNameColumn,
              // Qualified by hand: Drizzle renders columns unqualified in a single-table select.
              itemCount: sql<number>`(select count(*)::int from receipt_items where receipt_items.receipt_id = receipts.id)`,
              groups: sql<
                string[]
              >`array(select g.name from receipt_group_members m join receipt_groups g on g.id = m.group_id where m.receipt_id = receipts.id and g.organization_id = ${scope.organizationId} order by lower(g.name))`,
            })
            .from(receipts)
            .where(leaveOut ? and(match, eq(receipts.status, "completed")) : match)
            .orderBy(...sortOrder(sort))
            .limit(limit);
          const [rows, unread] = await Promise.all([
            exported,
            leaveOut
              ? db
                  .select({ value: count() })
                  .from(receipts)
                  .where(and(match, ne(receipts.status, "completed")))
              : null,
          ]);
          return {
            rows: rows.map((row) => ({ ...row, ...toSummary(row) })),
            leftOut: unread?.[0]?.value ?? 0,
          };
        }),

      update: (id, scope, patch, { items: sentItems, version } = {}) => {
        const date = patch.receiptDate;
        if (date != null && parseReceiptDate(date) !== date) {
          return Effect.fail(
            new InvalidInput({ message: "Enter a real date from 2000 on, as YYYY-MM-DD." }),
          );
        }
        return Effect.flatMap(
          use(async (db) => {
            if (!isReceiptId(id)) return false;
            return db.transaction(async (tx) => {
              // Locked: the reasons are computed from this row and must match what is written.
              const [row] = await tx
                .select()
                .from(receipts)
                .where(writable(id, scope))
                .for("update");
              if (!row) return false;
              const reading = row.status === "uploaded" || row.status === "processing";
              if (reading) {
                // `complete` writes every field. A stale round has no live job left to do that.
                const [read] = await tx
                  .select({ stale: isStale })
                  .from(receipts)
                  .where(eq(receipts.id, id));
                if (!read?.stale) return "still-reading" as const;
              }
              if (version && version.getTime() !== row.updatedAt.getTime()) {
                return "changed" as const;
              }
              const completed = row.status === "completed";
              // A later Try again would overwrite them.
              if (sentItems && !completed) return "not-read" as const;
              if (date != null && date > latestReceiptDay(row.createdAt)) {
                return "date-after-upload" as const;
              }
              const changes: ReceiptPatch = Object.fromEntries(
                Object.entries(patch).filter(([, v]) => v !== undefined),
              );
              if (changes.receiptDate === null) changes.receiptDateCalendar = null;
              const nextDate =
                changes.receiptDate === undefined ? row.receiptDate : changes.receiptDate;
              if (changes.receiptDateCalendar && nextDate === null) {
                return "calendar-without-date" as const;
              }
              const changed = new Set<string>(
                (Object.keys(changes) as (keyof ReceiptPatch)[]).filter(
                  (key) => changes[key] !== row[key],
                ),
              );
              const stored = await tx
                .select()
                .from(receiptItems)
                .where(eq(receiptItems.receiptId, id))
                .orderBy(asc(receiptItems.position), sql`ctid`);
              const edited = sentItems ? editedItems(stored, sentItems) : null;
              if (edited) {
                changed.add("items");
                await tx.delete(receiptItems).where(eq(receiptItems.receiptId, id));
                if (edited.rows.length > 0) {
                  await tx
                    .insert(receiptItems)
                    .values(edited.rows.map((line) => ({ ...line, receiptId: id })));
                }
              }
              const items = edited?.rows ?? stored;
              const next = { ...row, ...changes };
              let reasons = row.reviewReasons;
              if (completed) {
                reasons = editedReasons(row.reviewReasons, { ...next, items }, changed);
                if (!row.duplicateDismissedAt && BILL_FIELDS.some((key) => changed.has(key))) {
                  const copy = await tx.execute<{ older: boolean }>(
                    sql`select ${hasOlderCopy(next)} as older`,
                  );
                  reasons = reasons.filter((reason) => reason !== POSSIBLE_DUPLICATE);
                  if (copy.rows[0]?.older) reasons.push(POSSIBLE_DUPLICATE);
                }
              }
              const updatedAt = new Date();
              await tx
                .update(receipts)
                .set({
                  ...changes,
                  reviewReasons: reasons,
                  ...(completed ? reviewedBy(scope) : {}),
                  // Stored as the failure it reads as: bumping updated_at on a row still marked
                  // processing would make it look live again and block Retry until it went stale.
                  ...(reading ? { status: "failed" as const, errorMessage: STALE_MESSAGE } : {}),
                  updatedAt,
                })
                .where(and(eq(receipts.id, id), eq(receipts.organizationId, scope.organizationId)));
              return {
                version: updatedAt,
                edit: {
                  totals_mismatch_before: row.reviewReasons.includes(TOTALS_MISMATCH),
                  totals_mismatch_after: reasons.includes(TOTALS_MISMATCH),
                  lines_mismatch_before: linesMismatch({ ...row, items: stored }),
                  lines_mismatch_after: linesMismatch({ ...next, items }),
                  ...edited?.edits,
                },
              };
            });
          }),
          (result): Effect.Effect<Date | null, InvalidInput | Conflict> => {
            switch (result) {
              case false:
                return Effect.succeed(null);
              case "still-reading":
                return Effect.fail(new Conflict({ message: STILL_READING_MESSAGE }));
              case "changed":
                return Effect.fail(new Conflict({ message: CHANGED_MESSAGE, kind: "changed" }));
              case "not-read":
                return Effect.fail(
                  new Conflict({ message: "Lines can be edited once the receipt has been read." }),
                );
              case "date-after-upload":
                return Effect.fail(
                  new InvalidInput({
                    message: "The date can't be after the day the receipt was uploaded.",
                  }),
                );
              case "calendar-without-date":
                return Effect.fail(
                  new InvalidInput({ message: "Set the date before its calendar." }),
                );
              default:
                return Effect.as(annotateEvent({ receipt_edit: result.edit }), result.version);
            }
          },
        );
      },

      setReviewed: (id, scope, reviewed) =>
        use(async (db) => {
          if (!isReceiptId(id)) return false;
          const rows = await db
            .update(receipts)
            .set(reviewed ? reviewedBy(scope) : { reviewedAt: null, reviewedBy: null })
            .where(and(writable(id, scope), eq(receipts.status, "completed")))
            .returning({ id: receipts.id });
          return rows.length > 0;
        }),

      nextToReview: (id, scope) =>
        use(async (db) => {
          if (!isReceiptId(id)) return null;
          const waiting = and(
            eq(receipts.organizationId, scope.organizationId),
            ne(receipts.id, id),
            needsReview,
            ownUnlessManager(scope),
          );
          const newest = sql`order by ${receipts.createdAt} desc, ${receipts.id} desc limit 1`;
          // coalesce runs the second only when the first finds none.
          const found = await db.execute<{ id: string | null }>(
            sql`select coalesce(
              (select ${receipts.id} from ${receipts} where ${waiting}
                and (${receipts.createdAt}, ${receipts.id}) <
                  (select c.created_at, c.id from receipts c where c.id = ${id}::uuid and c.organization_id = ${scope.organizationId})
                ${newest}),
              (select ${receipts.id} from ${receipts} where ${waiting} ${newest})
            ) as id`,
          );
          return found.rows[0]?.id ?? null;
        }),

      setDuplicateDismissed: (id, scope, dismissed) =>
        use(async (db) => {
          if (!isReceiptId(id)) return false;
          const rows = await db
            .update(receipts)
            .set(
              dismissed
                ? {
                    duplicateDismissedAt: sql`now()`,
                    reviewReasons: sql`array_remove(${receipts.reviewReasons}, ${POSSIBLE_DUPLICATE})`,
                  }
                : {
                    duplicateDismissedAt: null,
                    // Qualified by hand, as in `get`.
                    reviewReasons: sql`case when ${rowHasOlderCopy("receipts")} and not (${POSSIBLE_DUPLICATE} = any(receipts.review_reasons)) then array_append(receipts.review_reasons, ${POSSIBLE_DUPLICATE}) else receipts.review_reasons end`,
                  },
            )
            .where(and(writable(id, scope), eq(receipts.status, "completed")))
            .returning({ id: receipts.id });
          return rows.length > 0;
        }),

      removeMany: (scope, target, checked = false) =>
        use(async (db): Promise<BulkDeleteResult> => {
          const ids =
            "filters" in target ? null : [...new Set(target.ids.map((id) => id.toLowerCase()))];
          const match = filterWhere(
            scope,
            "filters" in target ? { ...target.filters, ids: undefined } : { ids: ids ?? [] },
          );
          const mine = ownUnlessManager(scope);
          const deleting = db.transaction(async (tx): Promise<BulkDeleteResult> => {
            const [counted] = await tx
              .select({
                matched: sql<number>`count(*)::int`,
                deletable: mine
                  ? sql<number>`(count(*) filter (where ${mine}))::int`
                  : sql<number>`count(*)::int`,
              })
              .from(receipts)
              .where(match);
            const matched = counted?.matched ?? 0;
            const deletable = counted?.deletable ?? 0;
            if ("expected" in target && matched !== target.expected) {
              return { kind: "changed", matched };
            }
            if (deletable > MAX_BULK_DELETE) return { kind: "too-many", deletable };
            const locked =
              deletable === 0
                ? []
                : await tx
                    .select({
                      id: receipts.id,
                      failed: sql<boolean>`${effectiveStatus} = 'failed'`,
                      needsReview: sql<boolean>`(${needsReview})`,
                      recent: sql<boolean>`${receipts.createdAt} > now() - interval '24 hours'`,
                    })
                    .from(receipts)
                    .where(and(match, mine))
                    .orderBy(receipts.id)
                    .for("update");
            const { ids: deleted, keys } = await deleteLockedReceipts(
              tx,
              locked.map((row) => row.id),
            );
            // Rows can change between the count and the delete (read committed). A filter
            // delete must remove exactly what was confirmed; and never more than one job's keys.
            if (
              deleted.length > MAX_BULK_DELETE ||
              ("expected" in target && deleted.length !== deletable)
            ) {
              throw new ListChanged(matched);
            }
            const jobId = await enqueueFileDeletes(tx, keys, scope.organizationId);
            if (deleted.length > 0) {
              if (checked) await restartDeleteTotal(tx, scope.userId);
              else if (!(await addToDeleteTotal(tx, scope.userId, deleted.length))) {
                throw new DeleteTotalReached();
              }
            }
            return {
              kind: "deleted",
              deleted,
              skipped: Math.max(0, matched - deleted.length),
              notFound: ids ? Math.max(0, ids.length - matched) : 0,
              jobId,
              breakdown: {
                failed: locked.filter((row) => row.failed).length,
                needsReview: locked.filter((row) => row.needsReview).length,
                recent: locked.filter((row) => row.recent).length,
              },
            };
          });
          try {
            return await deleting;
          } catch (error) {
            if (error instanceof ListChanged) return { kind: "changed", matched: error.matched };
            if (error instanceof DeleteTotalReached) return { kind: "unchecked" };
            throw error;
          }
        }),

      objectKeys: (owner) =>
        use(async (db) => {
          const rows = await db
            .select({ key: receipts.imageObjectKey, original: receiptOriginals.objectKey })
            .from(receipts)
            .leftJoin(receiptOriginals, eq(receiptOriginals.receiptId, receipts.id))
            .where(eq(receipts.organizationId, owner.organizationId));
          return rows.flatMap((row) => [row.key, row.original].filter((key) => key !== null));
        }),

      usage: (subject, window) => use((db) => countUsage(db, subject, window)),
      storageUsed: (organizationId) => use((db) => sumStorage(db, organizationId)),
    })),
  );
}
