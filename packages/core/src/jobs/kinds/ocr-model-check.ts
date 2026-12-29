import { sql } from "@receipt-ocr/db";
import { Effect } from "effect";
import { z } from "zod";
import { currentFirstModelFailure } from "../../ocr-health";
import { Db } from "../../services";
import type { Settings } from "../../settings";
import { annotateEvent } from "../../telemetry/current";
import { logger } from "../../telemetry/logger";
import { errorFields } from "../../telemetry/redact";
import { RetryableJobError, type JobDefinition, type NewJob } from "../definition";
import { enqueueJob } from "../queue";
import { queueOcrAlert } from "./ocr-alert";

export const OCR_MODEL_CHECK = "ocr.model_check";
const OCR_MODEL_CHECK_MAX_ATTEMPTS = 3;

const CHECK_TIME_UTC = "03:00:00";

const ocrModelCheckPayload = z.object({});
type OcrModelCheckPayload = z.infer<typeof ocrModelCheckPayload>;

/** The check for `day` (UTC), keyed by it; scheduled a day ahead, like the maintenance purge. */
export const ocrModelCheckJob = (day: string): NewJob => ({
  kind: OCR_MODEL_CHECK,
  payload: {} satisfies OcrModelCheckPayload,
  maxAttempts: OCR_MODEL_CHECK_MAX_ATTEMPTS,
  priority: 9,
  idempotencyKey: `${OCR_MODEL_CHECK}:${day}`,
  runAt: new Date(`${day}T${CHECK_TIME_UTC}Z`),
});

/** Queues tomorrow's check unless it is queued already; a failure is logged, never the drain's. */
export const scheduleOcrModelCheck = () =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const { rows } = await db.execute<{ day: string }>(
        sql`select to_char((now() at time zone 'UTC')::date + 1, 'YYYY-MM-DD') as day`,
      );
      const day = rows[0]?.day;
      if (day) await enqueueJob(db, ocrModelCheckJob(day));
    }),
  ).pipe(
    Effect.asVoid,
    Effect.catchAll((error) =>
      Effect.sync(() =>
        logger.error({
          event: "jobs.schedule_failed",
          unit: "log",
          kind: OCR_MODEL_CHECK,
          error: errorFields(error),
        }),
      ),
    ),
  );

/** Daily: logs a first model that keeps failing (`ocr-health.ts`) and queues the owner's notice, once per incident. */
export const ocrModelCheck: JobDefinition<OcrModelCheckPayload, Db | Settings> = {
  kind: OCR_MODEL_CHECK,
  payload: ocrModelCheckPayload,
  maxAttempts: OCR_MODEL_CHECK_MAX_ATTEMPTS,
  leaseSeconds: 60,
  backoff: { baseMs: 60_000, capMs: 30 * 60_000 },

  run: () =>
    Effect.gen(function* () {
      const { use } = yield* Db;
      const failure = yield* currentFirstModelFailure;
      if (!failure) return { failing: false, queued: false };
      // Logged first, so a failed insert below doesn't lose the warning.
      logger.warn({
        event: "ocr.first_model_failing",
        unit: "log",
        ocr: { model: failure.model, failure_kind: failure.failureKind },
        count: failure.scans,
      });
      const queued = yield* use((db) => queueOcrAlert(db, failure));
      return { failing: true, queued };
    }).pipe(
      Effect.catchTag("DbError", (error) =>
        Effect.zipRight(
          annotateEvent({ error: errorFields(error) }),
          Effect.fail(new RetryableJobError({ kind: "db-error" })),
        ),
      ),
    ),
};
