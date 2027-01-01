import { relations, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import pg from "pg";
import {
  account,
  invitation,
  member,
  organization,
  passkey,
  rateLimit,
  session,
  twoFactor,
  user,
  verification,
} from "./auth-schema";

export * from "./auth-schema";
// Re-export query operators so consumers use THIS package's drizzle-orm
// instance (avoids duplicate-instance type conflicts with isolated installs).
export {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
export { alias } from "drizzle-orm/pg-core";

export const receiptStatus = pgEnum("receipt_status", [
  "uploaded",
  "processing",
  "completed",
  "failed",
]);

/**
 * The key a printed identifier (bill number, seller tax id) matches on: NFKC, Devanagari digits as
 * ASCII, then ASCII letters and digits only, upper case; null when nothing is left. All literals,
 * so a query using it can use `receipts_org_invoice_key_idx`. Needs a UTF8 database.
 */
export const identifierKey = (value: SQL | AnyPgColumn) =>
  sql`nullif(upper(regexp_replace(translate(normalize(${value}, NFKC), '०१२३४५६७८९', '0123456789'), '[^0-9A-Za-z]+', '', 'g')), '')`;

/** Facts about a stored receipt file, read from its bytes at upload (never from the client). */
export type ReceiptFileMeta = {
  /** The sniffed media type it was stored with. */
  contentType: string;
  /** Pixel size, for images whose header gave one. */
  width?: number;
  height?: number;
};

/** Upload plus retries; `receipts_attempts_check` enforces it. */
export const MAX_EXTRACTION_ATTEMPTS = 3;

export const receipts = pgTable(
  "receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The workspace that owns this receipt. Every member of it can read it. */
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /**
     * Who uploaded it. Kept for attribution — it does NOT scope visibility.
     * Null once that user is deleted: the receipt stays with its workspace.
     */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    merchant: text("merchant"),
    /**
     * The transaction day in AD, a plain calendar date (no time zone), read as
     * `YYYY-MM-DD`. Null when none was read or it failed the plausibility check.
     */
    receiptDate: date("receipt_date", { mode: "string" }),
    /**
     * The calendar the receipt printed its date in: 'gregory' | 'bikram-sambat'. Null when unknown (no date, or
     * read before printed dates were kept); readers treat it as 'gregory'. BS is derived from `receipt_date`, never
     * stored.
     */
    receiptDateCalendar: text("receipt_date_calendar"),
    category: text("category"),
    /** ISO 4217, upper case. Null = not read: amounts show without a symbol. Inserts set null, not this default. */
    currency: text("currency").default("USD"),
    subtotal: numeric("subtotal", { precision: 12, scale: 2 }),
    tax: numeric("tax", { precision: 12, scale: 2 }),
    tip: numeric("tip", { precision: 12, scale: 2 }),
    /** Document-level discounts (EN 16931 BT-107), a positive amount taken off the total. */
    discount: numeric("discount", { precision: 12, scale: 2 }),
    /** Document-level charges such as a restaurant service charge (BT-108). */
    serviceCharge: numeric("service_charge", { precision: 12, scale: 2 }),
    total: numeric("total", { precision: 12, scale: 2 }),
    /** The seller's bill or invoice number as printed (BT-1). Not unique: two bills may share one. */
    invoiceNumber: text("invoice_number"),
    /** The seller's tax registration number as printed: PAN, VAT, GSTIN (BT-31). Can be personal data. */
    merchantTaxId: text("merchant_tax_id"),
    /** The model's own overall score. A hint only: "needs review" reads `review_reasons`. */
    confidence: numeric("confidence", { precision: 5, scale: 4 }),
    /**
     * Codes of the checks that failed (`REVIEW_REASONS` in core). Needs review =
     * completed, non-empty and not reviewed. No CHECK on the values, so a new code needs no migration.
     */
    reviewReasons: text("review_reasons")
      .array()
      .notNull()
      .default(sql`'{}'`),
    status: receiptStatus("status").notNull().default("uploaded"),
    /** Original upload name; kept outside raw_json, which extraction overwrites. */
    fileName: text("file_name"),
    imageObjectKey: text("image_object_key"),
    /**
     * Size of the stored file, counted against the workspace's storage cap. Null for receipts
     * stored before it was recorded, until the backfill job reads the object's size, and for
     * those whose object is missing.
     */
    fileBytes: integer("file_bytes"),
    /** What was known about the file at upload. Null for older receipts. */
    fileMeta: jsonb("file_meta").$type<ReceiptFileMeta>(),
    // Which storage credentials the image was written with: "managed" | "byok".
    storageSource: text("storage_source").notNull().default("managed"),
    rawJson: jsonb("raw_json"),
    errorMessage: text("error_message"),
    /** Extraction attempts so far (1 = the upload itself); retries are capped on this. */
    attempts: integer("attempts").notNull().default(1),
    /** When the latest retry started. Written, not read: quota counts the ledger. */
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    /** `provider:model` that produced the extraction; null until one has. */
    model: text("model"),
    /** When someone confirmed the extraction looks right; a new extraction clears it. */
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "set null" }),
    /**
     * When someone said this isn't a duplicate: the `possible_duplicate` check skips it from then
     * on. A new extraction clears it.
     */
    duplicateDismissedAt: timestamp("duplicate_dismissed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The set-null on account delete; partial because most receipts are never reviewed.
    index("receipts_reviewed_by_idx")
      .on(table.reviewedBy)
      .where(sql`reviewed_by is not null`),
    // A user's uploads, and the set-null on account delete.
    index("receipts_user_created_at_idx").on(table.userId, table.createdAt),
    // Admin upload charts and counts across workspaces.
    index("receipts_created_at_idx").on(table.createdAt),
    // History lists a workspace newest-first; this index serves that directly.
    index("receipts_org_created_at_idx").on(table.organizationId, table.createdAt),
    // History's date filters and date ranges within a workspace.
    index("receipts_org_receipt_date_idx").on(table.organizationId, table.receiptDate),
    // The possible-duplicate check: copies of one bill share a bill number and seller tax id.
    index("receipts_org_invoice_key_idx")
      .on(table.organizationId, identifierKey(table.invoiceNumber))
      .where(sql`invoice_number is not null and merchant_tax_id is not null`),
    // Not before 2000, and at most a day after the UTC upload day (time zones):
    // a misread or Bikram Sambat year stored as AD fails this. The dashboard's
    // created_at scan bound relies on the upper limit.
    check(
      "receipts_receipt_date_check",
      sql`receipt_date >= '2000-01-01' and receipt_date <= (created_at at time zone 'UTC')::date + 1`,
    ),
    check("receipts_currency_check", sql`currency ~ '^[A-Z]{3}$'`),
    check("receipts_attempts_check", sql.raw(`attempts between 1 and ${MAX_EXTRACTION_ATTEMPTS}`)),
    // One column per check, so code that doesn't write a column can't violate one.
    check(
      "receipts_receipt_date_calendar_check",
      sql`receipt_date_calendar in ('gregory', 'bikram-sambat')`,
    ),
    check("receipts_invoice_number_check", sql`char_length(invoice_number) between 1 and 64`),
    check("receipts_merchant_tax_id_check", sql`char_length(merchant_tax_id) between 1 and 32`),
    check("receipts_discount_check", sql`discount >= 0`),
    check("receipts_service_charge_check", sql`service_charge >= 0`),
    check("receipts_file_bytes_check", sql`file_bytes >= 0`),
  ],
).enableRLS();

