import { sql } from "@receipt-ocr/db";
import { Clock, Effect, Result } from "effect";
import { z } from "zod";
import { clearProviderTokens } from "../../account-security";
import {
  clearAllowanceKeys,
  purgeAdminAuditLog,
  purgeExpiredSessions,
  purgeInvitations,
  purgeStepUpEvents,
  purgeVerifications,
} from "../../retention";
import type { DbError } from "../../errors";
import { purgeOriginals } from "../../originals";
import { Db } from "../../services";
import { purgeRateLimits } from "../../workspace";
import { purgeStepUpCodes } from "../../step-up/store";
import { purgeSupportMessages } from "../../support";
import { annotateEvent } from "../../telemetry/current";
import { logger } from "../../telemetry/logger";
import { errorFields } from "../../telemetry/redact";
import { RetryableJobError, type JobDefinition, type NewJob } from "../definition";
import { enqueueJob } from "../queue";
import { purgeFinishedJobs } from "../retention";
import { SWEPT_PREFIXES, storageOrphanSweepJob } from "./storage-orphan-sweep";

export const MAINTENANCE_PURGE = "maintenance.purge";
const MAINTENANCE_PURGE_MAX_ATTEMPTS = 5;

/** Rows per delete statement, so each stays far below the statement timeout. */
export const PURGE_BATCH = 500;
/** Batches per run. Anything left waits for the next day's run. */
const PURGE_MAX_BATCHES = 20;
/**
 * No batch starts after this much of the run. One batch can take the client's 15 s query timeout,
 * so the run ends within about 45 s: inside the 60 s a drain leaves its last job and the 120 s lease.
 */
export const PURGE_BUDGET_MS = 30_000;
/** Tables in a row that may fail before the run stops: past that the database is likely down. */
const PURGE_MAX_FAILED_IN_A_ROW = 2;

const maintenancePurgePayload = z.object({});
type MaintenancePurgePayload = z.infer<typeof maintenancePurgePayload>;

/**
 * The run for `day` (`YYYY-MM-DD`, UTC), due at its 00:00 UTC and keyed by it. The key dedupes only
 * against a live job, so the scheduler keys by tomorrow (not today): that stops a drain from
 * queueing a second run on the day the first one finished.
 */
export const maintenancePurgeJob = (day: string): NewJob => ({
  kind: MAINTENANCE_PURGE,
  payload: {} satisfies MaintenancePurgePayload,
  maxAttempts: MAINTENANCE_PURGE_MAX_ATTEMPTS,
  priority: 9,
  idempotencyKey: `${MAINTENANCE_PURGE}:${day}`,
  runAt: new Date(`${day}T00:00:00Z`),
});

/**
 * Queues tomorrow's purge unless it is already queued: an insert that conflicts away on every
 * drain but the first of the day. Tomorrow is read from the database clock, the one the claim
 * compares `run_at` with, so a web server's clock can't key a run for a day that has already begun.
 * A failure is logged and never fails the caller's drain.
 */
export const scheduleMaintenance = () =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const { rows } = await db.execute<{ day: string }>(
        sql`select to_char((now() at time zone 'UTC')::date + 1, 'YYYY-MM-DD') as day`,
      );
      const day = rows[0]?.day;
      if (day) await enqueueJob(db, maintenancePurgeJob(day));
    }),
  ).pipe(
    Effect.asVoid,
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.error({ event: "jobs.schedule_failed", unit: "log", error: errorFields(error) }),
      ),
    ),
  );

/** Queues today's orphan sweeps (UTC, by the database clock), one per prefix; a no-op while one is live. */
const queueOrphanSweep = Effect.flatMap(Db, ({ use }) =>
  use(async (db) => {
    const { rows } = await db.execute<{ day: string }>(
      sql`select to_char((now() at time zone 'UTC')::date, 'YYYY-MM-DD') as day`,
    );
    const day = rows[0]?.day;
    if (!day) return;
    for (const prefix of SWEPT_PREFIXES) {
      await enqueueJob(db, storageOrphanSweepJob({ day, part: 0, prefix }));
    }
  }),
);

