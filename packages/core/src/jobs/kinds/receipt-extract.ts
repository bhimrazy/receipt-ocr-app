import type { ModelId, OcrFailureKind } from "@receipt-ocr/ai";
import { Effect } from "effect";
import type { OcrAttempt } from "../../errors";
import { providerOf, type Ocr, type ProviderCooldowns } from "../../ocr";
import { noCallRow, runExtraction, settleFailure, type ExtractionError } from "../../pipeline";
import type { ReceiptRepo } from "../../repository";
import type { Storage } from "../../services";
import { annotateEvent } from "../../telemetry/current";
import { errorFields, sqlState } from "../../telemetry/redact";
import {
  JobDeferred,
  NonRetryableJobError,
  RetryableJobError,
  type JobDefinition,
  type JobFailure,
} from "../definition";
import { JobQueue } from "../queue";
import {
  RECEIPT_EXTRACT,
  RECEIPT_EXTRACT_MAX_ATTEMPTS,
  receiptExtractPayload,
  type ReceiptExtractPayload,
} from "../receipt-extract-job";

/** Shown on a receipt whose job an admin cancelled. */
export const EXTRACTION_CANCELLED_MESSAGE = "Reading this receipt was stopped. Try again.";

/** Every model declined the file; retrying won't change that. */
export const EXTRACTION_REFUSED_MESSAGE =
  "The AI model declined to read this file. If it is a receipt or invoice, contact support; otherwise upload a receipt instead.";

/** No configured model could take this file's type or size. */
export const EXTRACTION_UNSUPPORTED_MESSAGE =
  "This file is too large or in a format the AI models can't read. Upload a smaller JPEG, PNG or PDF copy.";

/** The stored file is gone from the bucket, so no retry can read it. */
export const EXTRACTION_FILE_MISSING_MESSAGE =
  "The file for this receipt is missing from storage, so it can't be read. Delete this receipt and upload the file again.";

/** Reading timed out at the normal budget and again with the whole deadline. */
export const EXTRACTION_TIMED_OUT_MESSAGE =
  "Reading this receipt took too long and was stopped. A very long receipt can need more time than the AI models allow. Try again, or upload a copy with only the pages you need.";

/** A second timeout in one round, the second with the extended budget: retrying it would time out again. */
export const TIMEOUT_REPEATED = "timeout-repeated";

const FINAL_MESSAGES = new Map<string, string>([
  ["cancelled", EXTRACTION_CANCELLED_MESSAGE],
  ["refused", EXTRACTION_REFUSED_MESSAGE],
  ["unsupported-file", EXTRACTION_UNSUPPORTED_MESSAGE],
  ["stored-file-missing", EXTRACTION_FILE_MISSING_MESSAGE],
  [TIMEOUT_REPEATED, EXTRACTION_TIMED_OUT_MESSAGE],
  // Every attempt used up, the last one on a timeout.
  ["timeout", EXTRACTION_TIMED_OUT_MESSAGE],
]);

/** The receipt's message for the job's final error kind; undefined means the generic one. */
export const finalFailureMessage = (errorKind: string) => FINAL_MESSAGES.get(errorKind);

/** Worth another attempt: the provider was slow, busy or down. The rest won't change on a retry. */
const RETRYABLE_OCR: ReadonlySet<OcrFailureKind> = new Set([
  "timeout",
  "rate-limited",
  "provider-error",
]);

/** Data exceptions (class 22) and integrity constraint violations (class 23). */
const isDataError = (cause: unknown) => /^2[23]/.test(sqlState(cause) ?? "");

/** A 429 with no Retry-After still cools its provider down this long. */
const DEFAULT_COOLDOWN_MS = 30_000;
/** However long a provider asks for, other jobs try again after at most this. */
const MAX_COOLDOWN_MS = 10 * 60_000;

/**
 * Maps a failed attempt to the job's next step:
 * - retry: timeout, rate-limited, provider-error, storage errors other than a missing file, and database errors;
 * - dead now: a value or row Postgres refuses (SQLSTATE class 22 or 23; the same extraction would fail again),
 *   invalid-output (every model in the chain returned it), bad-image, not-configured (an admin re-runs it
 *   once keys are fixed), refused and unsupported-file (every model in the
 *   chain was already tried), and a stored file that is unreadable or missing from the bucket;
 * - deferred, without spending an attempt: every provider is cooling down.
 * A timeout anywhere in the chain retries as `timeout`, and the next attempt
 * gives the first model the whole deadline (`afterTimeout`). If that attempt
 * times out too, the round is dead (`timeout-repeated`): the same receipt at
 * the same budget would only time out, and bill, again.
 * The chain reports its last step's kind, but a transient failure anywhere in
 * it makes the whole round worth retrying: [429, HEIC skipped] is a 429. The
 * retry waits at least as long as the cooldowns this failure starts, or the
 * cooled provider would be left out of the retry too. And when steps were left
 * out for cooling and the rest failed for good, the round is retried once the
 * first of those providers is back (as an attempt, so the cap still ends it).
 */
