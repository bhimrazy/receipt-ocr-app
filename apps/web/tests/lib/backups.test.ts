import type { BackupRunView } from "@receipt-ocr/core";
import { describe, expect, it } from "vitest";
import {
  backupDuration,
  backupKindLabel,
  backupRunNote,
  formatAgo,
  formatBackupSize,
  formatSince,
  safeRunnerUrl,
  scheduleCopy,
} from "@/lib/backups";

const now = new Date("2026-12-06T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

const note = (overrides: Partial<BackupRunView>) =>
  backupRunNote({
    phase: "failed",
    stale: false,
    errorCode: null,
    failedStage: null,
    deletedAt: null,
    deletedByEmail: null,
    expiresAt: null,
    ...overrides,
  });

describe("formatAgo and formatSince", () => {
  it("counts hours under 48, then days, always with the absolute time", () => {
    expect(formatAgo(hoursAgo(0.5), now)).toBe("30 minutes ago");
    expect(formatAgo(hoursAgo(27), now)).toBe("27 hours ago");
    expect(formatAgo(hoursAgo(96), now)).toBe("4 days ago");
    expect(formatSince(hoursAgo(27), now)).toBe("5 Dec 2026, 09:00 UTC (27 hours ago)");
  });
});

describe("formatBackupSize", () => {
  it("uses decimal units with one decimal place", () => {
    expect(formatBackupSize(4_210_000)).toBe("4.2 MB");
    expect(formatBackupSize(512)).toBe("512 B");
    expect(formatBackupSize(null)).toBe("–");
  });
});

describe("backupKindLabel", () => {
  it("names the tier, and who asked for a manual run", () => {
    expect(backupKindLabel({ tier: "weekly", requestedByEmail: null })).toBe("Weekly (Sunday)");
    expect(backupKindLabel({ tier: "manual", requestedByEmail: "admin@example.com" })).toBe(
      "Manual, by admin@example.com",
    );
  });
});

describe("backupRunNote", () => {
  it("says where a failed run stopped, in words", () => {
    expect(note({ failedStage: "upload", errorCode: "s3_access_denied" })).toBe(
      "Stopped at upload",
    );
    expect(note({ failedStage: "drill", errorCode: "row_counts_differ" })).toBe(
      "Restore check failed: row counts differed",
    );
    expect(note({ failedStage: "verify", errorCode: "checksum_mismatch" })).toBe(
      "Checksum didn't match after upload",
    );
    expect(note({ stale: true })).toBe("No result after 60 minutes");
    expect(note({ failedStage: "runner", errorCode: "timed_out" })).toBe(
      "No result after 60 minutes",
    );
  });

  it("says who deleted a copy and when an expired one went", () => {
    expect(
      note({ phase: "deleted", deletedAt: hoursAgo(72), deletedByEmail: "admin@example.com" }),
    ).toBe("Deleted 3 Dec 2026 by admin@example.com");
    expect(note({ phase: "expired", expiresAt: hoursAgo(48) })).toBe(
      "Removed by the retention rules on 4 Dec 2026",
    );
  });
});

describe("backupDuration", () => {
  it("is the time from start to finish, or a dash until it ends", () => {
    expect(backupDuration({ startedAt: hoursAgo(1), finishedAt: hoursAgo(0.95) })).toBe("3 min");
    expect(backupDuration({ startedAt: hoursAgo(1), finishedAt: null })).toBe("–");
  });
});

describe("safeRunnerUrl and scheduleCopy", () => {
  it("links only GitHub run pages", () => {
    expect(safeRunnerUrl("https://github.com/o/r/actions/runs/1")).toBe(
      "https://github.com/o/r/actions/runs/1",
    );
    expect(safeRunnerUrl("javascript:alert(1)")).toBeNull();
    expect(safeRunnerUrl("https://github.com.example.com/x")).toBeNull();
  });

  it("says the schedule in UTC and in Kathmandu", () => {
    expect(scheduleCopy()).toEqual({ when: "Daily at 21:15 UTC", local: "03:00 in Kathmandu" });
  });
});
