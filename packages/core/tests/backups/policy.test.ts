import { describe, expect, it } from "vitest";
import {
  backupDeleteRefusal,
  backupHealth,
  backupRetentionDates,
  backupRunPhase,
  backupTierFor,
  lastScheduledBackup,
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
    // A run GitHub starts after midnight counts for the day its slot was due.
    expect(backupTierFor("schedule", at("2026-12-01T00:30:00Z"))).toBe("daily");
    expect(backupTierFor("schedule", at("2026-12-01T21:20:00Z"))).toBe("monthly");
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

  it("treats a run in flight for over an hour as failed", () => {
    const requestedAt = new Date(now.getTime() - 61 * 60_000);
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
  const good = (iso: string) => ({ finishedAt: at(iso) });
  const on = { scheduleEnabled: true, enabledAt: at("2026-11-01T00:00:00Z") };

  it("is off, never or ok when backups are off, new, or on time", () => {
    const now = at("2026-12-06T22:00:00Z");
    expect(backupHealth({ scheduleEnabled: false, newestGood: null, now })).toBe("off");
    expect(backupHealth({ scheduleEnabled: true, enabledAt: now, newestGood: null, now })).toBe(
      "never",
    );
    expect(backupHealth({ ...on, newestGood: good("2026-12-06T21:20:00Z"), now })).toBe("ok");
  });

  it("doesn't alert on a late start: the day's run still unfinished at the 23:45 check", () => {
    const now = at("2026-12-06T23:45:00Z");
    // Yesterday's copy finished on time, today's run has not started yet: 26 h old.
    expect(backupHealth({ ...on, newestGood: good("2026-12-05T21:45:00Z"), now })).toBe("ok");
    // Yesterday's run was 18 h late and finished 8 h ago.
    expect(backupHealth({ ...on, newestGood: good("2026-12-06T15:45:00Z"), now })).toBe("ok");
    expect(backupHealth({ ...on, newestGood: good("2026-12-06T22:40:00Z"), now })).toBe("ok");
  });

  it("is overdue after a missed day", () => {
    const now = at("2026-12-07T23:45:00Z");
    expect(backupHealth({ ...on, newestGood: good("2026-12-05T21:45:00Z"), now })).toBe("overdue");
    expect(backupHealth({ ...on, newestGood: null, now })).toBe("overdue");
  });

  it("is overdue just past the 30-hour limit and ok just inside it", () => {
    const now = at("2026-12-07T12:00:00Z");
    expect(backupHealth({ ...on, newestGood: good("2026-12-06T06:30:00Z"), now })).toBe("ok");
    expect(backupHealth({ ...on, newestGood: good("2026-12-06T05:30:00Z"), now })).toBe("overdue");
  });

  it("waits out the limit after backups are turned on", () => {
    const now = at("2026-12-07T12:00:00Z");
    const recent = { scheduleEnabled: true, enabledAt: at("2026-12-07T00:00:00Z") };
    expect(backupHealth({ ...recent, newestGood: null, now })).toBe("never");
    expect(backupHealth({ ...recent, newestGood: good("2026-12-01T00:00:00Z"), now })).toBe("ok");
  });

  it("is failing when the newest run that ended failed but the slot is covered", () => {
    const now = at("2026-12-06T23:45:00Z");
    expect(
      backupHealth({
        ...on,
        newestGood: good("2026-12-06T21:20:00Z"),
        lastFinished: { status: "failed" },
        now,
      }),
    ).toBe("failing");
  });
});

describe("lastScheduledBackup", () => {
  it("is the newest slot at or before the time", () => {
    expect(lastScheduledBackup(at("2026-12-06T21:15:00Z"))).toEqual(at("2026-12-06T21:15:00Z"));
    expect(lastScheduledBackup(at("2026-12-06T21:14:00Z"))).toEqual(at("2026-12-05T21:15:00Z"));
  });
});
