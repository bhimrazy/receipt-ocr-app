import { costOf, estimatedCostOf, PROMPT_VERSION, type ModelId } from "@receipt-ocr/ai";
import { imageSize } from "@receipt-ocr/ai/image-size";
import type { Receipt, ReceiptFileMeta } from "@receipt-ocr/db";
import { receiptObjectKey } from "@receipt-ocr/storage";
import { Duration, Effect } from "effect";
import {
  Conflict,
  InvalidInput,
  NotFound,
  StepUpRequired,
  type DbError,
  type NotConfigured,
  type OcrAttempt,
  type OcrError,
  type ProvidersCooling,
  type QuotaExceeded,
  type StorageError,
} from "./errors";
import { MAX_PDF_PAGES, sniffMediaType, validateUpload } from "./files";
import { isUuidV4 } from "./ids";
import { countPdfPages } from "./pdf-pages";
import {
  canManageAnyReceipt,
  MAX_BULK_DELETE,
  MAX_EXTRACTION_ATTEMPTS,
  EXTRACTION_FAILED_MESSAGE,
  ReceiptRepo,
  type DeleteTarget,
  type ExistingUpload,
  type InsertResult,
  type OcrCallRow,
  type ReceiptScope,
} from "./repository";
import { Ocr, providerOf, type ProviderCooldowns } from "./ocr";
import { quotaGate, refuseQuota, type QuotaLimits } from "./quota";
import { repeatedItemRun } from "./review-reasons";
import { Storage } from "./services";
import { decideStorage, refuseStorage } from "./storage-quota";
import { annotateEvent } from "./telemetry/current";
import { errorFields, sqlState } from "./telemetry/redact";
import type { WideEventFields } from "./telemetry/schema";

export type StepTiming = { step: string; ms: number };

/**
 * Records a step's duration. Timings go back to the caller so the request
 * emits one wide event instead of scattered per-step logs.
 */
const timed = <A, E, R>(timings: StepTiming[], step: string, effect: Effect.Effect<A, E, R>) =>
  Effect.timed(effect).pipe(
    Effect.map(([duration, value]) => {
      timings.push({ step, ms: Math.round(Duration.toMillis(duration)) });
      return value;
    }),
  );

/** Step timings for the current wide event, read when the effect ends. */
const annotateTimings = (timings: readonly StepTiming[]) =>
  Effect.suspend(() =>
    timings.length === 0
      ? Effect.void
      : annotateEvent({ timings_ms: Object.fromEntries(timings.map((t) => [t.step, t.ms])) }),
  );

/** The finish reason of the last call that ended unfinished, for the wide event. */
const annotateStopReason = (attempts: readonly OcrAttempt[]) => {
  const stopped = [...attempts].reverse().find((attempt) => attempt.stopReason !== undefined);
  return stopped ? annotateEvent({ ocr: { stop_reason: stopped.stopReason } }) : Effect.void;
};

/** The OCR summary of a round's calls for the wide event: models, tokens and cost, no content. */
export function ocrFields(rows: readonly OcrCallRow[]): NonNullable<WideEventFields["ocr"]> {
  const called = rows.filter((row) => row.model !== null);
  const sum = (pick: (row: OcrCallRow) => number | null | undefined) =>
    called.reduce<number | undefined>((total, row) => {
      const value = pick(row);
      return value == null ? total : (total ?? 0) + value;
    }, undefined);
  const lastCall = called.at(-1);
  const last = rows.at(-1);
  const fallback = called.some((row) => row.step > 0);
  return {
    calls: called.length,
    model: lastCall?.model,
    provider: lastCall?.provider,
    fallback,
    primary_failure_kind: fallback ? rows.find((row) => row.step === 0)?.status : undefined,
    // The app always reads with the current prompt; set only when a model was called.
    prompt_version: called.length > 0 ? PROMPT_VERSION : undefined,
    tokens_in: sum((row) => row.inputTokens),
    tokens_out: sum((row) => row.outputTokens),
    tokens_cached: sum((row) => row.cachedInputTokens),
    tokens_reasoning: sum((row) => row.reasoningTokens),
    cost_micro_usd: totalCost(rows) ?? undefined,
    estimated_calls: called.filter(isEstimatedCost).length || undefined,
    failure_kind: last && last.status !== "ok" ? last.status : undefined,
  };
}

