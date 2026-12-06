/**
 * The backup runner's entry point: `bun run --filter @receipt-ocr/core backup:run`, from
 * `.github/workflows/db-backup.yml` (or by hand, see docs/runbook.md, Backups).
 *
 *   BACKUP_DATABASE_URL            the source, as the `backup_runner` role (session pooler on Supabase)
 *   BACKUP_DATABASE_SSL_CA         optional PEM of the source's CA (Supabase); verified when set
 *   BACKUP_ENCRYPTION_PUBLIC_KEYS  the owner's age recipients (`age1...`), one per line or comma
 *   BACKUP_S3_*                    the backup bucket (see bucket.ts)
 *   BACKUP_TRIGGER                 `schedule` or `manual`
 *   BACKUP_RUN_ID                  the requested run to claim (Back up now); optional
 *   BACKUP_RUNNER_URL              this CI run's page, stored on the run; optional
 *
 * A scheduled run with no database configured exits 0, so the nightly workflow stays green until
 * the owner sets backups up.
 */
import { createDb } from "@receipt-ocr/db";
import { Cause, Effect, Exit } from "effect";
import { isUuidV4 } from "../ids";
import { logger } from "../telemetry/logger";
import { errorFields } from "../telemetry/redact";
import { loadBackupBucketConfig } from "./bucket";
import { runBackup } from "./runner";

const env = (name: string) => process.env[name]?.trim() || undefined;

/** age recipients: X25519 (`age1...`) or post-quantum hybrid (`age1pq1...`). */
export function parseRecipients(raw: string | undefined): string[] {
  const recipients = (raw ?? "").split(/[\s,]+/).filter(Boolean);
  if (recipients.length === 0 || recipients.some((r) => !/^age1[0-9a-z]+$/.test(r))) {
    throw new Error("BACKUP_ENCRYPTION_PUBLIC_KEYS must be age public keys (age1...).");
  }
  return recipients;
}

function fail(message: string): never {
  // Messages here are ours, never a driver's: CI logs of this repository are public.
  process.stderr.write(`backup: ${message}\n`);
  process.exit(1);
}

async function main() {
  process.env.OTEL_SERVICE_NAME ??= "backup-runner";
  const trigger = env("BACKUP_TRIGGER") === "schedule" ? "schedule" : "manual";
  const databaseUrl = env("BACKUP_DATABASE_URL");
  if (!databaseUrl) {
    if (trigger === "schedule") {
      process.stdout.write("backup: not set up (no BACKUP_DATABASE_URL), nothing to do.\n");
      return;
    }
    fail("BACKUP_DATABASE_URL is not set.");
  }
  const requestedRunId = env("BACKUP_RUN_ID") ?? null;
  if (requestedRunId && !isUuidV4(requestedRunId)) fail("BACKUP_RUN_ID is not a run id.");
  let recipients: string[];
  try {
    recipients = parseRecipients(env("BACKUP_ENCRYPTION_PUBLIC_KEYS"));
  } catch (error) {
    fail((error as Error).message);
  }
  const bucketExit = await Effect.runPromiseExit(loadBackupBucketConfig);
  if (Exit.isFailure(bucketExit)) fail("The backup bucket is not configured (BACKUP_S3_*).");
  const sslCa = env("BACKUP_DATABASE_SSL_CA");
  // Two connections: the snapshot holder and the status writes. The dump can take minutes.
  const db = createDb(databaseUrl, { max: 2, queryTimeoutMs: 60 * 60_000, sslCa });

  const exit = await Effect.runPromiseExit(
    runBackup({
      db,
      sourceUrl: databaseUrl,
      sslCa,
      bucket: bucketExit.value,
      recipients,
      trigger,
      requestedRunId,
      runnerUrl: env("BACKUP_RUNNER_URL") ?? null,
    }),
  );
  await db.$client.end().catch(() => {});
  if (Exit.isSuccess(exit)) {
    const result = exit.value;
    process.stdout.write(
      result.outcome === "skipped"
        ? `backup: skipped (${result.reason}).\n`
        : `backup: ${result.manifest.object}, ${result.manifest.encrypted.bytes} bytes encrypted, ` +
            `${Object.keys(result.manifest.tables).length} tables, restore drill passed.\n`,
    );
    return;
  }
  const failure = Cause.failureOption(exit.cause);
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
