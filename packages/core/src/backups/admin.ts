import { Effect } from "effect";
import { insertAudit, recordAudit, transact, type AuditActor } from "../audit";
import { Conflict, InvalidInput, NotFound } from "../errors";
import { Db } from "../services";
import { annotateEvent } from "../telemetry/current";
import { errorFields } from "../telemetry/redact";
import { BackupBucket, missingBackupBucketEnv } from "./bucket";
import { BackupDispatcher, backupDispatchConfigured } from "./dispatch";
import {
  backupDeleteRefusal,
  backupHealth,
  backupRunPhase,
  isGoodBackup,
  isStaleInFlight,
  nextScheduledBackup,
  type BackupHealth,
  type BackupRunPhase,
} from "./policy";
import {
  countKeptBackups,
  findBackupRun,
  insertRequestedRun,
  isLiveRunConflict,
  latestBackupRuns,
  listBackupRuns,
  markRunDeleted,
  newestGoodBackup,
  recordRunFailure,
  setRunnerUrl,
  type BackupRun,
  type BackupRunListed,
} from "./runs";
import { readBackupSettings, type BackupSettings } from "./settings";

/** One run as the panel shows it. */
export type BackupRunView = BackupRunListed & {
  phase: BackupRunPhase;
  /** Still `requested` or `running` in the table, but past the time a run can take. */
  stale: boolean;
  canDelete: boolean;
  canDownload: boolean;
};

export type BackupOverview = {
  /** App setting names missing on this server (never values). Empty when the panel can work. */
  missingEnv: string[];
  /** Back up now also needs the GitHub token; scheduled runs don't. */
  dispatchConfigured: boolean;
  settings: BackupSettings;
  health: BackupHealth;
  newestGood: BackupRun | null;
  /** The newest run that ended, good or not. */
  lastFinished: BackupRun | null;
  inFlight: BackupRun | null;
  nextScheduledAt: Date;
  keptCount: number;
  view: "kept" | "all";
  runs: BackupRunView[];
};

/** Health and the newest runs, for the Settings summary and the Operations alarm. */
export const backupStatus = (now = new Date()) =>
  Effect.gen(function* () {
    const { use } = yield* Db;
    const missingEnv = yield* missingBackupBucketEnv;
    const [settings, newestGood, latest] = yield* use((db) =>
      Promise.all([readBackupSettings(db), newestGoodBackup(db), latestBackupRuns(db)]),
    );
    const inFlight =
      latest.inFlight && !isStaleInFlight(latest.inFlight, now) ? latest.inFlight : null;
    return {
      configured: missingEnv.length === 0,
      missingEnv,
      settings,
      newestGood,
      lastFinished: latest.lastFinished,
      inFlight,
      health: backupHealth({
        scheduleEnabled: settings.scheduleEnabled,
        newestGood,
        lastFinished: latest.lastFinished,
        now,
      }),
    };
  });

/** Everything the backups page shows. */
export const backupOverview = (view: "kept" | "all", now = new Date()) =>
  Effect.gen(function* () {
    const { use } = yield* Db;
    const status = yield* backupStatus(now);
    const dispatchConfigured = yield* backupDispatchConfigured;
    const [rows, keptCount] = yield* use((db) =>
      Promise.all([listBackupRuns(db, view), countKeptBackups(db)]),
    );
    const newestGoodRunId = status.newestGood?.id ?? null;
    const runs: BackupRunView[] = rows.map((run) => ({
      ...run,
      phase: backupRunPhase(run, now),
      stale: isStaleInFlight(run, now),
      canDelete: backupDeleteRefusal(run, { newestGoodRunId, now }) === null,
      canDownload: isGoodBackup(run, now),
    }));
    return {
      missingEnv: status.missingEnv,
      dispatchConfigured,
      settings: status.settings,
      health: status.health,
      newestGood: status.newestGood,
      lastFinished: status.lastFinished,
      inFlight: status.inFlight,
      nextScheduledAt: nextScheduledBackup(now),
      keptCount,
      view,
      runs,
    } satisfies BackupOverview;
  });

/**
 * Back up now: records a requested run with its audit row, then starts the workflow for it. If
 * GitHub refuses, the run is closed as failed at `dispatch` so the next request isn't blocked.
 */
