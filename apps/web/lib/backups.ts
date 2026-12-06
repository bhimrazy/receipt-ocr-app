import {
  BACKUP_SCHEDULE,
  BACKUP_STALE_MINUTES,
  type BackupRunPhase,
  type BackupRunView,
} from "@receipt-ocr/core";
import { formatAge } from "@/components/admin/ops/format";
import { formatDate, formatDateTime } from "@/lib/format";
import { repoUrl } from "@/lib/site";

/** Words and labels for the Database backups page, its Settings summary and the Operations alarm. */

export const BACKUP_RUNBOOK_URL = `${repoUrl}/blob/main/docs/runbook.md#backups`;

type BadgeVariant = "default" | "secondary" | "success" | "destructive";

export const BACKUP_STATUS: Record<BackupRunPhase, { label: string; variant: BadgeVariant }> = {
  requested: { label: "Requested", variant: "secondary" },
  running: { label: "Running", variant: "default" },
  succeeded: { label: "Succeeded", variant: "success" },
  failed: { label: "Failed", variant: "destructive" },
  deleted: { label: "Deleted", variant: "secondary" },
  expired: { label: "Expired", variant: "secondary" },
};

/** "27 minutes ago", "27 hours ago" under 48 hours, then "4 days ago". */
export function formatAgo(date: Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000));
  if (minutes < 60) return minutes <= 1 ? "just now" : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

/** "5 Dec 2026, 21:16 UTC (27 hours ago)": the absolute time always, the distance beside it. */
export const formatSince = (date: Date, now: Date) =>
  `${formatDateTime(date)} (${formatAgo(date, now)})`;

/** Decimal units, one decimal place: "4.2 MB". */
export function formatBackupSize(bytes: number | null): string {
  if (bytes == null) return "–";
  const units = ["B", "kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${units[unit]}`;
}

export function backupKindLabel(run: Pick<BackupRunView, "tier" | "requestedByEmail">): string {
  switch (run.tier) {
    case "daily":
      return "Daily";
    case "weekly":
      return "Weekly (Sunday)";
    case "monthly":
      return "Monthly (1st)";
    case "manual":
      return run.requestedByEmail ? `Manual, by ${run.requestedByEmail}` : "Manual";
  }
}

const STAGES: Record<string, string> = {
  claim: "start",
  snapshot: "snapshot",
  dump: "dump",
  encrypt: "encryption",
  upload: "upload",
  verify: "verify",
  drill: "restore check",
  record: "record",
  dispatch: "start",
};

type NoteFields = Pick<
  BackupRunView,
  "phase" | "stale" | "errorCode" | "failedStage" | "deletedAt" | "deletedByEmail" | "expiresAt"
>;

/** The line under a run's status. */
export function backupRunNote(run: NoteFields): string {
  switch (run.phase) {
    case "requested":
      return "Waiting for GitHub to start it";
    case "running":
      return "Restore check in progress";
    case "succeeded":
      return "Restore check passed";
    case "deleted":
      return `Deleted ${formatDate(run.deletedAt)}${run.deletedByEmail ? ` by ${run.deletedByEmail}` : ""}`;
    case "expired":
      return `Removed by the retention rules on ${formatDate(run.expiresAt)}`;
    case "failed":
      if (run.errorCode === "interrupted") return "Stopped before it finished";
      if (run.stale || run.errorCode === "timed_out") {
        return `No result after ${BACKUP_STALE_MINUTES} minutes`;
      }
      if (run.failedStage === "dispatch") return "GitHub didn't start it";
      if (run.errorCode === "checksum_mismatch") return "Checksum didn't match after upload";
      if (run.errorCode === "row_counts_differ") {
        return "Restore check failed: row counts differed";
      }
      if (run.failedStage === "drill") return "Restore check failed";
      return `Stopped at ${STAGES[run.failedStage ?? ""] ?? "an unknown step"}`;
  }
}

/** How long a run took ("3 min"), or "–" until it ends. */
export function backupDuration(run: Pick<BackupRunView, "startedAt" | "finishedAt">): string {
  if (!run.startedAt || !run.finishedAt) return "–";
  return formatAge((run.finishedAt.getTime() - run.startedAt.getTime()) / 1000);
}

/** A run's CI page, only when it is one: the link opens in a new tab from an admin page. */
export const safeRunnerUrl = (url: string | null) =>
  url?.startsWith("https://github.com/") ? url : null;

const pad = (n: number) => String(n).padStart(2, "0");

/** "Daily at 21:15 UTC" and "03:00 in Kathmandu", from the schedule the workflow runs on. */
export function scheduleCopy() {
  const slot = new Date(Date.UTC(2026, 0, 1, BACKUP_SCHEDULE.hourUtc, BACKUP_SCHEDULE.minuteUtc));
  const kathmandu = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kathmandu",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(slot);
  return {
    when: `Daily at ${pad(BACKUP_SCHEDULE.hourUtc)}:${pad(BACKUP_SCHEDULE.minuteUtc)} UTC`,
    local: `${kathmandu} in Kathmandu`,
  };
}