/**
 * Runs one table's purge until a batch comes back short, the batch budget is spent or `deadline`
 * (epoch ms) has passed. A failed batch ends this table's purge and is returned with the rows deleted
 * before it.
 */
const inBatches = <R>(
  purge: (limit: number) => Effect.Effect<number, DbError, R>,
  deadline: number,
) =>
  Effect.gen(function* () {
    let deleted = 0;
    for (let batch = 0; batch < PURGE_MAX_BATCHES; batch++) {
      if ((yield* Clock.currentTimeMillis) >= deadline) break;
      const result = yield* Effect.result(purge(PURGE_BATCH));
      if (Result.isFailure(result)) return { deleted, error: result.failure };
      deleted += result.success;
      if (result.success < PURGE_BATCH) break;
    }
    return { deleted, error: undefined };
  });

/** In run order; the keys name the tables in the run's `counts` and `failed_tables`. */
const PURGES = {
  // First: full photos have a deadline the settings page states, and must not wait on a backlog below.
  originals: purgeOriginals,
  support_messages: purgeSupportMessages,
  step_up_codes: purgeStepUpCodes,
  jobs_succeeded: (n: number) => purgeFinishedJobs("succeeded", n),
  jobs_failed: (n: number) => purgeFinishedJobs("failed", n),
  sessions: purgeExpiredSessions,
  step_up_events: purgeStepUpEvents,
  invitations: purgeInvitations,
  verifications: purgeVerifications,
  admin_audit_log: purgeAdminAuditLog,
  rate_limits: purgeRateLimits,
  provider_tokens: clearProviderTokens,
  allowance_keys: clearAllowanceKeys,
} satisfies Record<string, (limit: number) => Effect.Effect<number, DbError, Db>>;

type PurgeTable = keyof typeof PURGES;

/** Deletes data past its retention period, in batches; a retry after a partial run is safe. */
export const maintenancePurge: JobDefinition<MaintenancePurgePayload, Db> = {
  kind: MAINTENANCE_PURGE,
  payload: maintenancePurgePayload,
  maxAttempts: MAINTENANCE_PURGE_MAX_ATTEMPTS,
  leaseSeconds: 120,
  backoff: { baseMs: 60_000, capMs: 60 * 60_000 },

  run: (_payload, { job, attempt }) =>
    Effect.gen(function* () {
      const deadline = (yield* Clock.currentTimeMillis) + PURGE_BUDGET_MS;
      const deleted: Partial<Record<PurgeTable, number>> = {};
      const failed: PurgeTable[] = [];
      let failedInARow = 0;
      let firstError: DbError | undefined;
      // A table that fails (a batch past the statement timeout) doesn't stop the tables after it, but
      // failures in a row (the database is down) or the time budget do. Tables not run are missing
      // from `counts`; the retry runs them.
      for (const table of Object.keys(PURGES) as PurgeTable[]) {
        if (failedInARow >= PURGE_MAX_FAILED_IN_A_ROW) break;
        if ((yield* Clock.currentTimeMillis) >= deadline) break;
        const result = yield* inBatches(PURGES[table], deadline);
        deleted[table] = result.deleted;
        if (result.error) {
          failed.push(table);
          failedInARow++;
          firstError ??= result.error;
        } else {
          failedInARow = 0;
        }
      }
      yield* annotateEvent({
        count: Object.values(deleted).reduce((sum, n) => sum + n, 0),
        counts: deleted,
        ...(failed.length > 0 && { failed_tables: failed }),
      });
      // Once a day: on the attempt that succeeds, or on the last one if none does.
      if (!firstError || attempt >= job.maxAttempts) yield* queueOrphanSweep;
      // Failing after the other tables ran lets the retry redo the failed ones; every purge is safe to repeat.
      if (firstError) return yield* Effect.fail(firstError);
      return deleted;
    }).pipe(
      Effect.catchTag("DbError", (error) =>
        Effect.andThen(
          annotateEvent({ error: errorFields(error) }),
          Effect.fail(new RetryableJobError({ kind: "db-error" })),
        ),
      ),
    ),
};
