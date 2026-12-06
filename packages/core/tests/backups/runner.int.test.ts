/**
 * The whole backup round trip against real Postgres and RustFS: the runner dumps as `backup_runner`
 * (scripts/db-backup-role.sql), encrypts, uploads and restore-checks; then the app's side lists the
 * run, signs a download, and the test decrypts it with the owner's key, restores it into a scratch
 * Postgres and compares the row counts with the manifest. Needs INTEGRATION=1 and Docker (the
 * runner's pg_dump and scratch servers are containers). See receipts.int.test.ts for the setup.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  adminAuditLog,
  appSettings,
  backupRuns,
  createDb,
  eq,
  inArray,
  session,
  sql,
  user,
} from "@receipt-ocr/db";
import {
  backupManifestKey,
  getObject,
  ObjectNotFound,
  type S3StorageConfig,
} from "@receipt-ocr/storage";
import { Decrypter, generateX25519Identity, identityToRecipient } from "age-encryption";
import { Effect, Layer, ManagedRuntime } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  backupDownloadUrl,
  backupOverview,
  deleteBackup,
  requestBackupNow,
} from "../../src/backups/admin";
import { setBackupSchedule } from "../../src/backups/settings";
import { BackupBucket } from "../../src/backups/bucket";
import { BackupDispatcher } from "../../src/backups/dispatch";
import { dockerPostgresTools } from "../../src/backups/postgres-tools";
import { runBackup, type BackupManifest } from "../../src/backups/runner";
import { Db } from "../../src/services";

const enabled = process.env.INTEGRATION === "1";
const databaseUrl = process.env.DATABASE_URL ?? "";
const bucketName = `backups-test-${process.pid}`;

const bucket: S3StorageConfig = {
  endpoint: process.env.S3_ENDPOINT,
  region: process.env.S3_REGION ?? "us-east-1",
  bucket: bucketName,
  accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "",
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "",
  forcePathStyle: true,
};

const dispatched: string[] = [];
const FakeDispatcher = Layer.succeed(BackupDispatcher, {
  dispatch: (id: string) => Effect.sync(() => (dispatched.push(id), { runnerUrl: null })),
});
const runtime = ManagedRuntime.make(Layer.mergeAll(Db.Live, BackupBucket.Live, FakeDispatcher));
const run = <A, E>(effect: Effect.Effect<A, E, Db | BackupBucket | BackupDispatcher>) =>
  runtime.runPromise(effect);
const appDb = () => createDb(databaseUrl);

const adminId = `backup-admin-${process.pid}`;
const audit = { actor: { id: adminId, email: `${adminId}@example.com` }, ip: null };
const runnerPassword = `runner-${process.pid}`;
const runnerUrl = () => {
  const url = new URL(databaseUrl);
  url.username = "backup_runner";
  url.password = runnerPassword;
  return url.toString();
};

let ownerIdentity: string;
let ownerRecipient: string;
let serverMajor: number;

/** RustFS has no API in the SDK we use for buckets; the same signed PUT as CI's bucket step. */
function createBucket() {
  const result = spawnSync("curl", [
    "-sS",
    "-o",
    "/dev/null",
    "-w",
    "%{http_code}",
    "--aws-sigv4",
    `aws:amz:${bucket.region}:s3`,
    "--user",
    `${bucket.accessKeyId}:${bucket.secretAccessKey}`,
    "-X",
    "PUT",
    `${bucket.endpoint}/${bucketName}`,
  ]);
  const code = result.stdout.toString();
  if (code !== "200" && code !== "409") throw new Error(`bucket create failed: HTTP ${code}`);
}

