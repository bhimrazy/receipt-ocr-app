import {
  alias,
  and,
  backupRuns,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  sql,
  user,
  type DbClient,
} from "@receipt-ocr/db";
import { BACKUP_STALE_MINUTES, type BackupTier, type BackupTrigger } from "./policy";

/**
 * Reads and writes of `backup_runs`. Plain functions over a Drizzle client, so the app (through `Db`)
 * and the backup runner (its own pool, as `backup_runner`) share them. The runner's role may only
 * insert and update this table, so nothing the runner calls writes another one.
 */

export type BackupRun = typeof backupRuns.$inferSelect;

/** A run with the emails of the admins who requested or deleted it, for the panel. */
export type BackupRunListed = BackupRun & {
  requestedByEmail: string | null;
  deletedByEmail: string | null;
};

type Client = Pick<DbClient, "select" | "insert" | "update">;

/** Postgres's unique_violation: another run is already in flight (`backup_runs_one_live_idx`). */
export const isLiveRunConflict = (error: unknown) => {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  return (cause as { code?: string }).code === "23505";
};

/** The file still exists: finished, not deleted, not past its lifecycle date. */
const kept = () =>
  and(
    eq(backupRuns.status, "succeeded"),
    isNull(backupRuns.deletedAt),
    sql`${backupRuns.expiresAt} > now()`,
  );

const requester = alias(user, "requester");
const deleter = alias(user, "deleter");

/** The panel's two views: every copy still kept (about 17 at most), or the last `limit` runs. */
export async function listBackupRuns(
  db: Client,
  view: "kept" | "all",
  limit = 30,
): Promise<BackupRunListed[]> {
  const rows = await db
    .select({ run: backupRuns, requestedByEmail: requester.email, deletedByEmail: deleter.email })
    .from(backupRuns)
    .leftJoin(requester, eq(requester.id, backupRuns.requestedBy))
    .leftJoin(deleter, eq(deleter.id, backupRuns.deletedBy))
    .where(view === "kept" ? kept() : undefined)
    .orderBy(desc(backupRuns.requestedAt))
    .limit(view === "kept" ? 100 : limit);
  return rows.map(({ run, requestedByEmail, deletedByEmail }) => ({
    ...run,
    requestedByEmail,
    deletedByEmail,
  }));
}

/** How many copies are kept now, for the view switcher. */
export async function countKeptBackups(db: Client) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(backupRuns)
    .where(kept());
  return row?.n ?? 0;
}

/** The newest run that ended and the run in flight, whichever view the panel shows. */
export async function latestBackupRuns(db: Client) {
  const [lastFinished] = await db
    .select()
    .from(backupRuns)
    .where(inArray(backupRuns.status, ["succeeded", "failed"]))
    .orderBy(desc(backupRuns.finishedAt))
    .limit(1);
  const [inFlight] = await db
    .select()
    .from(backupRuns)
    .where(inArray(backupRuns.status, ["requested", "running"]))
    .limit(1);
  return { lastFinished: lastFinished ?? null, inFlight: inFlight ?? null };
}

/** When Back up now last started a run, for its cooldown; a request GitHub refused doesn't count. */
export async function lastManualRequestAt(db: Client) {
  const [row] = await db
    .select({ requestedAt: backupRuns.requestedAt })
    .from(backupRuns)
    .where(
      and(
        eq(backupRuns.trigger, "manual"),
        sql`${backupRuns.failedStage} is distinct from 'dispatch'`,
      ),
    )
    .orderBy(desc(backupRuns.requestedAt))
    .limit(1);
  return row?.requestedAt ?? null;
}

export async function findBackupRun(db: Client, id: string) {
  const [row] = await db.select().from(backupRuns).where(eq(backupRuns.id, id)).limit(1);
  return row ?? null;
}