/** One corner of a crop, 0..1 across the photo, from its top left. */
export type PhotoCorner = { x: number; y: number };

/**
 * The full photo a cropped, turned or filtered receipt was made from, kept only while the admin
 * setting `originals` applies. At most one per receipt, deleted 90 days after it was stored.
 *
 * The foreign key has no cascade on purpose: a receipt can't be deleted while this row exists, so
 * every delete path has to take the object key and queue the file's deletion first
 * (`takeOriginals` in core), or it fails.
 */
export const receiptOriginals = pgTable(
  "receipt_originals",
  {
    receiptId: uuid("receipt_id")
      .primaryKey()
      .references(() => receipts.id),
    objectKey: text("object_key").notNull(),
    /** Not counted against the workspace's storage cap. */
    bytes: integer("bytes").notNull(),
    /** Pixel size of the stored photo, read from its bytes. */
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    /**
     * The crop, from the photo's own top-left corner clockwise, before `rotation`. The whole
     * photo when it was only turned or filtered.
     */
    corners: jsonb("corners").$type<PhotoCorner[]>().notNull(),
    /** Clockwise degrees the receipt was turned by. */
    rotation: smallint("rotation").notNull(),
    /** The look filter's id: `original` (none), `enhance`, `grey` or `bw`. */
    filter: text("filter").notNull(),
    /**
     * Who placed the corners: `automatic`, `adjusted`, `manual` or `none` (`originalEditSchema` in
     * core, which checks it). No check here, so another way to crop needs no migration.
     */
    cropSource: text("crop_source").notNull(),
    /** The photo was open in review before it was sent, so a person let these corners stand. */
    seen: boolean("seen").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The daily purge's range scan.
    index("receipt_originals_created_at_idx").on(table.createdAt),
    check("receipt_originals_size_check", sql`bytes > 0 and width > 0 and height > 0`),
    check("receipt_originals_rotation_check", sql`rotation in (0, 90, 180, 270)`),
  ],
).enableRLS();

export const receiptItems = pgTable(
  "receipt_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    receiptId: uuid("receipt_id")
      .notNull()
      .references(() => receipts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** A count or a weight (1.25 kg). */
    quantity: numeric("quantity", { precision: 12, scale: 3, mode: "number" }).notNull().default(1),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }),
    totalPrice: numeric("total_price", { precision: 12, scale: 2 }),
    confidence: numeric("confidence", { precision: 5, scale: 4 }),
    /** Printed order, from 0. Items are read `ORDER BY position, ctid`: insertion order breaks ties. */
    position: smallint("position").notNull().default(0),
  },
  (table) => [
    // Loading a receipt's items and the cascade delete both look up by receipt.
    index("receipt_items_receipt_id_idx").on(table.receiptId),
    check("receipt_items_quantity_check", sql`quantity > 0`),
    check("receipt_items_position_check", sql`position >= 0`),
  ],
).enableRLS();

