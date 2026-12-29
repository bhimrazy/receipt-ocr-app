import "server-only";
import {
  drainOnce,
  JOB_REGISTRY,
  scheduleBackupCheck,
  scheduleMaintenance,
  scheduleOcrModelCheck,
  scheduleFileSizeBackfill,
  scheduleRecheck,
  tick,
  type WideEventFields,
} from "@receipt-ocr/core";
import { Effect } from "effect";
import { runtime } from "./runtime";

/**
 * In-process job execution: the upload and retry routes run the queue in the
 * request or in `after()`, and a cron calls the drain route. The job row is
 * durable either way, so work cut short by a deploy, a crash or the function's
 * time limit is picked up by the next drain, or by a poll that finds it.
 *
 * The runner writes the events: one `job.attempt` per attempt and a
 * `job.tick` summary per drain. `context` (the request id and the trigger)
 * is copied onto them, so a request's jobs can be found by its id.
 */

/** The routes' `maxDuration` (300 s), less room to log and return. `tests/lib/jobs.test.ts` ties these limits together. */
export const ROUTE_BUDGET_MS = 290_000;

/** A claimed receipt job needs at most the OCR deadline (50 s) plus its reads and writes. */
export const STOP_CLAIMING_BEFORE_MS = 60_000;

/** Long enough for a receipt's own backoffs (about 10 s, 20 s, 40 s); later retries wait for the next run. */
const MAX_WAIT_MS = 90_000;

const workerId = () => `web:${process.pid}:${crypto.randomUUID().slice(0, 8)}`;

/**
 * Runs due jobs (anyone's) until nothing is runnable or `deadline` (epoch ms,
 * measured from the route's start) is near. Sleeps through backoff only for
 * `waitFor`, the jobs this request is responsible for, and for at most
 * MAX_WAIT_MS. For `after()`.
 */
export async function drainJobs(
  deadline: number,
  context: WideEventFields,
  waitFor: readonly string[],
): Promise<void> {
  const startedAt = Date.now();
  const budgetMs = deadline - startedAt;
  if (budgetMs <= STOP_CLAIMING_BEFORE_MS) return;
  await runtime.runPromise(
    tick({
      worker: workerId(),
      registry: JOB_REGISTRY,
      budgetMs,
      startedAt,
      stopClaimingBeforeMs: STOP_CLAIMING_BEFORE_MS,
      waitForRetries: waitFor,
      maxWaitMs: MAX_WAIT_MS,
      context,
    }),
  );
}

/**
 * Runs one job now, in the request, if it can be claimed: the first attempt
 * of an upload the user is waiting on. Undefined when it couldn't be claimed
 * (the user is at the running cap, or the queue is paused).
 */
export const runJobNow = (jobId: string, context: WideEventFields) =>
  tick({
    worker: workerId(),
    registry: JOB_REGISTRY,
    budgetMs: STOP_CLAIMING_BEFORE_MS + 1_000,
    stopClaimingBeforeMs: STOP_CLAIMING_BEFORE_MS,
    ids: [jobId],
    waitForRetries: false,
    context,
  }).pipe(Effect.map((stats) => stats.runs.find((run) => run.jobId === jobId)));

/**
 * For `after()`: runs one job a request just enqueued or found due (a poll's
 * stalled receipt job, a delete's `storage.delete`), or returns at once if it
 * can't be claimed. Never other jobs, and the per-user running cap applies.
 */
export async function kickJob(jobId: string, context: WideEventFields): Promise<void> {
  await runtime.runPromise(runJobNow(jobId, context));
}

/** A safety cap on one pass; time ends it first, at about 5 to 10 s a receipt. */
export const DRAIN_MAX_JOBS = 100;
/** Slots per pass. Each uses one database connection, briefly two with its heartbeat, of the pool's 10. */
export const DRAIN_CONCURRENCY = 3;

/**
 * One bounded pass over the queue for the cron route; never sleeps for backoff. The cron is the
 * only clock the app has, so it also queues the daily jobs (maintenance, backup check, OCR model
 * check) and, once per deploy, the review-reasons recheck and the file-size backfill first. The
 * budget counts from `startedAt`, the route's own start, so none of that moves the last claim later.
 */
export const drainQueue = (startedAt: number, context: WideEventFields) =>
  Effect.gen(function* () {
    yield* Effect.all([
      scheduleMaintenance(),
      scheduleBackupCheck(),
      scheduleOcrModelCheck(),
      scheduleRecheck(),
      scheduleFileSizeBackfill(),
    ]);
    return yield* drainOnce({
      worker: workerId(),
      registry: JOB_REGISTRY,
      trigger: "drain",
      budgetMs: ROUTE_BUDGET_MS,
      startedAt,
      stopClaimingBeforeMs: STOP_CLAIMING_BEFORE_MS,
      maxJobs: DRAIN_MAX_JOBS,
      concurrency: DRAIN_CONCURRENCY,
      context,
    });
  });