type CallContext = {
  receiptId: string;
  scope: ReceiptScope;
  round: number;
  jobAttempt: number;
  at: Date;
  /** Images or PDF pages sent; prices a timed-out call that reported no usage. */
  pages?: number;
};

/**
 * A cost estimated for a call that timed out (`estimatedCostOf`): a model was
 * called and priced, but it reported no output tokens. A priced call always
 * has them otherwise, so this needs no column of its own.
 */
export const isEstimatedCost = (row: Pick<OcrCallRow, "model" | "costMicroUsd" | "outputTokens">) =>
  row.model !== null && row.costMicroUsd != null && row.outputTokens == null;

/** Images or pages a model is sent for this file: a PDF counts each page, an image is one. */
export function pagesOf(data: Uint8Array, mediaType: string): number {
  if (mediaType !== "application/pdf") return 1;
  const count = countPdfPages(data);
  return "pages" in count ? Math.max(1, count.pages) : MAX_PDF_PAGES;
}

/**
 * One `ocr_calls` row per step, priced now; the price is never recomputed later.
 * A step skipped before any request keeps its provider but no model: queries
 * read `model is not null` as "a model was called", so a skip doesn't use quota,
 * count as unpriced or show up in latency. A timeout with no usage gets an
 * estimated cost (the provider may still bill it) and keeps null tokens.
 */
export function ocrCallRows(attempts: readonly OcrAttempt[], context: CallContext): OcrCallRow[] {
  return attempts.map((attempt) => {
    if (attempt.skipped) {
      return {
        ...noCallRow(attempt.kind, context),
        step: attempt.step,
        provider: providerOf(attempt.model as ModelId),
      };
    }
    const known = costOf(attempt.model, attempt.usage, context.at);
    const cost =
      known.microUsd === null && attempt.kind === "timeout" && context.pages !== undefined
        ? estimatedCostOf(
            attempt.model,
            { pages: context.pages, elapsedMs: attempt.ms },
            context.at,
          )
        : known;
    return {
      receiptId: context.receiptId,
      organizationId: context.scope.organizationId,
      userId: context.scope.userId,
      round: context.round,
      jobAttempt: context.jobAttempt,
      step: attempt.step,
      model: attempt.model,
      provider: providerOf(attempt.model as ModelId),
      status: attempt.kind,
      latencyMs: Math.round(attempt.ms),
      inputTokens: attempt.usage?.inputTokens ?? null,
      cachedInputTokens: attempt.usage?.cachedInputTokens ?? null,
      cacheWriteTokens: attempt.usage?.cacheWriteTokens ?? null,
      outputTokens: attempt.usage?.outputTokens ?? null,
      reasoningTokens: attempt.usage?.reasoningTokens ?? null,
      costMicroUsd: cost.microUsd,
      priceFrom: cost.priceFrom,
      createdAt: context.at,
    };
  });
}

/**
 * The one row for a round that failed before any model was called (no stored
 * file, nothing configured), so it stops reading as in flight. It cost nothing.
 */
export function noCallRow(status: OcrCallRow["status"], context: CallContext): OcrCallRow {
  return {
    receiptId: context.receiptId,
    organizationId: context.scope.organizationId,
    userId: context.scope.userId,
    round: context.round,
    jobAttempt: context.jobAttempt,
    step: 0,
    model: null,
    provider: null,
    status,
    latencyMs: 0,
    inputTokens: null,
    cachedInputTokens: null,
    cacheWriteTokens: null,
    outputTokens: null,
    reasoningTokens: null,
    costMicroUsd: 0,
    priceFrom: null,
    createdAt: context.at,
  };
}

/** Total of the known costs; null when no call has one. */
const totalCost = (rows: readonly OcrCallRow[]) =>
  rows.reduce<number | null>(
    (sum, row) => (row.costMicroUsd == null ? sum : (sum ?? 0) + row.costMicroUsd),
    null,
  );

/**
 * A failed insert that may still have committed: it failed while committing
 * (`atCommit`), and not with a server error that rolled it back. No SQLSTATE
 * (a timeout, a lost socket) or a connection exception (class 08, which a
 * pooler can send while COMMIT is in flight) leaves the outcome unknown.
 */