/**
 * Append-only usage ledger, two tables. `ocr_rounds` gets a row when an
 * upload or retry is accepted, before any model call, under the quota check;
 * `ocr_calls` gets a row per model call when the round ends. Quota, the global
 * cap and cost count from these, never from `receipts`, so deleting a receipt
 * or a workspace changes none of them. Deleting a workspace or account
 * unlinks the rows (set null) instead of removing them. No free text: nothing
 * here can hold receipt contents or provider messages.
 */
export const ocrRounds = pgTable(
  "ocr_rounds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // No FK: the ledger outlives the receipt.
    receiptId: uuid("receipt_id").notNull(),
    organizationId: text("organization_id").references(() => organization.id, {
      onDelete: "set null",
    }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** `receipts.attempts` it started: 1 = the upload, 2+ = retries. */
    round: smallint("round").notNull(),
    /**
     * The workspace's plan when the round was accepted, i.e. the allowance it
     * draws from, so a Free round never uses up a Pro allowance nor the reverse.
     */
    plan: text("plan").notNull().default("free"),
    /**
     * On a Free round, a keyed hash of the workspace owner's mailbox (core's `allowanceKeys`), so
     * one owner's Free rounds count together after the workspace or account is gone. The daily
     * purge clears it once no quota window can read it. Null on Pro.
     */
    allowanceKey: text("allowance_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("ocr_rounds_receipt_round_idx").on(table.receiptId, table.round),
    // The burst minute, user-scoped windows, and a user's rounds in deleted workspaces.
    index("ocr_rounds_user_created_at_idx").on(table.userId, table.createdAt),
    // Global cap and the per-plan daily pool.
    index("ocr_rounds_created_at_idx").on(table.createdAt),
    // Workspace-scoped day and month windows, and the set-null when a workspace is deleted.
    index("ocr_rounds_org_created_at_idx").on(table.organizationId, table.createdAt),
    // An owner's Free rounds, whichever workspace they were made in.
    index("ocr_rounds_allowance_key_created_at_idx")
      .on(table.allowanceKey, table.createdAt)
      .where(sql`allowance_key is not null`),
    check("ocr_rounds_plan_check", sql`plan in ('free', 'pro')`),
  ],
).enableRLS();

/**
 * Allowed `ocr_calls.status` values: "ok", the AI failure kinds (kept in step
 * with `OCR_FAILURE_KINDS` in packages/ai by a core test), and
 * "storage-error" for a round that failed before any model was called.
 */
export const OCR_CALL_STATUSES = [
  "ok",
  "timeout",
  "rate-limited",
  "provider-error",
  "invalid-output",
  "bad-image",
  "not-configured",
  "refused",
  "unsupported-file",
  "storage-error",
] as const;

/**
 * One row per model call, success or failure, written when its round ends. A
 * round that failed before calling any model gets one row with a null model,
 * so it stops reading as in flight.
 */
export const ocrCalls = pgTable(
  "ocr_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // No FK: deleting a receipt must not erase what its calls cost.
    receiptId: uuid("receipt_id").notNull(),
    organizationId: text("organization_id").references(() => organization.id, {
      onDelete: "set null",
    }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** `receipts.attempts` at the time: 1 = the upload, 2+ = retries. */
    round: smallint("round").notNull(),
    /** Which automatic attempt of the round's job made the call (1 = first). */
    jobAttempt: smallint("job_attempt").notNull().default(1),
    /** Position in the chain: 0 = primary, >0 = a fallback. */
    step: smallint("step").notNull(),
    /** `provider:model`; null when the round failed before calling a model. */
    model: text("model"),
    provider: text("provider"),
    /** One of `OCR_CALL_STATUSES`. */
    status: text("status").notNull(),
    latencyMs: integer("latency_ms").notNull(),
    // Null = the provider didn't report it (timeout, API error), not zero.
    inputTokens: integer("input_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    cacheWriteTokens: integer("cache_write_tokens"),
    /** Includes reasoning tokens. */
    outputTokens: integer("output_tokens"),
    reasoningTokens: integer("reasoning_tokens"),
    /** Priced when written, never recomputed; null = unknown. Sum as bigint. */
    costMicroUsd: integer("cost_micro_usd"),
    /** `from` of the price row used. */
    priceFrom: text("price_from"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Workspace usage.
    index("ocr_calls_org_created_at_idx").on(table.organizationId, table.createdAt),
    // Admin windows.
    index("ocr_calls_created_at_idx").on(table.createdAt),
    // The set-null when an account is deleted.
    index("ocr_calls_user_id_idx").on(table.userId),
    // A receipt's calls and the quota's "was this round read" lookup. Unique, so
    // an attempt's calls written twice (e.g. a lost COMMIT ack, then the
    // failure path) are billed once, while each automatic retry keeps its own.
    uniqueIndex("ocr_calls_receipt_round_attempt_step_idx").on(
      table.receiptId,
      table.round,
      table.jobAttempt,
      table.step,
    ),
    check(
      "ocr_calls_status_check",
      sql.raw(`status in (${OCR_CALL_STATUSES.map((s) => `'${s}'`).join(", ")})`),
    ),
  ],
).enableRLS();

/**
 * Background job states. `queued` includes "waiting to retry" (`run_at` in
 * the future); a failed attempt goes back to `queued` or on to `dead`.
 */
export const jobState = pgEnum("job_state", [
  "queued",
  "running",
  "succeeded",
  "dead",
  "cancelled",
]);

/** Job states that still hold their idempotency key and their receipt. */
const LIVE_JOB = sql`state in ('queued', 'running')`;

/**
 * The durable job queue (`packages/core/src/jobs`). Claimed with
 * `FOR UPDATE SKIP LOCKED` under a lease; every write after the claim is
 * fenced on `locked_by` and `state = 'running'`, so a worker whose lease
 * expired changes nothing. No free text: `last_error_kind` is a short code and
 * payloads hold ids only, never receipt contents. Storage parameters
 * (fillfactor, autovacuum) are set by hand at the end of the baseline migration;
 * drizzle-kit can't express them.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    state: jobState("state").notNull().default("queued"),
    /** Lower runs first: 0-1 one receipt, 4-5 batch (Pro first in each), 9-10 maintenance and mail. */
    priority: smallint("priority").notNull().default(0),
    payload: jsonb("payload").notNull(),
    idempotencyKey: text("idempotency_key"),
    // No FK: the job record outlives a deleted receipt or workspace.
    receiptId: uuid("receipt_id"),
    organizationId: text("organization_id"),
    /** The owner, for the per-user running cap. Unlinked when the account is deleted. */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** Incremented at claim, so a job that crashes its worker still runs out of attempts. */
    attempts: smallint("attempts").notNull().default(0),
    maxAttempts: smallint("max_attempts").notNull(),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    /** Worker id holding the lease. */
    lockedBy: text("locked_by"),
    /** Lease end; deliberately unindexed so heartbeats stay HOT updates. */
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastErrorKind: text("last_error_kind"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
    /** The last five attempts: `{n, at, ms, outcome, kind?, worker}`. */
    attemptLog: jsonb("attempt_log")
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // The claim: only runnable rows, in claim order.
    index("jobs_runnable_idx")
      .on(table.priority, table.runAt)
      .where(sql`state = 'queued'`),
    // The reaper and per-owner running counts: a small set.
    index("jobs_running_idx")
      .on(table.userId)
      .where(sql`state = 'running'`),
    // The set-null when an account is deleted (finished jobs included).
    index("jobs_user_id_idx").on(table.userId),
    // One live job per key; a finished job frees its key.
    uniqueIndex("jobs_idempotency_idx").on(table.idempotencyKey).where(LIVE_JOB),
    // At most one live job per receipt.
    uniqueIndex("jobs_receipt_live_idx")
      .on(table.receiptId)
      .where(sql`state in ('queued', 'running') and kind like 'receipt.%'`),
    // Admin lists and retention.
    index("jobs_state_finished_idx").on(table.state, table.finishedAt),
    index("jobs_org_created_idx").on(table.organizationId, table.createdAt),
    // The admin jobs list, newest first.
    index("jobs_created_at_idx").on(table.createdAt),
    check("jobs_attempts_check", sql`attempts >= 0 and max_attempts >= 1`),
    // A code such as `rate-limited` or `lease-expired`, never a message.
    check("jobs_last_error_kind_check", sql`last_error_kind ~ '^[a-z0-9.-]{1,40}$'`),
  ],
).enableRLS();

/**
 * Pauses and cooldowns, one row per scope: `queue`, `kind:<kind>` or
 * `provider:<id>`. A row applies while `until` is null (indefinite) or ahead.
 */
export const jobControls = pgTable("job_controls", {
  scope: text("scope").primaryKey(),
  paused: boolean("paused").notNull().default(false),
  until: timestamp("until", { withTimezone: true }),
  reason: text("reason"),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/**
 * One row per admin action: who did what to which target, and why. Actor and
 * target are snapshots (email, label) so entries still read after a deletion.
 */
export const adminAuditLog = pgTable(
  "admin_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    actorEmail: text("actor_email").notNull(),
    /** Dotted verb, e.g. `user.ban`, `workspace.delete`, `settings.plans`. */
    action: text("action").notNull(),
    targetType: text("target_type").notNull(), // user | workspace | settings | job | support
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    reason: text("reason"),
    metadata: jsonb("metadata"),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("admin_audit_log_created_at_idx").on(table.createdAt),
    index("admin_audit_log_target_idx").on(table.targetType, table.targetId, table.createdAt),
    // The set-null when an admin's account is deleted.
    index("admin_audit_log_actor_id_idx").on(table.actorId),
  ],
).enableRLS();

/**
 * The app's own fixed-window counters (`hitRateLimit`). Kept out of Better Auth's `rate_limit`, which
 * deletes every row older than its longest window (an hour) and so would cut a day's cap short.
 */
export const appRateLimits = pgTable(
  "app_rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    /** Epoch milliseconds. */
    windowStart: bigint("window_start", { mode: "number" }).notNull(),
  },
  (table) => [index("app_rate_limits_window_start_idx").on(table.windowStart)],
).enableRLS();

/** Runtime settings an admin can change (`plans`, `ocr`). Values are validated on read and write. */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text("updated_by").references(() => user.id, { onDelete: "set null" }),
}).enableRLS();

