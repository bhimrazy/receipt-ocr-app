/**
 * How a backup run fails, against real Postgres and RustFS with fake Postgres tools (no Docker):
 * each failure is recorded at its stage, the work directory goes, and a scheduled run that finds
 * another in flight makes no copy. Skipped unless INTEGRATION=1; see receipts.int.test.ts.
 */
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { appSettings, backupRuns, createDb, eq } from "@receipt-ocr/db";
import { getObject, putObject, type S3StorageConfig } from "@receipt-ocr/storage";
import { generateX25519Identity, identityToRecipient } from "age-encryption";
import { Cause, Effect, Exit, Option, Result } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostgresTools } from "../../src/backups/postgres-tools";
import {
  BACKUP_EXCLUDED_TABLE_DATA,
  runBackup,
  TABLES_STATEMENT,
  type BackupRunnerInput,
} from "../../src/backups/runner";

/** Makes the next removal of a work directory fail. */
const removal = vi.hoisted(() => ({ fails: false }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  const rm: typeof original.rm = async (...args) => {
    await original.rm(...args);
    if (removal.fails) throw Object.assign(new Error("busy"), { code: "EBUSY" });
  };
  return { ...original, rm };
});

const enabled = process.env.INTEGRATION === "1";
const databaseUrl = process.env.DATABASE_URL ?? "";
const db = () => createDb(databaseUrl);

const bucket: S3StorageConfig = {
  endpoint: process.env.S3_ENDPOINT,
  region: process.env.S3_REGION ?? "us-east-1",
  bucket: process.env.S3_BUCKET ?? "receipt-ocr",
  accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "",
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "",
  forcePathStyle: true,
};

const workDirs: string[] = [];

/**
 * Writes a stand-in dump, and "restores" by reading the source itself, with the data-excluded
 * tables empty as a real restore leaves them. `changeCounts` alters what the restore reports.
 */
const fakeTools =
  (changeCounts: (counts: Record<string, number>) => void = () => {}) =>
  (_major: number, workDir: string): PostgresTools => {
    workDirs.push(workDir);
    return {
      dump: ({ file }) => writeFile(join(workDir, file), "not a real dump"),
      startScratch: async () => ({
        restore: async () => {},
        queryValue: async (statement) => {
          const { rows } = await db().$client.query<{ value: unknown }>(
            `select (${statement}) as value`,
          );
          const value = rows[0]!.value;
          if (statement === TABLES_STATEMENT) return JSON.stringify(value);
          const counts = Object.fromEntries(
            Object.entries(value as Record<string, string>).map(([t, n]) => [
              t,
              (BACKUP_EXCLUDED_TABLE_DATA as readonly string[]).includes(t) ? 0 : Number(n),
            ]),
          );
          changeCounts(counts);
          return JSON.stringify(counts);
        },
        stop: async () => {},
      }),
    };
  };

let recipient: string;

/** Read the way cli.ts reads it: a typed failure counts even when a defect came with it. */
const backup = async (overrides: Partial<BackupRunnerInput>) => {
  const exit = await Effect.runPromiseExit(
    runBackup({
      db: db(),
      sourceUrl: databaseUrl,
      bucket,
      recipients: [recipient],
      trigger: "schedule",
      requestedRunId: null,
      runnerUrl: null,
      tools: fakeTools(),
      ...overrides,
    }),
  );
  if (Exit.isSuccess(exit)) return Result.succeed(exit.value);
  const failure = Cause.findErrorOption(exit.cause);
  if (Option.isNone(failure)) throw Cause.squash(exit.cause);
  return Result.fail(failure.value);
};

const onlyRun = async () => {
  const rows = await db().select().from(backupRuns);
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

describe.skipIf(!enabled)("backup failures (integration)", () => {
  beforeAll(async () => {
    recipient = await identityToRecipient(await generateX25519Identity());
  });

  beforeEach(async () => {
    workDirs.length = 0;
    await db().delete(backupRuns);
    await db()
      .insert(appSettings)
      .values({ key: "backups", value: { scheduleEnabled: true } })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: { scheduleEnabled: true } } });
  });

  afterAll(async () => {
    await db().delete(backupRuns);
    await db().delete(appSettings).where(eq(appSettings.key, "backups"));
  });

  it("passes with the fake tools, so each failure below is the one it injects", async () => {
    const result = await backup({});
    if (result._tag === "Failure") throw result.failure;
    expect(result.success.outcome).toBe("succeeded");
  });

  it("records a failed upload at upload, and removes the work directory", async () => {
    const accessDenied = Object.assign(new Error("Access Denied"), {
      name: "AccessDenied",
      $metadata: { httpStatusCode: 403 },
    });
    const result = await backup({
      objects: {
        put: async () => {
          throw accessDenied;
        },
        get: getObject,
      },
    });
    expect(result._tag === "Failure" && result.failure).toMatchObject({
      stage: "upload",
      code: "s3_access_denied",
    });
    expect(await onlyRun()).toMatchObject({
      status: "failed",
      failedStage: "upload",
      errorCode: "s3_access_denied",
      objectKey: null,
    });
    expect(workDirs).toHaveLength(1);
    expect(existsSync(workDirs[0]!)).toBe(false);
  });

  it("still reports the failed step when the work directory can't be removed either", async () => {
    removal.fails = true;
    try {
      const result = await backup({
        objects: {
          put: async () => {
            throw new Error("down");
          },
          get: getObject,
        },
      });
      expect(result._tag === "Failure" && result.failure).toMatchObject({ stage: "upload" });
    } finally {
      removal.fails = false;
    }
    expect(await onlyRun()).toMatchObject({ status: "failed", failedStage: "upload" });
  });

  it("records a changed object at verify, keeping its key until it expires", async () => {
    const result = await backup({
      objects: {
        put: putObject,
        get: async (config, key) => {
          const bytes = await getObject(config, key);
          bytes[bytes.length - 1] ^= 1;
          return bytes;
        },
      },
    });
    expect(result._tag === "Failure" && result.failure).toMatchObject({
      stage: "verify",
      code: "checksum_mismatch",
    });
    const run = await onlyRun();
    expect(run).toMatchObject({ status: "failed", failedStage: "verify" });
    expect(run.objectKey).toBeTruthy();
    expect(run.expiresAt).toBeTruthy();
  });

  it("fails the restore check when a table's count differs", async () => {
    const result = await backup({
      tools: fakeTools((counts) => {
        counts["public.user"] = (counts["public.user"] ?? 0) + 1;
      }),
    });
    expect(result._tag === "Failure" && result.failure).toMatchObject({
      stage: "drill",
      code: "row_counts_differ",
    });
    expect(await onlyRun()).toMatchObject({ failedStage: "drill", drillResult: "failed" });
    expect(workDirs.every((dir) => !existsSync(dir))).toBe(true);
  });

  it("fails the restore check when a data-excluded table comes back with rows", async () => {
    const result = await backup({
      tools: fakeTools((counts) => {
        counts["public.session"] = 1;
      }),
    });
    expect(result._tag === "Failure" && result.failure).toMatchObject({
      code: "row_counts_differ",
    });
  });

  it("makes no copy on schedule while another run is in flight", async () => {
    await db()
      .insert(backupRuns)
      .values({ trigger: "manual", tier: "manual", status: "running", startedAt: new Date() });
    const result = await backup({});
    if (result._tag === "Failure") throw result.failure;
    expect(result.success).toEqual({ outcome: "skipped", reason: "in_flight" });
    expect(workDirs).toHaveLength(0);
  });
});