function mayHaveCommitted(error: { _tag: string; atCommit?: boolean; cause?: unknown }) {
  if (error._tag !== "DbError" || !error.atCommit) return false;
  const state = sqlState(error.cause);
  return state === undefined || state.startsWith("08");
}

/** What is recorded about a file at upload: its sniffed type, and an image's pixel size. */
export function fileMetaOf(body: Uint8Array, contentType: string): ReceiptFileMeta {
  const size = contentType.startsWith("image/") ? imageSize(body) : null;
  return size && size.width > 0 && size.height > 0
    ? { contentType, width: size.width, height: size.height }
    : { contentType };
}

/** An upload id that was already used by this user in this workspace: its receipt, left as it is. */
export type UploadReplay = { replayed: true; receiptId: string; status: ExistingUpload["status"] };

type Created = Extract<InsertResult, { kind: "inserted" }>;
type Replayed = UploadReplay & { jobId: null; timings: StepTiming[] };
export type Ingested =
  Replayed | { replayed: false; receipt: Receipt; jobId: string; timings: StepTiming[] };

const UPLOAD_ID_TAKEN = "This upload can't be retried. Reload the page and try again.";

const replayOf = (existing: ExistingUpload): Effect.Effect<UploadReplay, Conflict> =>
  existing.mine
    ? Effect.succeed({ replayed: true, receiptId: existing.id, status: existing.status })
    : Effect.fail(new Conflict({ message: UPLOAD_ID_TAKEN }));

/**
 * Whether an upload id was already used. Null when it is free; the receipt when it is this user's in this
 * workspace; a `Conflict` when anyone else holds it, saying nothing about whose or where.
 */
export const findUploadReplay = (scope: ReceiptScope, uploadId: string) =>
  Effect.gen(function* () {
    if (!isUuidV4(uploadId)) return yield* new InvalidInput({ message: "Invalid upload id" });
    const repo = yield* ReceiptRepo;
    const existing = yield* repo.findUpload(uploadId, scope);
    return existing ? yield* replayOf(existing) : null;
  });

/**
 * Stage 1, always synchronous: validate the file, store it, create the row
 * and enqueue its extraction job. Storage is checked before the file is
 * stored, so a full workspace uploads nothing. Both are checked again where
 * the row is created, under the user's and the workspace's locks: a parallel
 * burst can't all pass an earlier check.
 *
 * With a client-made `receiptId` the upload is idempotent: it is the receipt's primary key, so a
 * retry returns the receipt it made (`replayed`) without counting or queueing again. Callers that
 * want to skip the file's upload too look first with `findUploadReplay`. Here the file is stored,
 * then the insert checks the id under the user's lock and inserts ON CONFLICT DO NOTHING, so of
 * parallel requests exactly one inserts. Each request stores its own object (the key has a nonce),
 * so a request that doesn't insert removes only its own file, never the winner's.
 */ export const ingestIdempotent = (input: {
  scope: ReceiptScope;
  fileName: string;
  body: Uint8Array;
  limits: QuotaLimits;
  /** One of several files uploaded together. */
  batch?: boolean;
  /** A v4 UUID the client made for this file; the receipt gets it as its id. */
  receiptId?: string;
}) =>
  Effect.gen(function* () {
    if (input.receiptId !== undefined && !isUuidV4(input.receiptId)) {
      return yield* new InvalidInput({ message: "Invalid upload id" });
    }
    const mediaType = yield* validateUpload(input.body);
    const repo = yield* ReceiptRepo;
    const storage = yield* Storage;
    const timings: StepTiming[] = [];
    const fileBytes = input.body.byteLength;
    const storageCap = input.limits.storageBytes ?? null;
    const manages = canManageAnyReceipt(input.scope.role);
    if (storageCap !== null) {
      const used = yield* repo.storageUsed(input.scope.organizationId);
      const verdict = decideStorage(used, fileBytes, storageCap);
      if (!verdict.allowed) return yield* refuseStorage(verdict, manages);
    }

    const id = input.receiptId ?? crypto.randomUUID();
    const imageObjectKey = receiptObjectKey(
      input.scope.userId,
      id,
      mediaType,
      crypto.randomUUID().slice(0, 8),
    );
    yield* timed(timings, "storage.put", storage.put(imageObjectKey, input.body, mediaType));
    const gate = yield* quotaGate(input.limits);
    const inserted = yield* timed(
      timings,
      "db.insert",
      repo.insert(
        {
          id,
          scope: input.scope,
          fileName: input.fileName.slice(0, 200),
          imageObjectKey,
          fileBytes,
          fileMeta: fileMetaOf(input.body, mediaType),
          batch: input.batch,
        },
        gate,
      ),
    ).pipe(
      Effect.flatMap((result): Effect.Effect<Created | UploadReplay, Conflict | QuotaExceeded> => {
        switch (result.kind) {
          case "inserted":
            return Effect.succeed(result);
          case "exists":
            // This request's file is not the one the receipt points at. A refusal removes it below.
            return replayOf(result).pipe(
              Effect.tap(() => storage.remove([imageObjectKey]).pipe(Effect.ignore)),
            );
          case "quota":
            return refuseQuota(result.verdict);
          case "storage":
            return refuseStorage(result.verdict, manages);
        }
      }),
      // No row means nothing would ever delete the object, so it goes unless
      // the insert may have committed (see `mayHaveCommitted`); then it stays
      // and is logged, since deleting it would strand a committed receipt.
      Effect.tapError((error) =>
        mayHaveCommitted(error)
          ? Effect.logError("receipt.ingest_unknown", {
              receipt_id: id,
              error: errorFields(error),
            })
          : storage.remove([imageObjectKey]).pipe(Effect.ignore),
      ),
      Effect.ensuring(annotateTimings(timings)),
    );
    if ("replayed" in inserted) return { ...inserted, jobId: null, timings };
    return { replayed: false as const, receipt: inserted.receipt, jobId: inserted.jobId, timings };
  });