export const BACKUP_TRIGGERS = ["schedule", "manual"] as const;
export const BACKUP_TIERS = ["daily", "weekly", "monthly", "manual"] as const;
export const BACKUP_STATUSES = ["requested", "running", "succeeded", "failed"] as const;
export const BACKUP_DRILL_RESULTS = ["passed", "failed"] as const;

const inList = (values: readonly string[]) =>
  sql.raw(`(${values.map((value) => `'${value}'`).join(", ")})`);

/**
 * One database backup attempt. The app inserts `requested` rows (Back up now); the backup runner
 * (role `backup_runner`, which may write only this table) inserts scheduled runs and records each
 * run's progress. Rows stay after the object expires or is deleted, as the history.
 */
export const backupRuns = pgTable(
  "backup_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    trigger: text("trigger", { enum: BACKUP_TRIGGERS }).notNull(),
    tier: text("tier", { enum: BACKUP_TIERS }).notNull(),
    status: text("status", { enum: BACKUP_STATUSES }).notNull(),
    /** The admin who pressed Back up now; null for scheduled runs. */
    requestedBy: text("requested_by").references(() => user.id, { onDelete: "set null" }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** The CI run that did the work, for its log. */
    runnerUrl: text("runner_url"),
    objectKey: text("object_key"),
    dumpBytes: bigint("dump_bytes", { mode: "number" }),
    encryptedBytes: bigint("encrypted_bytes", { mode: "number" }),
    dumpSha256: text("dump_sha256"),
    encryptedSha256: text("encrypted_sha256"),
    tableCount: integer("table_count"),
    migrationCount: integer("migration_count"),
    /** `server_version_num` of the source, e.g. 170006. */
    postgresVersion: integer("postgres_version"),
    drillResult: text("drill_result", { enum: BACKUP_DRILL_RESULTS }),
    /** The stage a failed run stopped at (`dump`, `upload`, `drill`), and a short code for why. */
    failedStage: text("failed_stage"),
    errorCode: text("error_code"),
    /** When the bucket's lifecycle rule removes the object, and until when its lock blocks a delete. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by").references(() => user.id, { onDelete: "set null" }),
  },
  (table) => [
    index("backup_runs_requested_at_idx").on(table.requestedAt),
    // At most one run in flight, so Back up now and the schedule never overlap.
    uniqueIndex("backup_runs_one_live_idx")
      .on(sql`(true)`)
      .where(sql`status in ('requested', 'running')`),
    // The set-nulls when an admin's account is deleted.
    index("backup_runs_requested_by_idx").on(table.requestedBy),
    index("backup_runs_deleted_by_idx").on(table.deletedBy),
    check("backup_runs_trigger_check", sql`trigger in ${inList(BACKUP_TRIGGERS)}`),
    check("backup_runs_tier_check", sql`tier in ${inList(BACKUP_TIERS)}`),
    check("backup_runs_status_check", sql`status in ${inList(BACKUP_STATUSES)}`),
    check("backup_runs_drill_result_check", sql`drill_result in ${inList(BACKUP_DRILL_RESULTS)}`),
    // Codes from the runner's own vocabulary, never a message (messages can carry hosts).
    check(
      "backup_runs_codes_check",
      sql`failed_stage ~ '^[a-z_]{1,30}$' and error_code ~ '^[a-z0-9_.-]{1,60}$'`,
    ),
  ],
).enableRLS();

/**
 * A named collection of receipts in a workspace ("Berlin trip", "Taxes 2026").
 * Names are unique per workspace ignoring case; `color` is a palette key
 * validated in core.
 */
export const receiptGroups = pgTable(
  "receipt_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull(),
    /** Who may rename or delete it besides owners and admins. Null once that user is deleted. */
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("receipt_groups_org_name_idx").on(table.organizationId, sql`lower(${table.name})`),
    // The set-null when the creator's account is deleted.
    index("receipt_groups_created_by_idx")
      .on(table.createdBy)
      .where(sql`created_by is not null`),
  ],
).enableRLS();

/**
 * Receipts in a group (many-to-many). Nothing here checks that the receipt and
 * the group share a workspace; core only inserts rows selected through both
 * tables' `organization_id`.
 */
export const receiptGroupMembers = pgTable(
  "receipt_group_members",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => receiptGroups.id, { onDelete: "cascade" }),
    receiptId: uuid("receipt_id")
      .notNull()
      .references(() => receipts.id, { onDelete: "cascade" }),
    addedBy: text("added_by").references(() => user.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.receiptId] }),
    // Groups of a receipt, the History filter, and the cascade on receipt delete.
    index("receipt_group_members_receipt_id_idx").on(table.receiptId),
    // The set-null when the account that grouped the receipt is deleted.
    index("receipt_group_members_added_by_idx")
      .on(table.addedBy)
      .where(sql`added_by is not null`),
  ],
).enableRLS();

