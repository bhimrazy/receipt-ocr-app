import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { DbClient } from "@receipt-ocr/db";
import {
  backupManifestKey,
  backupObjectKey,
  getObject,
  putObject,
  type S3StorageConfig,
} from "@receipt-ocr/storage";
import {
  Decrypter,
  Encrypter,
  generateHybridIdentity,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { Effect } from "effect";
import { TaggedErrorWithCause } from "../errors";
import { logger } from "../telemetry/logger";
import { errorFields } from "../telemetry/redact";
import { backupRetentionDates, backupTierFor, type BackupTier, type BackupTrigger } from "./policy";
import { BackupStepError, dockerPostgresTools, type PostgresTools } from "./postgres-tools";
import {
  claimRequestedRun,
  failStaleRuns,
  insertRunningRun,
  isLiveRunConflict,
  recordRunFailure,
  recordRunSuccess,
} from "./runs";
import { readBackupSettings } from "./settings";

/**
 * One backup: claim or start a run, dump from an exported snapshot, encrypt with age, upload, read it
 * back, restore it into a scratch Postgres and compare every table's row count with the snapshot's,
 * then write the manifest and record the run. Runs in CI (`.github/workflows/db-backup.yml`) through
 * `cli.ts`; any failure marks the run failed at its stage.
 */

/** Only the app's schemas: Supabase's own (`auth`, `storage`, ...) are not ours to restore. */
export const BACKUP_SCHEMAS = ["public", "drizzle"] as const;

/** Bearer secrets and counters, kept out of every backup: a restore signs everyone out. */
export const BACKUP_EXCLUDED_TABLE_DATA = [
  "public.session",
  "public.verification",
  "public.rate_limit",
  "public.app_rate_limits",
  "public.step_up_codes",
] as const;

const MIGRATIONS_TABLE = "drizzle.__drizzle_migrations";

export type BackupStage = "claim" | "dump" | "encrypt" | "upload" | "verify" | "drill" | "record";

export class BackupStageFailed extends TaggedErrorWithCause("BackupStageFailed")<{
  readonly stage: BackupStage;
  readonly code: string;
  readonly cause?: unknown;
}> {}

/** Written beside each backup once its drill passed: the bucket stays readable without the database. */
export type BackupManifest = {
  format: 1;
  runId: string;
  trigger: BackupTrigger;
  tier: BackupTier;
  createdAt: string;
  object: string;
  postgres: { serverVersionNum: number };
  schemas: readonly string[];
  excludedTableData: readonly string[];
  migrations: number;
  /** Row counts per `schema.table` in the snapshot, excluded tables left out. */
  tables: Record<string, number>;
  dump: { format: "custom"; compress: "zstd"; bytes: number; sha256: string };
  encrypted: { tool: "age"; bytes: number; sha256: string };
  drill: { restored: true; rowCountsMatch: true };
};

export type BackupRunnerInput = {
  db: DbClient;
  /** The source as `pg_dump` reaches it (the same URL the pool uses). */
  sourceUrl: string;
  bucket: S3StorageConfig;
  /** The owner's age recipients (`age1...`). */
  recipients: readonly string[];
  trigger: BackupTrigger;
  /** Set when the panel requested this run (Back up now). */
  requestedRunId: string | null;
  runnerUrl: string | null;
  /** PEM of the CA that signs the source's certificate, when no public CA does (Supabase). */
  sslCa?: string;
  tools?: (serverMajor: number, workDir: string) => PostgresTools;
  /** The bucket calls; tests swap them to fail an upload or change what comes back. */
  objects?: { put: typeof putObject; get: typeof getObject };
  /** Called once a run row is held, so the caller can close it if the process is stopped. */
  onClaimed?: (runId: string) => void;
  now?: () => Date;
};

export type BackupRunnerResult =
  | { outcome: "skipped"; reason: "schedule_off" | "in_flight" }
  | { outcome: "succeeded"; runId: string; manifest: BackupManifest };

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;
const quoteLiteral = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** Lists the tables of the backed-up schemas, as `schema.table`. */
export const TABLES_STATEMENT = `select coalesce(json_agg(schemaname || '.' || tablename order by 1), '[]') from pg_tables where schemaname in (${BACKUP_SCHEMAS.map(quoteLiteral).join(", ")})`;

/** One statement that counts every table's rows: `{"schema.table": n}`. */
export function rowCountStatement(tables: readonly string[]) {
  if (tables.length === 0) return "select '{}'::json";
  const parts = tables.map((qualified) => {
    const [schema, table] = qualified.split(/\.(.*)/s);
    return `select ${quoteLiteral(qualified)} as name, count(*) as n from ${quoteIdent(schema!)}.${quoteIdent(table!)}`;
  });
  return `select json_object_agg(name, n) from (${parts.join(" union all ")}) c`;
}

const isExcluded = (table: string) =>
  (BACKUP_EXCLUDED_TABLE_DATA as readonly string[]).includes(table);

/**
 * Tables whose restored row counts differ from the source's. The data-excluded tables are not
 * counted on the source (the runner's role can't read them) and must be empty after the restore.
 */
export function rowCountMismatches(
  source: Record<string, number>,
  restored: Record<string, number>,
): string[] {
  const names = new Set([...Object.keys(source), ...Object.keys(restored)]);
  return [...names].sort().filter((name) => {
    if (isExcluded(name)) return restored[name] !== 0;
    if (!(name in source) || !(name in restored)) return true;
    return source[name] !== restored[name];
  });
}

/** A short code for a failure, from our own vocabulary or the driver's; never a message. */
export function failureCode(cause: unknown): string {
  type Failure = { code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
  // Drizzle wraps the driver's error as its `cause`.
  for (let error = cause as Failure | null, depth = 0; error && depth < 3; depth++) {
    if (error instanceof BackupStepError) return error.code;
    if (typeof error.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)) {
      return `db_${error.code.toLowerCase()}`;
    }
    if (error.message === "Query read timeout") return "db_query_timeout";
    // S3 errors carry the service's code as their name (`NoSuchBucket`, `AccessDenied`).
    if (
      "$metadata" in error &&
      typeof error.name === "string" &&
      /^[A-Za-z]{3,40}$/.test(error.name)
    ) {
      return `s3_${error.name.replace(/[A-Z]/g, (c, i: number) => (i ? "_" : "") + c.toLowerCase())}`;
    }
    error = error.cause as Failure | null;
  }
  return "unexpected";
}

async function sha256File(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The two post-quantum kinds age knows; it refuses to mix them with classic ones in one file. */
export const isPostQuantum = (recipient: string) => /^age1(tag)?pq1/.test(recipient);

/** Of the owner's kind, so age accepts it next to the owner's keys. */
export function drillIdentityFor(recipients: readonly string[]) {
  return recipients.some(isPostQuantum) ? generateHybridIdentity() : generateX25519Identity();
}

export async function encryptFile(from: string, to: string, recipients: readonly string[]) {
  const encrypter = new Encrypter();
  for (const recipient of recipients) encrypter.addRecipient(recipient);
  const encrypted = await encrypter.encrypt(
    Readable.toWeb(createReadStream(from)) as ReadableStream<Uint8Array>,
  );
  await pipeline(Readable.fromWeb(encrypted as never), createWriteStream(to, { mode: 0o600 }));
}

export async function decryptToFile(ciphertext: Uint8Array, identity: string, to: string) {
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  await writeFile(to, await decrypter.decrypt(ciphertext), { mode: 0o600 });
}

type Snapshot = {
  serverVersionNum: number;
  /** Row counts of the tables whose data is backed up. */
  tables: Record<string, number>;
  /** Every table in the dump, the data-excluded ones included. */
  tableCount: number;
};

/**
 * Counts every table and runs `pg_dump` inside one exported snapshot, so the counts describe exactly
 * the dumped data while the app keeps writing. The read-only transaction stays open for the dump:
 * that is the point, and why this runs on its own connection in CI, never on the app's pool.
 * `row_security = off` makes a role that row-level security would filter fail instead of counting
 * (and dumping) fewer rows.
 */
async function dumpInSnapshot(
  input: BackupRunnerInput,
  workDir: string,
  makeTools: NonNullable<BackupRunnerInput["tools"]>,
): Promise<Snapshot> {
  const client = await input.db.$client.connect();
  try {
    await client.query(
      "set statement_timeout = 0; set idle_in_transaction_session_timeout = 0; set row_security = off",
    );
    await client.query("begin isolation level repeatable read read only");
    const { rows } = await client.query<{ snapshot: string; version: number }>(
      "select pg_export_snapshot() as snapshot, current_setting('server_version_num')::int as version",
    );
    const { snapshot, version } = rows[0]!;
    const tables = (await client.query<{ list: string[] }>(`select (${TABLES_STATEMENT}) as list`))
      .rows[0]!.list;
    if (tables.length === 0) throw new BackupStepError("no_tables");
    const counts = (
      await client.query<{ counts: Record<string, string> }>(
        `select (${rowCountStatement(tables.filter((table) => !isExcluded(table)))}) as counts`,
      )
    ).rows[0]!.counts;
    await makeTools(Math.floor(version / 10_000), workDir).dump({
      sourceUrl: input.sourceUrl,
      snapshot,
      file: "backup.dump",
      schemas: BACKUP_SCHEMAS,
      excludeTableData: BACKUP_EXCLUDED_TABLE_DATA,
    });
    await client.query("commit");
    return {
      serverVersionNum: version,
      tableCount: tables.length,
      tables: Object.fromEntries(Object.entries(counts).map(([name, n]) => [name, Number(n)])),
    };
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    // Its session settings (no timeouts, row security off) must not go back to the pool.
    client.release(true);
  }
}

/** Restores the drill copy into a scratch Postgres and checks it against the snapshot. */
async function restoreDrill(tools: PostgresTools, snapshot: Snapshot) {
  const scratch = await tools.startScratch();
  try {
    await scratch.restore("drill.dump");
    const tables = JSON.parse(await scratch.queryValue(TABLES_STATEMENT)) as string[];
    const restored = JSON.parse(await scratch.queryValue(rowCountStatement(tables))) as Record<
      string,
      number
    > | null;
    if (rowCountMismatches(snapshot.tables, restored ?? {}).length > 0) {
      throw new BackupStepError("row_counts_differ");
    }
  } finally {
    await scratch.stop().catch(() => {});
  }
}

export const runBackup = (input: BackupRunnerInput) =>
  Effect.gen(function* () {
    const now = input.now ?? (() => new Date());
    const makeTools =
      input.tools ??
      ((serverMajor, workDir) => dockerPostgresTools({ serverMajor, workDir, sslCa: input.sslCa }));
    const objects = input.objects ?? { put: putObject, get: getObject };
    const startedAt = now();
    const timings: Record<string, number> = {};
    const stage = <A>(name: BackupStage, body: () => Promise<A>) =>
      Effect.tryPromise({
        try: async () => {
          const start = performance.now();
          try {
            return await body();
          } finally {
            timings[name] = Math.round(performance.now() - start);
          }
        },
        catch: (cause) => new BackupStageFailed({ stage: name, code: failureCode(cause), cause }),
      });

    const claimed = yield* stage("claim", async () => {
      // Without it, row-level security hides every row instead of failing: the setting would read
      // as off and the run would skip in silence.
      const { rows } = await input.db.$client.query<{ bypass: boolean }>(
        "select rolsuper or rolbypassrls as bypass from pg_roles where rolname = current_user",
      );
      if (!rows[0]?.bypass) throw new BackupStepError("role_without_bypassrls");
      if (input.requestedRunId) {
        const run = await claimRequestedRun(input.db, input.requestedRunId, {
          startedAt,
          runnerUrl: input.runnerUrl,
        });
        if (!run) throw new BackupStepError("run_not_waiting");
        return run;
      }
      if (input.trigger === "schedule" && !(await readBackupSettings(input.db)).scheduleEnabled) {
        return "schedule_off" as const;
      }
      await failStaleRuns(input.db, startedAt);
      return insertRunningRun(input.db, {
        trigger: input.trigger,
        tier: backupTierFor(input.trigger, startedAt),
        startedAt,
        runnerUrl: input.runnerUrl,
      }).catch((error: unknown) => {
        if (isLiveRunConflict(error)) return "in_flight" as const;
        throw error;
      });
    });
    if (typeof claimed === "string") {
      logger.info({
        event: "backup.run",
        unit: "log",
        backup: { trigger: input.trigger, outcome: claimed },
      });
      return { outcome: "skipped", reason: claimed } satisfies BackupRunnerResult;
    }
    const run = claimed;
    input.onClaimed?.(run.id);
    const objectKey = backupObjectKey(run.tier, startedAt, run.id);
    let workDir: string | undefined;
    let uploaded = false;
    let serverVersionNum: number | undefined;

    const body = Effect.gen(function* () {
      const snapshot = yield* stage("dump", async () => {
        workDir = await mkdtemp(join(tmpdir(), "receipt-ocr-backup-"));
        return dumpInSnapshot(input, workDir, makeTools);
      });
      const dir = workDir!;
      serverVersionNum = snapshot.serverVersionNum;
      const migrations = snapshot.tables[MIGRATIONS_TABLE] ?? 0;
      if (migrations === 0) {
        return yield* new BackupStageFailed({ stage: "dump", code: "no_migrations" });
      }
      const dumpFile = join(dir, "backup.dump");
      const encryptedFile = join(dir, "backup.dump.age");

      // A one-off key for this run's drill; its private half never leaves this process.
      const drillIdentity = yield* stage("encrypt", () => drillIdentityFor(input.recipients));
      const encrypted = yield* stage("encrypt", async () => {
        const drillRecipient = await identityToRecipient(drillIdentity);
        await encryptFile(dumpFile, encryptedFile, [...input.recipients, drillRecipient]);
        return {
          dumpBytes: (await stat(dumpFile)).size,
          dumpSha256: await sha256File(dumpFile),
          encryptedBytes: (await stat(encryptedFile)).size,
          encryptedSha256: await sha256File(encryptedFile),
        };
      });

      yield* stage("upload", async () => {
        await objects.put(input.bucket, {
          key: objectKey,
          body: await readFile(encryptedFile),
          contentType: "application/octet-stream",
        });
        uploaded = true;
      });

      const downloaded = yield* stage("verify", async () => {
        const bytes = await objects.get(input.bucket, objectKey);
        if (sha256(bytes) !== encrypted.encryptedSha256)
          throw new BackupStepError("checksum_mismatch");
        return bytes;
      });

      yield* stage("drill", async () => {
        await decryptToFile(downloaded, drillIdentity, join(dir, "drill.dump"));
        if ((await sha256File(join(dir, "drill.dump"))) !== encrypted.dumpSha256) {
          throw new BackupStepError("decrypted_checksum_mismatch");
        }
        await restoreDrill(
          makeTools(Math.floor(snapshot.serverVersionNum / 10_000), dir),
          snapshot,
        );
      });

      const finishedAt = now();
      const tables = snapshot.tables;
      const manifest: BackupManifest = {
        format: 1,
        runId: run.id,
        trigger: run.trigger,
        tier: run.tier,
        createdAt: finishedAt.toISOString(),
        object: objectKey,
        postgres: { serverVersionNum: snapshot.serverVersionNum },
        schemas: BACKUP_SCHEMAS,
        excludedTableData: BACKUP_EXCLUDED_TABLE_DATA,
        migrations,
        tables,
        dump: {
          format: "custom",
          compress: "zstd",
          bytes: encrypted.dumpBytes,
          sha256: encrypted.dumpSha256,
        },
        encrypted: {
          tool: "age",
          bytes: encrypted.encryptedBytes,
          sha256: encrypted.encryptedSha256,
        },
        drill: { restored: true, rowCountsMatch: true },
      };
      yield* stage("record", async () => {
        await objects.put(input.bucket, {
          key: backupManifestKey(objectKey),
          body: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`),
          contentType: "application/json",
        });
        await recordRunSuccess(input.db, run.id, {
          finishedAt,
          objectKey,
          dumpBytes: encrypted.dumpBytes,
          encryptedBytes: encrypted.encryptedBytes,
          dumpSha256: encrypted.dumpSha256,
          encryptedSha256: encrypted.encryptedSha256,
          tableCount: snapshot.tableCount,
          migrationCount: migrations,
          postgresVersion: snapshot.serverVersionNum,
          ...backupRetentionDates(run.tier, finishedAt),
        });
      });
      logger.info({
        event: "backup.run",
        unit: "log",
        duration_ms: finishedAt.getTime() - startedAt.getTime(),
        timings_ms: timings,
        backup: {
          run_id: run.id,
          trigger: run.trigger,
          tier: run.tier,
          outcome: "succeeded",
          dump_bytes: encrypted.dumpBytes,
          encrypted_bytes: encrypted.encryptedBytes,
          tables: snapshot.tableCount,
        },
      });
      return { outcome: "succeeded", runId: run.id, manifest } satisfies BackupRunnerResult;
    });

    return yield* body.pipe(
      Effect.tapError((failure) =>
        Effect.promise(async () => {
          const finishedAt = now();
          await recordRunFailure(input.db, run.id, {
            finishedAt,
            failedStage: failure.stage,
            errorCode: failure.code,
            ...(failure.stage === "drill" ? { drillResult: "failed" as const } : {}),
            ...(uploaded ? { objectKey, ...backupRetentionDates(run.tier, finishedAt) } : {}),
            ...(serverVersionNum ? { postgresVersion: serverVersionNum } : {}),
          }).catch((error: unknown) =>
            logger.error({ event: "backup.record_failed", unit: "log", error: errorFields(error) }),
          );
          logger.error({
            event: "backup.run",
            unit: "log",
            duration_ms: finishedAt.getTime() - startedAt.getTime(),
            timings_ms: timings,
            backup: {
              run_id: run.id,
              trigger: run.trigger,
              tier: run.tier,
              outcome: "failed",
              stage: failure.stage,
            },
            error: { ...errorFields(failure.cause), code: failure.code },
          });
        }),
      ),
      Effect.ensuring(
        // Never fails: a defect here would replace the run's own failure and its stage.
        Effect.promise(async () => {
          if (!workDir) return;
          await rm(workDir, { recursive: true, force: true }).catch((error: unknown) =>
            logger.error({
              event: "backup.cleanup_failed",
              unit: "log",
              error: errorFields(error),
            }),
          );
        }),
      ),
    );
  });