/** `ingestIdempotent` for callers that send no id: there is nothing to replay. */
export const ingestUpload = (
  input: Parameters<typeof ingestIdempotent>[0] & { receiptId?: never },
) =>
  ingestIdempotent(input).pipe(
    Effect.flatMap((ingested) =>
      ingested.replayed ? Effect.die("a new id was replayed") : Effect.succeed(ingested),
    ),
  );

export type ExtractionInput = {
  receiptId: string;
  scope: ReceiptScope;
  /** The round the job was enqueued for: only that round may be written. */
  round: number;
  /** Which automatic attempt of the round's job this is (1-based). */
  jobAttempt: number;
  /** Providers cooling down after a 429; their models are skipped. */
  cooling?: ProviderCooldowns;
  /** The previous attempt timed out: the first model gets the chain's whole deadline. */
  extendFirstStep?: boolean;
};

/** A run that had nothing to do: the receipt is gone, or a newer round or a final state replaced this one. */
export type ExtractionSkipped = { kind: "skipped"; reason: "not-found" | "superseded" };

/** Why an attempt failed. The job decides from the error whether it retries. */
export type ExtractionError =
  OcrError | NotConfigured | ProvidersCooling | StorageError | InvalidInput | DbError;

/**
 * Stage 2, one attempt of a round: load the receipt and its stored file by
 * id, run OCR and persist the result. Nothing about the receipt comes from
 * the caller, so any worker can run it from a job payload. The result is
 * written only if this round is still the current one (the fencing token).
 *
 * A failure does not settle the receipt: its calls are recorded (every
 * attempt is billed) and the error goes back to the job, which retries it
 * or, once it is dead, calls `settleFailure`.
 */