/** Provider subscription states we store; anything else is refused when parsed. */
export const BILLING_STATUSES = ["active", "trialing", "past_due", "paused", "canceled"] as const;

/**
 * One row per provider subscription, written only by the `billing.apply_event`
 * job from verified webhooks. A workspace is Pro while it has an entitling row
 * (see `packages/core/src/billing`). `provider_updated_at` orders events: an
 * older snapshot never overwrites a newer one. Ids and states only, no card or
 * address data.
 */
export const billingSubscriptions = pgTable(
  "billing_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null once the workspace is deleted; the row stays as the billing record. */
    organizationId: text("organization_id").references(() => organization.id, {
      onDelete: "set null",
    }),
    /** Who started the checkout. */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    provider: text("provider").notNull(),
    providerSubscriptionId: text("provider_subscription_id").notNull(),
    providerCustomerId: text("provider_customer_id").notNull(),
    /** One of `BILLING_STATUSES`. */
    status: text("status").notNull(),
    priceId: text("price_id"),
    /**
     * The plan this subscription grants, fixed when it links (its price was a Pro price then).
     * Entitlement reads this, not the price, so changing the configured prices never moves a
     * paying workspace.
     */
    plan: text("plan").notNull(),
    /**
     * The transaction paying for the latest billing period, and that period's start. A full
     * refund of this transaction ends Pro; a refund of any other (an earlier period, a duplicate
     * charge, a one-off) doesn't.
     */
    paidTransactionId: text("paid_transaction_id"),
    paidPeriodStart: timestamp("paid_period_start", { withTimezone: true }),
    /** `month` or `year`. */
    billingInterval: text("billing_interval"),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    /** A cancellation is scheduled for the period end; Pro holds until then. */
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    /** When it last became past_due; the grace period counts from here. */
    pastDueSince: timestamp("past_due_since", { withTimezone: true }),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),
    /** A chargeback or full refund ended Pro at this time; the provider cancel follows. */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** The provider's own `updated_at` for the snapshot stored here. */
    providerUpdatedAt: timestamp("provider_updated_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("billing_subscriptions_provider_id_idx").on(
      table.provider,
      table.providerSubscriptionId,
    ),
    index("billing_subscriptions_org_idx").on(table.organizationId),
    // The set-null when the buyer's account is deleted.
    index("billing_subscriptions_user_id_idx")
      .on(table.userId)
      .where(sql`user_id is not null`),
    check(
      "billing_subscriptions_status_check",
      sql.raw(`status in (${BILLING_STATUSES.map((s) => `'${s}'`).join(", ")})`),
    ),
    check(
      "billing_subscriptions_interval_check",
      sql`billing_interval is null or billing_interval in ('month', 'year')`,
    ),
  ],
).enableRLS();

