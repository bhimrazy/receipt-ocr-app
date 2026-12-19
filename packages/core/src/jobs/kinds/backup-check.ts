import { sql } from "@receipt-ocr/db";
import { Effect } from "effect";
import { z } from "zod";
import { backupHealth } from "../../backups/policy";
import { failStaleRuns, newestGoodBackup } from "../../backups/runs";
import { readBackupSettings } from "../../backups/settings";
import { Db } from "../../services";
import { annotateEvent } from "../../telemetry/current";
import { logger } from "../../telemetry/logger";
import { errorFields } from "../../telemetry/redact";
import { RetryableJobError, type JobDefinition, type NewJob } from "../definition";
import { enqueueJob } from "../queue";

export const BACKUP_CHECK = "backup.check";
const BACKUP_CHECK_MAX_ATTEMPTS = 3;

/** 2 h 30 min after the 21:15 UTC slot; overdue is judged by the copy's age, not by this time. */
const CHECK_TIME_UTC = "23:45:00";

const backupCheckPayload = z.object({});
type BackupCheckPayload = z.infer<typeof backupCheckPayload>;

/** The check for `day` (UTC), keyed by it; scheduled a day ahead, like the maintenance purge. */
export const backupCheckJob = (day: string): NewJob => ({
  kind: BACKUP_CHECK,
  payload: {} satisfies BackupCheckPayload,
  maxAttempts: BACKUP_CHECK_MAX_ATTEMPTS,
  priority: 9,
  idempotencyKey: `${BACKUP_CHECK}:${day}`,
  runAt: new Date(`${day}T${CHECK_TIME_UTC}Z`),
});

/** Queues tomorrow's check unless it is queued already; a failure is logged, never the drain's. */
export const scheduleBackupCheck = () =>
  Effect.flatMap(Db, ({ use }) =>
    use(async (db) => {
      const { rows } = await db.execute<{ day: string }>(
        sql`select to_char((now() at time zone 'UTC')::date + 1, 'YYYY-MM-DD') as day`,
      );
      const day = rows[0]?.day;
      if (day) await enqueueJob(db, backupCheckJob(day));
    }),
  ).pipe(
    Effect.asVoid,
    Effect.catchAll((error) =>
      Effect.sync(() =>
        logger.error({
          event: "jobs.schedule_failed",
          unit: "log",
          kind: BACKUP_CHECK,
          error: errorFields(error),
        }),
      ),
    ),
  );

/**
 * Closes runs a dead runner left in flight, then raises `backup.overdue` (error level, for the
 * alert) when scheduled backups are on and the newest good copy is older than
 * `BACKUP_MAX_AGE_HOURS`, so a run GitHub starts hours late doesn't alert; a missed day does, at the
 * next check. It runs daily at 23:45 UTC.
 */
export const backupCheck: JobDefinition<BackupCheckPayload, Db> = {
  kind: BACKUP_CHECK,
  payload: backupCheckPayload,
  maxAttempts: BACKUP_CHECK_MAX_ATTEMPTS,
  leaseSeconds: 60,
  backoff: { baseMs: 60_000, capMs: 30 * 60_000 },

  run: () =>
    Effect.gen(function* () {
      const { use } = yield* Db;
      const now = new Date();
      const [timedOut, settings, newestGood] = yield* use(
        async (db) =>
          [
            await failStaleRuns(db, now),
            await readBackupSettings(db),
            await newestGoodBackup(db),
          ] as const,
      );
      const health = backupHealth({
        scheduleEnabled: settings.scheduleEnabled,
        enabledAt: settings.updatedAt,
        newestGood,
        now,
      });
      const sinceHours = (from: Date | null | undefined) =>
        from ? Math.round(((now.getTime() - from.getTime()) / 3_600_000) * 10) / 10 : undefined;
      const overdue = health === "overdue";
      yield* annotateEvent({
        count: timedOut,
        backup: {
          outcome: health,
          ...(newestGood?.finishedAt
            ? { hours_since_success: sinceHours(newestGood.finishedAt) }
            : {}),
        },
      });
      if (overdue) {
        logger.error({
          event: "backup.overdue",
          unit: "log",
          backup: {
            outcome: health,
            ...(newestGood?.finishedAt
              ? { run_id: newestGood.id, hours_since_success: sinceHours(newestGood.finishedAt) }
              : {}),
          },
        });
      }
      return { timedOut, health, overdue };
    }).pipe(
      Effect.catchTag("DbError", (error) =>
        Effect.zipRight(
          annotateEvent({ error: errorFields(error) }),
          Effect.fail(new RetryableJobError({ kind: "db-error" })),
        ),
      ),
    ),
};