/** The newest restorable copy: kept, and its restore check passed. */
export async function newestGoodBackup(db: Client) {
  const [row] = await db
    .select()
    .from(backupRuns)
    .where(and(kept(), eq(backupRuns.drillResult, "passed")))
    .orderBy(desc(backupRuns.finishedAt))
    .limit(1);
  return row ?? null;
}

/** Back up now: a `requested` run the workflow claims. Throws a unique violation while one is in flight. */
export async function insertRequestedRun(db: Client, requestedBy: string) {
  const [row] = await db
    .insert(backupRuns)
    .values({ trigger: "manual", tier: "manual", status: "requested", requestedBy })
    .returning();
  return row!;
}

/** A run the runner starts itself begins as `running`. Throws a unique violation while another is in flight. */
export async function insertRunningRun(
  db: Client,
  input: { trigger: BackupTrigger; tier: BackupTier; startedAt: Date; runnerUrl: string | null },
) {
  const [row] = await db
    .insert(backupRuns)
    .values({
      trigger: input.trigger,
      tier: input.tier,
      status: "running",
      requestedAt: input.startedAt,
      startedAt: input.startedAt,
      runnerUrl: input.runnerUrl,
    })
    .returning();
  return row!;
}

/** The runner takes a requested run; null when no such run is waiting (claimed, or closed). */
export async function claimRequestedRun(
  db: Client,
  id: string,
  input: { startedAt: Date; runnerUrl: string | null },
) {
  const [row] = await db
    .update(backupRuns)
    .set({ status: "running", startedAt: input.startedAt, runnerUrl: input.runnerUrl })
    .where(and(eq(backupRuns.id, id), eq(backupRuns.status, "requested")))
    .returning();
  return row ?? null;
}

export const setRunnerUrl = (db: Client, id: string, runnerUrl: string) =>
  db.update(backupRuns).set({ runnerUrl }).where(eq(backupRuns.id, id));

export type BackupRunResult = {
  finishedAt: Date;
  objectKey: string;
  dumpBytes: number;
  encryptedBytes: number;
  dumpSha256: string;
  encryptedSha256: string;
  tableCount: number;
  migrationCount: number;
  postgresVersion: number;
  expiresAt: Date;
  lockedUntil: Date;
};

export const recordRunSuccess = (db: Client, id: string, result: BackupRunResult) =>
  db
    .update(backupRuns)
    .set({ ...result, status: "succeeded", drillResult: "passed" })
    .where(eq(backupRuns.id, id));

/**
 * A failed run. `objectKey` and the lifecycle dates are kept when the file was uploaded before the
 * failure (a failed restore check), so the history says a file exists until it expires.
 */
export const recordRunFailure = (
  db: Client,
  id: string,
  failure: {
    finishedAt: Date;
    failedStage: string;
    errorCode: string;
    drillResult?: "failed";
    objectKey?: string;
    expiresAt?: Date;
    lockedUntil?: Date;
    postgresVersion?: number;
  },
) =>
  db
    .update(backupRuns)
    .set({ ...failure, status: "failed" })
    .where(and(eq(backupRuns.id, id), inArray(backupRuns.status, ["requested", "running"])));

/** Closes runs a dead runner left in flight; returns how many. */
export async function failStaleRuns(db: Client, now: Date) {
  const cutoff = new Date(now.getTime() - BACKUP_STALE_MINUTES * 60_000);
  const rows = await db
    .update(backupRuns)
    .set({ status: "failed", failedStage: "runner", errorCode: "timed_out", finishedAt: now })
    .where(
      and(inArray(backupRuns.status, ["requested", "running"]), lt(backupRuns.requestedAt, cutoff)),
    )
    .returning({ id: backupRuns.id });
  return rows.length;
}

export const markRunDeleted = (db: Client, id: string, input: { deletedBy: string; at: Date }) =>
  db
    .update(backupRuns)
    .set({ deletedAt: input.at, deletedBy: input.deletedBy })
    .where(and(eq(backupRuns.id, id), isNull(backupRuns.deletedAt)));