export function classifyExtractionError(
  error: ExtractionError,
  now = Date.now(),
  options: { afterTimeout?: boolean } = {},
): JobFailure {
  switch (error._tag) {
    case "OcrError": {
      const timedOut = error.kind === "timeout" || error.attempts.some((a) => a.kind === "timeout");
      if (timedOut && options.afterTimeout) {
        return new NonRetryableJobError({ kind: TIMEOUT_REPEATED });
      }
      const transient = timedOut
        ? "timeout"
        : RETRYABLE_OCR.has(error.kind)
          ? error.kind
          : error.attempts.find((a) => a.kind !== "ok" && RETRYABLE_OCR.has(a.kind))?.kind;
      if (transient === undefined) {
        if (error.coolingUntil) {
          return new RetryableJobError({
            kind: "providers-cooling",
            retryAfterMs: Math.max(0, error.coolingUntil.getTime() - now),
          });
        }
        return new NonRetryableJobError({ kind: error.kind });
      }
      const waits = [
        ...error.attempts.flatMap((a) => (a.retryAfterMs === undefined ? [] : [a.retryAfterMs])),
        ...cooldownsFrom(error).values(),
      ];
      return new RetryableJobError({
        kind: transient,
        ...(waits.length > 0 ? { retryAfterMs: Math.max(...waits) } : {}),
      });
    }
    case "NotConfigured":
      return new NonRetryableJobError({ kind: "not-configured" });
    case "InvalidInput":
      return new NonRetryableJobError({ kind: "stored-file-invalid" });
    case "StorageError":
      return error.kind === "not-found"
        ? new NonRetryableJobError({ kind: "stored-file-missing" })
        : new RetryableJobError({ kind: "storage-error" });
    case "DbError":
      return isDataError(error.cause)
        ? new NonRetryableJobError({ kind: "db-data-error" })
        : new RetryableJobError({ kind: "db-error" });
    case "ProvidersCooling":
      return new JobDeferred({ kind: "providers-cooling", until: error.until });
  }
}

/** Providers that answered 429, and how long (ms) to leave each alone. */
export function cooldownsFrom(error: ExtractionError): Map<string, number> {
  const cooling = new Map<string, number>();
  if (error._tag !== "OcrError") return cooling;
  for (const attempt of error.attempts) {
    if (attempt.kind !== "rate-limited") continue;
    const ms = Math.min(attempt.retryAfterMs ?? DEFAULT_COOLDOWN_MS, MAX_COOLDOWN_MS);
    const provider = providerOf(attempt.model as ModelId);
    cooling.set(provider, Math.max(cooling.get(provider) ?? 0, ms));
  }
  return cooling;
}

const scopeOf = (payload: ReceiptExtractPayload) => ({
  organizationId: payload.organizationId,
  userId: payload.userId,
});

/** What the run reports back for the caller's wide event (never receipt contents). */
export type ReceiptExtractResult =
  | { kind: "skipped"; reason: "not-found" | "superseded" }
  | {
      kind: "completed";
      receiptId: string;
      model: string;
      attempts: readonly OcrAttempt[];
      costMicroUsd: number | null;
      confidence: string | null;
      itemsCount: number;
    };

export const receiptExtract: JobDefinition<
  ReceiptExtractPayload,
  ReceiptRepo | Storage | Ocr | JobQueue
> = {
  kind: RECEIPT_EXTRACT,
  payload: receiptExtractPayload,
  maxAttempts: RECEIPT_EXTRACT_MAX_ATTEMPTS,
  // The OCR chain's 50 s deadline plus storage and the write.
  leaseSeconds: 90,
  backoff: { baseMs: 10_000, capMs: 10 * 60_000 },

  run: (payload, { attempt, job }) =>
    Effect.gen(function* () {
      const queue = yield* JobQueue;
      yield* annotateEvent({ round: payload.round });
      // The claim reads the kind the previous attempt ended with.
      const afterTimeout = job.lastErrorKind === "timeout";
      if (afterTimeout) yield* annotateEvent({ ocr: { extended_budget: true } });
      // Unknown cooldowns (database blip) mean "try every provider", not a failed attempt.
      const cooling = (yield* queue.cooldowns.pipe(
        Effect.orElseSucceed(() => new Map()),
      )) as ProviderCooldowns;
      if (cooling.size > 0) yield* annotateEvent({ flags: { providers_cooling: cooling.size } });
      const outcome = yield* runExtraction({
        receiptId: payload.receiptId,
        scope: scopeOf(payload),
        round: payload.round,
        jobAttempt: attempt,
        cooling,
        extendFirstStep: afterTimeout,
      }).pipe(
        Effect.tapError((error) =>
          Effect.zipRight(
            annotateEvent({ error: errorFields(error) }),
            Effect.forEach(cooldownsFrom(error), ([provider, ms]) =>
              queue.coolDown(provider, ms).pipe(Effect.ignore),
            ),
          ),
        ),
        Effect.mapError((error) => classifyExtractionError(error, Date.now(), { afterTimeout })),
      );
      if (outcome.kind === "skipped") {
        yield* annotateEvent({ queue: { skipped: outcome.reason } });
        return outcome satisfies ReceiptExtractResult;
      }
      return {
        kind: "completed",
        receiptId: payload.receiptId,
        model: outcome.model,
        attempts: outcome.attempts,
        costMicroUsd: outcome.costMicroUsd,
        confidence: outcome.receipt.confidence,
        itemsCount: outcome.receipt.items.length,
      } satisfies ReceiptExtractResult;
    }),

  onFinalFailure: (payload, { job, errorKind }) =>
    settleFailure({
      receiptId: payload.receiptId,
      scope: scopeOf(payload),
      round: payload.round,
      message: finalFailureMessage(errorKind),
      // A worker that died mid-call wrote nothing for this attempt; one row
      // says it ended, so the round stops reading as in flight.
      calls:
        errorKind === "lease-expired"
          ? [
              noCallRow("timeout", {
                receiptId: payload.receiptId,
                scope: scopeOf(payload),
                round: payload.round,
                jobAttempt: job.attempts,
                at: new Date(),
              }),
            ]
          : [],
    }).pipe(Effect.asVoid),
};