export const runExtraction = (input: ExtractionInput) =>
  Effect.gen(function* () {
    const repo = yield* ReceiptRepo;
    const storage = yield* Storage;
    const ocr = yield* Ocr;
    const timings: StepTiming[] = [];

    const row = yield* repo.get(input.receiptId, input.scope);
    if (!row) return { kind: "skipped", reason: "not-found" } satisfies ExtractionSkipped;
    if (row.status !== "processing" || row.attempts !== input.round) {
      return { kind: "skipped", reason: "superseded" } satisfies ExtractionSkipped;
    }
    const key = row.imageObjectKey;
    // Calls made so far. Written with whichever outcome is recorded, so every
    // call is billed and counted even when the receipt is gone or superseded.
    let calls: OcrCallRow[] = [];
    let recorded = false;
    let pages: number | undefined;
    const context = (): CallContext => ({
      receiptId: input.receiptId,
      scope: input.scope,
      round: input.round,
      jobAttempt: input.jobAttempt,
      at: new Date(),
      ...(pages === undefined ? {} : { pages }),
    });
    const rowsFor = (attempts: readonly OcrAttempt[]) => ocrCallRows(attempts, context());
    /** What the failure path writes: the calls made, or one row saying none was. */
    const failedCalls = (error: ExtractionError): OcrCallRow[] => {
      if (recorded) return [];
      if (calls.length > 0) return calls;
      switch (error._tag) {
        case "OcrError":
          return [noCallRow(error.kind, context())];
        case "NotConfigured":
          return [noCallRow("not-configured", context())];
        case "StorageError":
        case "InvalidInput":
          return [noCallRow("storage-error", context())];
        // Nothing was attempted (cooling), or the database itself failed.
        case "ProvidersCooling":
        case "DbError":
          return [];
      }
    };

    return yield* Effect.gen(function* () {
      if (!key) return yield* new InvalidInput({ message: "This receipt has no stored file" });
      const data = yield* timed(timings, "storage.get", storage.get(key));
      const mediaType = sniffMediaType(data);
      if (!mediaType) {
        return yield* new InvalidInput({ message: "The stored file is not a supported type" });
      }
      pages = pagesOf(data, mediaType);
      const result = yield* timed(
        timings,
        "ai.extract",
        ocr
          .extract(
            { data, mediaType },
            { cooling: input.cooling, extendFirstStep: input.extendFirstStep === true },
          )
          .pipe(
            Effect.tapError((error) => {
              if (error._tag !== "OcrError") return Effect.void;
              calls = rowsFor(error.attempts);
              return annotateStopReason(error.attempts);
            }),
          ),
      );
      const written = rowsFor(result.attempts);
      calls = written;
      yield* annotateEvent({ ocr: ocrFields(written) });
      yield* annotateStopReason(result.attempts);
      const receipt = yield* timed(
        timings,
        "db.complete",
        repo.complete(
          input.receiptId,
          input.scope,
          input.round,
          result.extraction,
          result.model,
          written,
        ),
      );
      // Written with the completion; the failure path must not write them again.
      recorded = true;
      if (receipt) {
        const confidence = receipt.confidence === null ? undefined : Number(receipt.confidence);
        const repeated = repeatedItemRun(receipt.items);
        yield* annotateEvent({
          ocr: {
            confidence,
            items_count: receipt.items.length,
            ...(repeated > 0 ? { repeated_items: repeated } : {}),
          },
        });
      }
      if (!receipt) {
        // Deleted or superseded while the model ran.
        return { kind: "skipped", reason: "superseded" } satisfies ExtractionSkipped;
      }
      return {
        kind: "completed" as const,
        receipt,
        usage: result.usage,
        model: result.model,
        attempts: result.attempts,
        costMicroUsd: totalCost(written),
        timings,
      };
    }).pipe(
      Effect.tapError((error) => {
        const rows = failedCalls(error);
        return rows.length === 0
          ? Effect.void
          : annotateEvent({ ocr: ocrFields(rows) }).pipe(
              Effect.andThen(repo.recordCalls(rows)),
              Effect.catch((dbError) =>
                Effect.logError("receipt.calls_not_recorded", {
                  receipt_id: input.receiptId,
                  count: rows.length,
                  error: errorFields(dbError),
                }),
              ),
            );
      }),
      Effect.ensuring(annotateTimings(timings)),
    );
  });

/**
 * Settles a round that won't be read: the receipt becomes failed (the user
 * can retry) with a message fit for the UI. Only the round's own job may do
 * this, and only once it is dead or cancelled. Never fails; a lost write is
 * logged and the receipt later reads as failed through the stale rule.
 */
export const settleFailure = (input: {
  receiptId: string;
  scope: ReceiptScope;
  round: number;
  message?: string;
  calls?: readonly OcrCallRow[];
}) =>
  Effect.flatMap(ReceiptRepo, (repo) =>
    repo.fail(
      input.receiptId,
      input.scope,
      input.round,
      input.message ?? EXTRACTION_FAILED_MESSAGE,
      input.calls ?? [],
    ),
  ).pipe(
    Effect.catch((error) =>
      Effect.logError("receipt.fail_not_recorded", {
        receipt_id: input.receiptId,
        error: errorFields(error),
      }).pipe(Effect.as(false)),
    ),
  );