export const requestBackupNow = (audit: AuditActor) =>
  Effect.gen(function* () {
    if (!(yield* backupDispatchConfigured)) {
      return yield* new InvalidInput({
        message: "Back up now isn't set up on this server. Scheduled backups still run.",
      });
    }
    const run = yield* transact(async (tx) => {
      const row = await insertRequestedRun(tx, audit.actor.id).catch((error: unknown) => {
        if (isLiveRunConflict(error)) {
          throw new Conflict({ message: "A backup is already running. Wait for it to finish." });
        }
        throw error;
      });
      await insertAudit(tx, {
        ...audit,
        action: "backups.run_requested",
        targetType: "backup",
        targetId: row.id,
        targetLabel: "Back up now",
      });
      return row;
    });
    yield* annotateEvent({ backup: { run_id: run.id, trigger: "manual", tier: "manual" } });
    const { use } = yield* Db;
    const dispatcher = yield* BackupDispatcher;
    const dispatched = yield* dispatcher.dispatch(run.id).pipe(
      Effect.tapError((error) =>
        Effect.zipRight(
          annotateEvent({ error: errorFields(error) }),
          use((db) =>
            recordRunFailure(db, run.id, {
              finishedAt: new Date(),
              failedStage: "dispatch",
              errorCode: error._tag === "BackupDispatchError" ? error.kind : "not_configured",
            }),
          ).pipe(Effect.ignore),
        ),
      ),
      Effect.mapError(
        () =>
          new Conflict({
            message: "GitHub didn't start the backup. Check the token and try again.",
          }),
      ),
    );
    if (dispatched.runnerUrl) {
      yield* use((db) => setRunnerUrl(db, run.id, dispatched.runnerUrl!)).pipe(Effect.ignore);
    }
    return run.id;
  });

/** R2 answers a delete its bucket lock refuses with 409 `ObjectLockedByBucketPolicy`. */
const isLockedByBucket = (error: { _tag: string; cause?: unknown }) => {
  if (error._tag !== "StorageError") return false;
  const cause = error.cause as
    { name?: string; $metadata?: { httpStatusCode?: number } } | undefined;
  return cause?.name === "ObjectLockedByBucketPolicy" || cause?.$metadata?.httpStatusCode === 409;
};

const loadRun = (runId: string) =>
  Effect.gen(function* () {
    const { use } = yield* Db;
    const run = yield* use((db) => findBackupRun(db, runId));
    if (!run) return yield* new NotFound({ message: "That backup no longer exists." });
    return run;
  });

/** A 5-minute download link for one encrypted backup, recorded in the audit log first. */
export const backupDownloadUrl = (runId: string, audit: AuditActor) =>
  Effect.gen(function* () {
    const run = yield* loadRun(runId);
    if (!run.objectKey || !isGoodBackup(run, new Date())) {
      return yield* new Conflict({ message: "This backup can't be downloaded." });
    }
    yield* recordAudit({
      ...audit,
      action: "backups.download",
      targetType: "backup",
      targetId: run.id,
      targetLabel: run.objectKey,
    });
    yield* annotateEvent({ backup: { run_id: run.id, tier: run.tier } });
    const bucket = yield* BackupBucket;
    return yield* bucket.downloadUrl(run.objectKey, run.objectKey.split("/").at(-1)!);
  });

/**
 * Deletes a manual copy the retention rules allow, then marks the run deleted with its audit row.
 * The object goes first: if marking fails, deleting again is harmless (a missing key deletes fine).
 */
export const deleteBackup = (runId: string, audit: AuditActor) =>
  Effect.gen(function* () {
    const { use } = yield* Db;
    const now = new Date();
    const [run, newestGood] = yield* use((db) =>
      Promise.all([findBackupRun(db, runId), newestGoodBackup(db)]),
    );
    if (!run) return yield* new NotFound({ message: "That backup no longer exists." });
    const refusal = backupDeleteRefusal(run, { newestGoodRunId: newestGood?.id ?? null, now });
    if (refusal) return yield* new Conflict({ message: refusal });
    const bucket = yield* BackupBucket;
    yield* bucket
      .remove(run.objectKey!)
      .pipe(
        Effect.catchIf(isLockedByBucket, () =>
          Effect.fail(
            new Conflict({ message: "The bucket's lock rule still protects this backup." }),
          ),
        ),
      );
    yield* annotateEvent({ backup: { run_id: run.id, tier: run.tier } });
    yield* transact(async (tx) => {
      await markRunDeleted(tx, run.id, { deletedBy: audit.actor.id, at: now });
      await insertAudit(tx, {
        ...audit,
        action: "backups.delete",
        targetType: "backup",
        targetId: run.id,
        targetLabel: run.objectKey,
      });
    });
  });
