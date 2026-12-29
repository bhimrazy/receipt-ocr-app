import { sql } from "@receipt-ocr/db";
import { Effect } from "effect";
import { z } from "zod";
import type { FirstModelFailure } from "../../ocr-health";
import { annotateEvent } from "../../telemetry/current";
import type { Queryable } from "../../usage";
import { NonRetryableJobError, RetryableJobError, type JobDefinition } from "../definition";
import { SupportNotifyMailer } from "./support-notify";

export const OCR_ALERT = "email.ocr-alert";
const OCR_ALERT_MAX_ATTEMPTS = 10;

/** The whole notice, so every retry sends the same mail under the same provider key. No user or receipt data. */
const ocrAlertPayload = z.object({
  model: z.string(),
  failureKind: z.string(),
  scans: z.number().int(),
  since: z.iso.datetime(),
});
export type OcrAlertPayload = z.infer<typeof ocrAlertPayload>;

/**
 * Queues the notice unless one was queued since this run of failures began, and says whether it did.
 * A dead notice never reached the owner, so it doesn't count and the next daily check queues another.
 * Finished jobs are deleted after 30 days, so an incident that lasts longer is announced again then.
 */
export async function queueOcrAlert(db: Queryable, failure: FirstModelFailure): Promise<boolean> {
  const since = failure.since.toISOString();
  const payload: OcrAlertPayload = {
    model: failure.model,
    failureKind: failure.failureKind,
    scans: failure.scans,
    since,
  };
  // Priority 10: behind receipts, like the other mail.
  const { rows } = await db.execute<{ id: string }>(sql`
    insert into jobs (kind, payload, max_attempts, priority, idempotency_key)
    select ${OCR_ALERT}, ${JSON.stringify(payload)}::jsonb, ${OCR_ALERT_MAX_ATTEMPTS}, 10,
      ${`${OCR_ALERT}:${failure.model}`}
    where not exists (
      select 1 from jobs where kind = ${OCR_ALERT} and payload->>'model' = ${failure.model}
        and state <> 'dead' and created_at >= ${since}::timestamptz)
    on conflict do nothing
    returning id`);
  return rows.length > 0;
}

export const ocrAlert: JobDefinition<OcrAlertPayload, SupportNotifyMailer> = {
  kind: OCR_ALERT,
  payload: ocrAlertPayload,
  maxAttempts: OCR_ALERT_MAX_ATTEMPTS,
  leaseSeconds: 60,
  // About four hours of retries, like the support notice; then the next daily check queues another.
  backoff: { baseMs: 60_000, capMs: 60 * 60_000 },

  run: (payload, { job }) =>
    Effect.gen(function* () {
      const mailer = yield* SupportNotifyMailer;
      const outcome = yield* mailer.sendOcrAlert({ ...payload, jobId: job.id });
      yield* annotateEvent({ delivered: outcome === "delivered" });
      if (outcome === "rejected")
        return yield* new NonRetryableJobError({ kind: "email-render-failed" });
      if (outcome === "failed") return yield* new RetryableJobError({ kind: "email-send-failed" });
      return { delivered: outcome === "delivered" };
    }),
};
