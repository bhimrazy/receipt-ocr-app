/**
 * The backup runner's entry point: `bun run --filter @receipt-ocr/core backup:run`, from
 * `.github/workflows/db-backup.yml` (or by hand, see docs/runbook.md, Backups).
 *
 *   BACKUP_DATABASE_URL            the source, as the `backup_runner` role (session pooler on Supabase)
 *   BACKUP_DATABASE_SSL_CA         optional PEM of the source's CA (Supabase); without it a remote
 *                                  host is verified against the public CAs
 *   BACKUP_ENCRYPTION_PUBLIC_KEYS  the owner's age recipients (`age1...`), one per line or comma
 *   BACKUP_S3_*                    the backup bucket (see bucket.ts)
 *   BACKUP_TRIGGER                 `schedule` or `manual`
 *   BACKUP_RUN_ID                  the requested run to claim (Back up now); optional
 *   BACKUP_RUNNER_URL              this CI run's page, stored on the run; optional
 *
 * A run with no database configured fails, scheduled or not: a green run must mean a copy was made
 * or an admin turned the schedule off.
 */
import { createDb, type DbClient } from "@receipt-ocr/db";
import { Cause, Effect, Exit } from "effect";
import { EnvConfigLive } from "../config";
import { isUuidV4 } from "../ids";
import { logger } from "../telemetry/logger";
import { errorFields } from "../telemetry/redact";
import { loadBackupBucketConfig } from "./bucket";
import { isPostQuantum, runBackup } from "./runner";
import { recordRunFailure } from "./runs";

const env = (name: string) => process.env[name]?.trim() || undefined;

/** age recipients, all classic or all post-quantum: age refuses a mix. */
export function parseRecipients(raw: string | undefined): string[] {
  const recipients = (raw ?? "").split(/[\s,]+/).filter(Boolean);
  if (recipients.length === 0 || recipients.some((r) => !/^age1[0-9a-z]+$/.test(r))) {
    throw new Error("BACKUP_ENCRYPTION_PUBLIC_KEYS must be age public keys (age1...).");
  }
  const postQuantum = recipients.filter(isPostQuantum);
  if (postQuantum.length > 0 && postQuantum.length < recipients.length) {
    throw new Error(
      "BACKUP_ENCRYPTION_PUBLIC_KEYS can't mix post-quantum keys (age1pq1..., age1tagpq1...) with other age1... keys.",
    );
  }
  return recipients;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The pool's URL. With a CA, `createDb` verifies against it. Without one, a remote host gets
 * `sslmode=verify-full` (Node's public CAs), so the runner never talks to a remote database in
 * the clear or unverified. Local hosts (tests, compose) are left as they are.
 */
export function poolUrl(url: string, sslCa: string | undefined) {
  const parsed = new URL(url);
  if (sslCa || LOCAL_HOSTS.has(parsed.hostname)) return url;
  parsed.searchParams.set("sslmode", "verify-full");
  return parsed.toString();
}

function fail(message: string): never {
  // Messages here are ours, never a driver's: CI logs of this repository are public.
  // The annotation puts the line on the run's summary page, not only in its log.
  const prefix = process.env.GITHUB_ACTIONS === "true" ? "::error::" : "";
  process.stderr.write(`${prefix}backup: ${message}\n`);
  process.exit(1);
}

/** Closes a run this process holds, so it doesn't wait an hour to be called dead. */
async function closeRun(db: DbClient, runId: string, failedStage: string, errorCode: string) {
  await recordRunFailure(db, runId, { finishedAt: new Date(), failedStage, errorCode }).catch(
    (error: unknown) =>
      logger.error({ event: "backup.record_failed", unit: "log", error: errorFields(error) }),
  );
}

async function main() {
  process.env.OTEL_SERVICE_NAME ??= "backup-runner";
  const trigger = env("BACKUP_TRIGGER") === "schedule" ? "schedule" : "manual";
  const databaseUrl = env("BACKUP_DATABASE_URL");
  if (!databaseUrl) {
    fail(
      "no backup exists for this run, because backups are not set up (BACKUP_DATABASE_URL is not set). Set-up steps: docs/production-environment.md, section 11.",
    );
  }
  const requestedRunId = env("BACKUP_RUN_ID") ?? null;
  if (requestedRunId && !isUuidV4(requestedRunId)) fail("BACKUP_RUN_ID is not a run id.");
  const runnerUrl = env("BACKUP_RUNNER_URL") ?? null;
  const sslCa = env("BACKUP_DATABASE_SSL_CA");
  // Two connections: the snapshot holder and the status writes. The dump can take minutes.
  const db = createDb(poolUrl(databaseUrl, sslCa), { max: 2, queryTimeoutMs: 60 * 60_000, sslCa });

  // A requested run is closed before any early exit, so Back up now isn't blocked by it.
  const refuse = async (code: string, message: string): Promise<never> => {
    if (requestedRunId) await closeRun(db, requestedRunId, "claim", code);
    fail(message);
  };
  if (runnerUrl && !runnerUrl.startsWith("https://github.com/")) {
    await refuse("bad_runner_url", "BACKUP_RUNNER_URL is not a GitHub run page.");
  }
  let recipients: string[] = [];
  try {
    recipients = parseRecipients(env("BACKUP_ENCRYPTION_PUBLIC_KEYS"));
  } catch (error) {
    await refuse("bad_recipients", (error as Error).message);
  }
  const bucketExit = await Effect.runPromiseExit(
    loadBackupBucketConfig.pipe(Effect.provide(EnvConfigLive)),
  );
  if (Exit.isFailure(bucketExit)) {
    return refuse("bucket_not_configured", "The backup bucket is not configured (BACKUP_S3_*).");
  }

  // GitHub stops a cancelled or timed-out job with SIGINT, then SIGTERM.
  let heldRunId: string | null = null;
  const onSignal = (signal: NodeJS.Signals) => {
    void (async () => {
      if (heldRunId) await closeRun(db, heldRunId, "runner", "interrupted");
      fail(`stopped by ${signal}.`);
    })();
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const exit = await Effect.runPromiseExit(
    runBackup({
      db,
      sourceUrl: databaseUrl,
      sslCa,
      bucket: bucketExit.value,
      recipients,
      trigger,
      requestedRunId,
      runnerUrl,
      onClaimed: (runId) => (heldRunId = runId),
    }),
  );
  // A defect skips the runner's own failure record.
  if (Exit.isFailure(exit) && Cause.findErrorOption(exit.cause)._tag === "None" && heldRunId) {
    await closeRun(db, heldRunId, "runner", "crashed");
  }
  await db.$client.end().catch(() => {});
  if (Exit.isSuccess(exit)) {
    const result = exit.value;
    if (result.outcome === "skipped") {
      // A scheduled run that found another in flight made no copy: red, so it is noticed.
      if (result.reason === "in_flight") fail("skipped: another backup is in flight.");
      process.stdout.write(`backup: skipped (${result.reason}).\n`);
      return;
    }
    const { manifest } = result;
    process.stdout.write(
      `backup: ${manifest.object}, ${manifest.encrypted.bytes} bytes encrypted, SHA-256 ` +
        `${manifest.encrypted.sha256}, restore check passed.\n`,
    );
    return;
  }
  const failure = Cause.findErrorOption(exit.cause);
  if (failure._tag === "Some") {
    fail(`failed at ${failure.value.stage} (${failure.value.code}).`);
  }
  logger.error({
    event: "backup.crashed",
    unit: "log",
    error: errorFields(Cause.squash(exit.cause)),
  });
  fail("crashed (see the event above).");
}

if (import.meta.main) await main();