const runner = (input: { trigger: "schedule" | "manual"; requestedRunId?: string }) =>
  Effect.runPromise(
    Effect.either(
      runBackup({
        db: createDb(runnerUrl(), { max: 2, queryTimeoutMs: 10 * 60_000 }),
        sourceUrl: runnerUrl(),
        bucket,
        recipients: [ownerRecipient],
        trigger: input.trigger,
        requestedRunId: input.requestedRunId ?? null,
        runnerUrl: null,
      }),
    ),
  );

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe.skipIf(!enabled)("database backups (integration)", () => {
  beforeAll(async () => {
    Object.assign(process.env, {
      BACKUP_S3_ENDPOINT: bucket.endpoint,
      BACKUP_S3_REGION: bucket.region,
      BACKUP_S3_BUCKET: bucketName,
      BACKUP_S3_ACCESS_KEY_ID: bucket.accessKeyId,
      BACKUP_S3_SECRET_ACCESS_KEY: bucket.secretAccessKey,
      BACKUP_GITHUB_TOKEN: "test-token",
      BACKUP_GITHUB_REPOSITORY: "example/receipt-ocr",
    });
    createBucket();
    ownerIdentity = await generateX25519Identity();
    ownerRecipient = await identityToRecipient(ownerIdentity);

    const db = appDb();
    const role = await readFile(join(__dirname, "../../../../scripts/db-backup-role.sql"), "utf8");
    await db.$client.query(role.replace("'REPLACE_WITH_PASSWORD'", `'${runnerPassword}'`));
    serverMajor = Math.floor(
      Number((await db.$client.query("show server_version_num")).rows[0].server_version_num) /
        10_000,
    );
    await db.delete(backupRuns);
    await db.delete(appSettings).where(eq(appSettings.key, "backups"));
    await db
      .insert(user)
      .values({ id: adminId, name: "Backup admin", email: audit.actor.email, emailVerified: true });
    // Session data is left out of every backup: the restore check must still pass with rows in it.
    await db.insert(session).values({
      id: `backup-session-${process.pid}`,
      token: `backup-token-${process.pid}`,
      userId: adminId,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
  }, 60_000);

  afterAll(async () => {
    const db = appDb();
    await db.delete(backupRuns);
    await db.delete(appSettings).where(eq(appSettings.key, "backups"));
    await db.delete(adminAuditLog).where(eq(adminAuditLog.actorId, adminId));
    await db.delete(session).where(eq(session.userId, adminId));
    await db.delete(user).where(eq(user.id, adminId));
    await runtime.dispose();
  });

  it("does nothing on schedule while scheduled backups are off", async () => {
    const result = await runner({ trigger: "schedule" });
    if (result._tag === "Left") throw result.left;
    expect(result.right).toEqual({
      outcome: "skipped",
      reason: "schedule_off",
    });
    expect(await appDb().select().from(backupRuns)).toHaveLength(0);
  });

  it("backs up on schedule once turned on, and restore-checks the copy", async () => {
    await run(setBackupSchedule(true, audit));
    const result = await runner({ trigger: "schedule" });
    if (result._tag === "Left") throw result.left;
    expect(result.right.outcome).toBe("succeeded");

    const [row] = await appDb().select().from(backupRuns);
    expect(row).toMatchObject({
      trigger: "schedule",
      status: "succeeded",
      drillResult: "passed",
      failedStage: null,
    });
    expect(row!.tier).not.toBe("manual");
    expect(row!.encryptedSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.migrationCount).toBeGreaterThan(0);
    expect(row!.expiresAt!.getTime()).toBeGreaterThan(Date.now());
  }, 300_000);

  it("runs a requested backup, and the owner's key restores the download", async () => {
    const runId = await run(requestBackupNow(audit));
    expect(dispatched).toEqual([runId]);
    // A second request while this one waits is refused.
    await expect(run(requestBackupNow(audit))).rejects.toThrow(/already running/);

    const result = await runner({ trigger: "manual", requestedRunId: runId });
    if (result._tag === "Left") throw result.left;
    if (result.right.outcome !== "succeeded") throw new Error("expected a backup");
    const manifest = result.right.manifest;
    expect(manifest.tier).toBe("manual");
    expect(manifest.tables["public.user"]).toBeGreaterThan(0);
    expect(manifest.tables).not.toHaveProperty("public.session");

    const stored = JSON.parse(
      new TextDecoder().decode(await getObject(bucket, backupManifestKey(manifest.object))),
    ) as BackupManifest;
    expect(stored.encrypted.sha256).toBe(manifest.encrypted.sha256);

    const overview = await run(backupOverview("kept"));
    const listed = overview.runs.find((r) => r.id === runId)!;
    expect(listed).toMatchObject({ phase: "succeeded", canDownload: true, canDelete: false });
    expect(listed.requestedByEmail).toBe(audit.actor.email);
    expect(overview.keptCount).toBe(2);

    const url = await run(backupDownloadUrl(runId, audit));
    const response = await fetch(url);
    expect(response.headers.get("content-disposition")).toContain("attachment");
    const encrypted = new Uint8Array(await response.arrayBuffer());
    expect(sha256(encrypted)).toBe(manifest.encrypted.sha256);

    const decrypter = new Decrypter();
    decrypter.addIdentity(ownerIdentity);
    const dump = await decrypter.decrypt(encrypted);
    expect(sha256(dump)).toBe(manifest.dump.sha256);

    const workDir = await mkdtemp(join(tmpdir(), "backup-restore-test-"));
    try {
      await writeFile(join(workDir, "owner.dump"), dump, { mode: 0o600 });
      const scratch = await dockerPostgresTools({ serverMajor, workDir }).startScratch();
      try {
        await scratch.restore("owner.dump");
        for (const [table, rows] of Object.entries(manifest.tables)) {
          const [schema, name] = table.split(".");
          const count = await scratch.queryValue(`select count(*) from "${schema}"."${name}"`);
          expect([table, Number(count)]).toEqual([table, rows]);
        }
        expect(await scratch.queryValue('select count(*) from "public"."session"')).toBe("0");
      } finally {
        await scratch.stop();
      }
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }

    const audits = await appDb()
      .select({ action: adminAuditLog.action })
      .from(adminAuditLog)
      .where(eq(adminAuditLog.actorId, adminId));
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(["backups.schedule", "backups.run_requested", "backups.download"]),
    );
  }, 300_000);

  it("deletes a manual copy only after its lock, and never the newest good one", async () => {
    const db = appDb();
    const manual = (await db.select().from(backupRuns).where(eq(backupRuns.tier, "manual")))[0]!;
    await expect(run(deleteBackup(manual.id, audit))).rejects.toThrow(/24 hours/);

    // Past its lock and no longer the newest good copy.
    const past = new Date(Date.now() - 2 * 86_400_000);
    await db
      .update(backupRuns)
      .set({ lockedUntil: past, finishedAt: past })
      .where(eq(backupRuns.id, manual.id));
    await run(deleteBackup(manual.id, audit));
    await expect(getObject(bucket, manual.objectKey!)).rejects.toBeInstanceOf(ObjectNotFound);
    const [after] = await db.select().from(backupRuns).where(eq(backupRuns.id, manual.id));
    expect(after!.deletedBy).toBe(adminId);

    const scheduled = (
      await db
        .select()
        .from(backupRuns)
        .where(inArray(backupRuns.tier, ["daily", "weekly", "monthly"]))
    )[0]!;
    await expect(run(deleteBackup(scheduled.id, audit))).rejects.toThrow(/retention rules/);
  });

  it("fails loudly, never with a smaller dump, when the role can't bypass row-level security", async () => {
    const db = appDb();
    await db.execute(sql`alter role backup_runner nobypassrls`);
    try {
      const result = await runner({ trigger: "schedule" });
      expect(result._tag).toBe("Left");
      // Every app table has RLS on and no policies: the run record itself is refused.
      expect(result._tag === "Left" && result.left).toMatchObject({
        stage: "claim",
        code: "db_42501",
      });
    } finally {
      await db.execute(sql`alter role backup_runner bypassrls`);
    }
  }, 120_000);
});