/**
 * Atomically moves a failed receipt back to `processing` under a new round
 * and enqueues its job. The caller then gets the job run (in the background).
 */
export const claimRetry = (input: {
  receiptId: string;
  scope: ReceiptScope;
  limits: QuotaLimits;
}) =>
  Effect.gen(function* () {
    const repo = yield* ReceiptRepo;
    const claim = yield* repo.claimRetry(
      input.receiptId,
      input.scope,
      yield* quotaGate(input.limits),
    );
    if (claim.kind === "quota") return yield* refuseQuota(claim.verdict);
    if (claim.kind === "not-found") return yield* new NotFound({ message: "Receipt not found" });
    if (claim.kind === "not-retryable") {
      return yield* new Conflict({ message: "Only receipts that failed can be retried" });
    }
    if (claim.kind === "attempts-exhausted") {
      return yield* new Conflict({
        message: `This receipt was tried ${MAX_EXTRACTION_ATTEMPTS} times. Upload a clearer photo instead.`,
      });
    }
    return { round: claim.round, jobId: claim.jobId };
  });

/**
 * Permanently deletes receipts the caller may delete: the rows in one transaction, which also
 * enqueues the `storage.delete` job for their files. Run `jobId` soon (the drain picks it up
 * otherwise). Fails Conflict when a filter now matches a different number than `expected`,
 * InvalidInput over MAX_BULK_DELETE, and StepUpRequired when it isn't `checked` (a recent "Confirm
 * it's you") and takes the person past CONFIRM_DELETES_PER_DAY; nothing is deleted then.
 */
export const deleteReceipts = (input: {
  scope: ReceiptScope;
  target: DeleteTarget;
  checked?: boolean;
}) =>
  Effect.gen(function* () {
    const repo = yield* ReceiptRepo;
    const result = yield* repo.removeMany(input.scope, input.target, input.checked);
    if (result.kind === "changed") {
      return yield* new Conflict({
        message: "The list changed since you selected these receipts. Check it and try again.",
      });
    }
    if (result.kind === "too-many") {
      return yield* new InvalidInput({
        message: `You can delete up to ${MAX_BULK_DELETE.toLocaleString("en")} receipts at a time. Narrow the filters and try again.`,
      });
    }
    if (result.kind === "unchecked") {
      return yield* new StepUpRequired({ message: "Confirm it's you to continue." });
    }
    return {
      deleted: result.deleted.length,
      skipped: result.skipped,
      notFound: result.notFound,
      jobId: result.jobId,
      breakdown: result.breakdown,
    };
  });

/** One receipt, through `deleteReceipts`. NotFound when it isn't there or isn't the caller's to delete. */
export const deleteReceipt = (input: {
  receiptId: string;
  scope: ReceiptScope;
  checked?: boolean;
}) =>
  Effect.flatMap(
    deleteReceipts({
      scope: input.scope,
      target: { ids: [input.receiptId] },
      checked: input.checked,
    }),
    (result) =>
      result.deleted === 0
        ? Effect.fail(new NotFound({ message: "Receipt not found" }))
        : Effect.succeed({ jobId: result.jobId, breakdown: result.breakdown }),
  );

/**
 * Deletes every stored file of a workspace at once, with no row delete: cleanup only.
 * Deletes that remove rows queue `storage.delete` jobs in their transaction instead.
 */
export const purgeReceiptFiles = (owner: { organizationId: string }) =>
  Effect.gen(function* () {
    const repo = yield* ReceiptRepo;
    const storage = yield* Storage;
    const keys = yield* repo.objectKeys(owner);
    yield* storage.remove(keys);
    return keys.length;
  });

/** Loads a receipt with a short-lived image URL; signing failures still return the data. */
export const getReceiptWithImage = (input: { receiptId: string; scope: ReceiptScope }) =>
  Effect.gen(function* () {
    const repo = yield* ReceiptRepo;
    const storage = yield* Storage;
    const receipt = yield* repo.get(input.receiptId, input.scope);
    if (!receipt?.imageObjectKey) return receipt;
    const imageUrl = yield* storage.signedUrl(receipt.imageObjectKey).pipe(Effect.option);
    return imageUrl._tag === "Some" ? { ...receipt, imageUrl: imageUrl.value } : receipt;
  });