/**
 * Every checkout transaction the server created, with the customer it put on
 * it. A new subscription links only to a transaction recorded here for the
 * same workspace, buyer and customer, and a buyer's portal opens only for a
 * customer recorded for them, so custom data alone never binds a customer.
 */
export const billingCheckouts = pgTable(
  "billing_checkouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: text("provider").notNull(),
    providerTransactionId: text("provider_transaction_id").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    providerCustomerId: text("provider_customer_id").notNull(),
    priceId: text("price_id").notNull(),
    /** The subscription this checkout linked; one checkout links at most one. */
    providerSubscriptionId: text("provider_subscription_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("billing_checkouts_provider_transaction_idx").on(
      table.provider,
      table.providerTransactionId,
    ),
    uniqueIndex("billing_checkouts_provider_subscription_idx").on(
      table.provider,
      table.providerSubscriptionId,
    ),
    index("billing_checkouts_user_idx").on(table.userId, table.createdAt),
    index("billing_checkouts_org_idx").on(table.organizationId),
  ],
).enableRLS();

/**
 * Every verified webhook, once: the unique provider event id makes a redelivery
 * a no-op. `payload` is the provider-neutral snapshot the job applies (ids,
 * states, dates), never the raw body, so it holds no address or card data.
 */
export const billingEvents = pgTable(
  "billing_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: text("provider").notNull(),
    providerEventId: text("provider_event_id").notNull(),
    eventType: text("event_type").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    // No FK: the event log outlives a deleted workspace.
    organizationId: text("organization_id"),
    payload: jsonb("payload").notNull(),
    /** `applied`, `stale` (older than the stored snapshot), `ignored` or `unmatched` (no workspace). */
    outcome: text("outcome"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("billing_events_provider_event_idx").on(table.provider, table.providerEventId),
    index("billing_events_org_idx").on(table.organizationId, table.receivedAt),
    check(
      "billing_events_outcome_check",
      sql`outcome is null or outcome in ('applied', 'stale', 'ignored', 'unmatched')`,
    ),
  ],
).enableRLS();

export const SUPPORT_KINDS = ["question", "problem", "feedback", "sales"] as const;
export const SUPPORT_SOURCES = ["help", "receipt", "public"] as const;
export const SUPPORT_STATUSES = ["new", "open", "closed"] as const;

/**
 * Every message sent through the support form, stored before any mail goes out. `email` is the
 * reply address the sender typed; `message` is plain text that may quote receipt contents, so it
 * never goes to logs or analytics. A retried submission reuses its `submission_id` and inserts
 * nothing.
 */
