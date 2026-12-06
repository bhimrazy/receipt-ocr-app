import { describe, expect, it } from "vitest";
import {
  backupDeleteRefusal,
  backupHealth,
  backupRetentionDates,
  backupRunPhase,
  backupTierFor,
  nextScheduledBackup,
  type BackupRunState,
} from "../../src/backups/policy";

const at = (iso: string) => new Date(iso);
const DAY = 86_400_000;

const run = (overrides: Partial<BackupRunState> = {}): BackupRunState => ({
  id: "run-1",
  tier: "manual",
  status: "succeeded",
  requestedAt: at("2026-12-01T10:00:00Z"),
  finishedAt: at("2026-12-01T10:03:00Z"),
  objectKey: "manual/2026-12-01/receipt-ocr-x.dump.age",
  drillResult: "passed",
  expiresAt: at("2026-12-08T10:03:00Z"),
  lockedUntil: at("2026-12-02T10:03:00Z"),
  deletedAt: null,
  ...overrides,
});

describe("backupTierFor", () => {
  it("files the 1st as monthly, Sundays as weekly and other days as daily (UTC)", () => {
    expect(backupTierFor("schedule", at("2026-11-01T21:15:00Z"))).toBe("monthly"); // a Sunday too
    expect(backupTierFor("schedule", at("2026-12-06T21:15:00Z"))).toBe("weekly");
    expect(backupTierFor("schedule", at("2026-12-07T21:15:00Z"))).toBe("daily");
    // 23:30 on the 31st in Kathmandu is still the 31st in UTC.
    expect(backupTierFor("schedule", at("2026-12-31T18:00:00Z"))).toBe("daily");
  });

  it("files every manual run as manual", () => {
    expect(backupTierFor("manual", at("2026-11-01T10:00:00Z"))).toBe("manual");
  });
});

describe("backupRetentionDates", () => {
  it("keeps and locks each tier for its days", () => {
    const finished = at("2026-12-06T21:20:00Z");
    expect(backupRetentionDates("monthly", finished).expiresAt.getTime() - finished.getTime()).toBe(
      90 * DAY,
    );
    const manual = backupRetentionDates("manual", finished);
    expect(manual.expiresAt.getTime() - finished.getTime()).toBe(7 * DAY);
    expect(manual.lockedUntil.getTime() - finished.getTime()).toBe(DAY);
  });
});

describe("nextScheduledBackup", () => {
  it("is today's 21:15 UTC before it, tomorrow's after", () => {
    expect(nextScheduledBackup(at("2026-12-06T10:00:00Z"))).toEqual(at("2026-12-06T21:15:00Z"));
    expect(nextScheduledBackup(at("2026-12-06T21:15:00Z"))).toEqual(at("2026-12-07T21:15:00Z"));
  });
});

describe("backupRunPhase", () => {
  const now = at("2026-12-03T12:00:00Z");

  it("treats a run in flight for over 2 hours as failed", () => {
    const requestedAt = new Date(now.getTime() - 3 * 3_600_000);
    expect(backupRunPhase(run({ status: "running", requestedAt }), now)).toBe("failed");
    expect(backupRunPhase(run({ status: "running", requestedAt: now }), now)).toBe("running");
  });

  it("shows deletion over expiry, and expiry once the lifecycle date has passed", () => {
    expect(backupRunPhase(run({ deletedAt: now }), now)).toBe("deleted");
    expect(backupRunPhase(run(), at("2026-12-09T00:00:00Z"))).toBe("expired");
  });
});

describe("backupDeleteRefusal", () => {
  const now = at("2026-12-03T12:00:00Z");
  const context = { newestGoodRunId: "newer", now };

  it("allows a manual copy past its lock that isn't the newest good one", () => {
    expect(backupDeleteRefusal(run(), context)).toBeNull();
  });

  it("refuses scheduled copies, locked copies, the newest good copy and unfinished runs", () => {
    expect(backupDeleteRefusal(run({ tier: "daily" }), context)).toMatch(/retention rules/);
    expect(backupDeleteRefusal(run({ lockedUntil: at("2026-12-04T00:00:00Z") }), context)).toMatch(
      /24 hours/,
    );
    expect(backupDeleteRefusal(run(), { ...context, newestGoodRunId: "run-1" })).toMatch(/newest/);
    expect(backupDeleteRefusal(run({ status: "failed" }), context)).toMatch(/finished/);
    expect(backupDeleteRefusal(run({ deletedAt: now }), context)).toMatch(/already deleted/);
  });
});

describe("backupHealth", () => {
  const now = at("2026-12-06T12:00:00Z");
  const hoursAgo = (h: number) => ({ finishedAt: new Date(now.getTime() - h * 3_600_000) });

  it("is off, never, ok, failing or overdue", () => {
    expect(backupHealth({ scheduleEnabled: false, newestGood: null, now })).toBe("off");
    expect(backupHealth({ scheduleEnabled: true, newestGood: null, now })).toBe("never");
    expect(backupHealth({ scheduleEnabled: true, newestGood: hoursAgo(25), now })).toBe("ok");
    expect(
      backupHealth({
        scheduleEnabled: true,
        newestGood: hoursAgo(2),
        lastFinished: { status: "failed" },
        now,
      }),
    ).toBe("failing");
    expect(backupHealth({ scheduleEnabled: true, newestGood: hoursAgo(27), now })).toBe("overdue");
  });
});
