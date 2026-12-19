/**
 * `backup.check` against real Postgres: closes runs a dead runner left in flight and reports an
 * overdue backup. Skipped unless INTEGRATION=1; see receipts.int.test.ts for the setup.
 */
import { appSettings, backupRuns, eq } from "@receipt-ocr/db";
import { Effect, ManagedRuntime } from "effect";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { backupCheck } from "../../../src/jobs/kinds/backup-check";
import { Db } from "../../../src/services";

const enabled = process.env.INTEGRATION === "1";
const runtime = ManagedRuntime.make(Db.Live);
const db = <A>(f: (d: Parameters<Parameters<typeof Db.Service.use>[0]>[0]) => Promise<A>) =>
  runtime.runPromise(Effect.flatMap(Db, ({ use }) => use(f)));
const check = () =>
  runtime.runPromise(backupCheck.run({}, {} as Parameters<typeof backupCheck.run>[1]));

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

describe.skipIf(!enabled)("backup.check (integration)", () => {
  beforeEach(async () => {
    await db((d) => d.delete(backupRuns));
    await db((d) => d.delete(appSettings).where(eq(appSettings.key, "backups")));
  });

  afterAll(async () => {
    await db((d) => d.delete(backupRuns));
    await db((d) => d.delete(appSettings).where(eq(appSettings.key, "backups")));
    await runtime.dispose();
  });

  it("fails a run left in flight for over 2 hours, and leaves a fresh one", async () => {
    await db((d) =>
      d.insert(backupRuns).values({
        trigger: "schedule",
        tier: "daily",
        status: "failed",
        requestedAt: hoursAgo(30),
      }),
    );
    const [stale] = await db((d) =>
      d
        .insert(backupRuns)
        .values({ trigger: "schedule", tier: "daily", status: "running", requestedAt: hoursAgo(3) })
        .returning(),
    );
    const result = await check();
    expect(result).toMatchObject({ timedOut: 1, health: "off", overdue: false });
    const [row] = await db((d) => d.select().from(backupRuns).where(eq(backupRuns.id, stale!.id)));
    expect(row).toMatchObject({ status: "failed", failedStage: "runner", errorCode: "timed_out" });
  });

  it("reports overdue when on and the newest good copy is over 30 hours old", async () => {
    await db((d) =>
      d.insert(appSettings).values({
        key: "backups",
        value: { scheduleEnabled: true },
        updatedAt: hoursAgo(100),
      }),
    );
    await db((d) =>
      d.insert(backupRuns).values({
        trigger: "schedule",
        tier: "daily",
        status: "succeeded",
        drillResult: "passed",
        objectKey: "daily/x.dump.age",
        requestedAt: hoursAgo(50),
        finishedAt: hoursAgo(49),
        expiresAt: new Date(Date.now() + 86_400_000),
      }),
    );
    expect(await check()).toMatchObject({ health: "overdue", overdue: true });
  });

  it("reports overdue when on for over 30 hours with no backup at all", async () => {
    await db((d) =>
      d.insert(appSettings).values({
        key: "backups",
        value: { scheduleEnabled: true },
        updatedAt: hoursAgo(31),
      }),
    );
    expect(await check()).toMatchObject({ health: "overdue", overdue: true });
  });

  it("a late start is not overdue: a good copy still inside the 30 hours", async () => {
    await db((d) =>
      d.insert(appSettings).values({
        key: "backups",
        value: { scheduleEnabled: true },
        updatedAt: hoursAgo(100),
      }),
    );
    await db((d) =>
      d.insert(backupRuns).values({
        trigger: "schedule",
        tier: "daily",
        status: "succeeded",
        drillResult: "passed",
        objectKey: "daily/late.dump.age",
        requestedAt: hoursAgo(26),
        finishedAt: hoursAgo(25.5),
        expiresAt: new Date(Date.now() + 86_400_000),
      }),
    );
    expect(await check()).toMatchObject({ health: "ok", overdue: false });
  });
});