export const supportMessages = pgTable(
  "support_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id").notNull(),
    kind: text("kind", { enum: SUPPORT_KINDS }).notNull(),
    source: text("source", { enum: SUPPORT_SOURCES }).notNull(),
    status: text("status", { enum: SUPPORT_STATUSES }).notNull().default("new"),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").references(() => organization.id, {
      onDelete: "set null",
    }),
    receiptId: uuid("receipt_id").references(() => receipts.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("support_messages_submission_idx").on(table.submissionId),
    index("support_messages_status_created_idx").on(table.status, table.createdAt.desc()),
    index("support_messages_user_created_idx")
      .on(table.userId, table.createdAt)
      .where(sql`${table.userId} is not null`),
    // The set-nulls when a workspace or receipt is deleted.
    index("support_messages_org_idx").on(table.organizationId),
    index("support_messages_receipt_idx").on(table.receiptId),
    // Account deletion also removes the signed-out messages sent from the account's address.
    index("support_messages_email_idx").on(sql`lower(${table.email})`),
    // The purge's expression exactly, or the planner can't use it.
    index("support_messages_retention_idx").on(
      sql`coalesce(${table.closedAt}, greatest(${table.createdAt}, ${table.updatedAt}))`,
    ),
    check("support_messages_kind_check", sql`kind in ('question', 'problem', 'feedback', 'sales')`),
    check("support_messages_source_check", sql`source in ('help', 'receipt', 'public')`),
    check("support_messages_status_check", sql`status in ('new', 'open', 'closed')`),
    check("support_messages_name_check", sql`char_length(name) between 1 and 80`),
    check("support_messages_email_check", sql`char_length(email) between 3 and 320`),
    check("support_messages_message_check", sql`char_length(message) between 5 and 2000`),
    check("support_messages_closed_check", sql`(status = 'closed') = (closed_at is not null)`),
    check(
      "support_messages_closed_after_created_check",
      sql`closed_at is null or closed_at >= created_at`,
    ),
  ],
).enableRLS();

export const receiptsRelations = relations(receipts, ({ many, one }) => ({
  items: many(receiptItems),
  reviewer: one(user, { fields: [receipts.reviewedBy], references: [user.id] }),
  uploader: one(user, { fields: [receipts.userId], references: [user.id] }),
}));

export const receiptItemsRelations = relations(receiptItems, ({ one }) => ({
  receipt: one(receipts, {
    fields: [receiptItems.receiptId],
    references: [receipts.id],
  }),
}));

/**
 * One row per "verify it's you" event: a code sent, a check passed or failed.
 * Kept as the step-up audit trail (also when the session is gone), and read for
 * the failure lockout and TOTP replay protection.
 */
export const stepUpEvents = pgTable(
  "step_up_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /**
     * The session the check ran in, as a plain audit value: no foreign key, because backups leave
     * session data out and a restore must not trip over these rows.
     */
    sessionId: text("session_id"),
    /** What asked for the check, e.g. `account.delete`, `admin.user.ban`. */
    action: text("action").notNull(),
    method: text("method").notNull(), // totp | backup_code | passkey | email
    outcome: text("outcome").notNull(), // sent | verified | failed
    /** The TOTP time step a verified code matched, so it can't be used twice. */
    totpCounter: bigint("totp_counter", { mode: "number" }),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("step_up_events_user_created_idx").on(table.userId, table.createdAt),
    // The 90-day purge; the index above leads with user_id, so it can't serve this range.
    index("step_up_events_created_at_idx").on(table.createdAt),
    check(
      "step_up_events_method_check",
      sql`method in ('totp', 'backup_code', 'passkey', 'email')`,
    ),
    check("step_up_events_outcome_check", sql`outcome in ('sent', 'verified', 'failed')`),
  ],
).enableRLS();

/**
 * Emailed step-up codes for users without a second factor. Bound to one
 * session; only an HMAC of the code is stored.
 */
export const stepUpCodes = pgTable(
  "step_up_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: text("session_id")
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    attempts: smallint("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("step_up_codes_session_idx").on(table.sessionId),
    index("step_up_codes_user_created_idx").on(table.userId, table.createdAt),
    index("step_up_codes_expires_idx").on(table.expiresAt),
  ],
).enableRLS();

export const schema = {
  receiptStatus,
  receipts,
  receiptItems,
  receiptOriginals,
  ocrRounds,
  ocrCalls,
  jobState,
  jobs,
  jobControls,
  adminAuditLog,
  appSettings,
  backupRuns,
  receiptGroups,
  receiptGroupMembers,
  stepUpEvents,
  stepUpCodes,
  billingSubscriptions,
  billingCheckouts,
  billingEvents,
  supportMessages,
  receiptsRelations,
  receiptItemsRelations,
  // Better Auth tables (core + organization + admin plugins).
  user,
  session,
  account,
  verification,
  organization,
  member,
  invitation,
  rateLimit,
  appRateLimits,
  twoFactor,
  passkey,
};

const POOLS_KEY = Symbol.for("@receipt-ocr/db/pools");

/**
 * One pool per connection string, per process, shared by auth, admin and the Effect runtime. A
 * pool per caller would exhaust a pooler's client limit. On `globalThis` because Next can load
 * this module more than once per process (instrumentation, route bundles).
 */
const pools: Map<string, ReturnType<typeof drizzle<typeof schema>>> = ((
  globalThis as { [POOLS_KEY]?: Map<string, ReturnType<typeof drizzle<typeof schema>>> }
)[POOLS_KEY] ??= new Map());

const envInt = (name: string, fallback: number) =>
  Number.parseInt(process.env[name] ?? "", 10) || fallback;

/**
 * Max connections per process. Behind a pooler each is one of its client connections (Supavisor
 * on Nano/Micro: 200), so instances x this must stay under that limit.
 */
const MAX_CONNECTIONS = envInt("DATABASE_POOL_MAX", 10);

/**
 * How long a query may go unanswered before it fails (pg's `query_timeout`). It catches what the
 * server can't: a dead socket or a reply lost on the way. A valid statement that runs longer,
 * typically one waiting on a lock, fails too, and a timed-out write may still commit. Keep the
 * server's `statement_timeout` below this so the server ends long statements first.
 */
const QUERY_TIMEOUT_MS = envInt("DATABASE_QUERY_TIMEOUT_MS", 15_000);

const isQueryTimeout = (error: unknown) =>
  error instanceof Error && error.message === "Query read timeout";

/**
 * Closes the connection when a query on it times out. `pool.query` already drops such a client,
 * but drizzle's `transaction()` releases its client without the error, which would put a
 * connection with an unfinished statement (and maybe an open transaction) back in the pool.
 * Statements sent after that (drizzle's ROLLBACK) fail with the timeout itself, not "Client was
 * closed", so the caller sees why.
 */
class TimeoutClosingClient extends pg.Client {
  private timedOut: Error | undefined;

  constructor(...args: ConstructorParameters<typeof pg.Client>) {
    super(...args);
    // pg-pool removes its own listener while a client is checked out and drizzle's transaction()
    // adds none, so a session the server ends mid-transaction (idle_in_transaction_session_timeout,
    // a restart) would otherwise be an uncaught exception. The next query on it fails instead.
    this.on("error", () => {});
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- one override for all of pg's overloads
  override query(...args: unknown[]): any {
    const callback = args.at(-1);
    if (this.timedOut) {
      if (typeof callback !== "function") return Promise.reject(this.timedOut);
      process.nextTick(callback as (error: Error) => void, this.timedOut);
      return undefined;
    }
    const result = (super.query as (...a: unknown[]) => unknown)(...args);
    if (typeof callback !== "function" && result instanceof Promise) {
      result.catch((error: unknown) => {
        if (!isQueryTimeout(error)) return;
        this.timedOut = error as Error;
        void this.end();
      });
    }
    return result;
  }
}

/**
 * With `DATABASE_SSL_CA` (PEM) set, the connection is TLS verified against that CA, for a server
 * whose certificate no public CA signs (Supabase, RDS). The URL's `sslmode` is dropped then: pg lets
 * it override `ssl`, and treats `require` as verify-full against Node's public CAs.
 */
export function tlsOptions(connectionString: string, ca = process.env.DATABASE_SSL_CA) {
  const pem = ca?.trim().replaceAll("\\n", "\n");
  if (!pem) return { connectionString };
  const url = new URL(connectionString);
  url.searchParams.delete("sslmode");
  return { connectionString: url.toString(), ssl: { ca: pem, rejectUnauthorized: true } };
}

/** A pg pool with this app's limits and timeouts; `createDb` is the one caller outside tests. */
export function createPool(
  connectionString: string,
  {
    max = MAX_CONNECTIONS,
    queryTimeoutMs = QUERY_TIMEOUT_MS,
    sslCa,
  }: { max?: number; queryTimeoutMs?: number; sslCa?: string } = {},
) {
  const pool = new pg.Pool({
    Client: TimeoutClosingClient,
    ...tlsOptions(connectionString, sslCa ?? process.env.DATABASE_SSL_CA),
    max,
    idleTimeoutMillis: 20_000,
    // Also bounds the wait for a free client when all `max` are busy.
    connectionTimeoutMillis: 10_000,
    query_timeout: queryTimeoutMs,
    keepAlive: true,
    allowExitOnIdle: true,
  });
  // An idle client whose server went away emits here; the pool has already dropped it.
  pool.on("error", () => {});
  return pool;
}

/** `options` apply when the pool is first made for this URL (a CLI's own limits); later calls share it. */
export function createDb(databaseUrl: string, options?: Parameters<typeof createPool>[1]) {
  const cached = pools.get(databaseUrl);
  if (cached) return cached;
  const db = drizzle(createPool(databaseUrl, options), { schema });
  pools.set(databaseUrl, db);
  return db;
}

export type DbClient = ReturnType<typeof createDb>;
export type Receipt = typeof receipts.$inferSelect;
export type NewReceipt = typeof receipts.$inferInsert;
export type ReceiptItem = typeof receiptItems.$inferSelect;
export type NewReceiptItem = typeof receiptItems.$inferInsert;
export type OcrRound = typeof ocrRounds.$inferSelect;
export type OcrCall = typeof ocrCalls.$inferSelect;
export type NewOcrCall = typeof ocrCalls.$inferInsert;
export type JobRow = typeof jobs.$inferSelect;
export type NewJobRow = typeof jobs.$inferInsert;
export type AdminAuditEntry = typeof adminAuditLog.$inferSelect;
export type BillingSubscription = typeof billingSubscriptions.$inferSelect;
