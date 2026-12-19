import type { BACKUP_STATUSES, BACKUP_TIERS, BACKUP_TRIGGERS } from "@receipt-ocr/db";

/**
 * When backups run and how long each copy is kept. Pure, so the panel, the runner and the
 * `backup.check` job agree, and the tests pin it to the workflow's cron and the bucket rules in
 * docs/production-environment.md.
 */

export type BackupTier = (typeof BACKUP_TIERS)[number];
export type BackupTrigger = (typeof BACKUP_TRIGGERS)[number];
export type BackupStatus = (typeof BACKUP_STATUSES)[number];

/** `.github/workflows/db-backup.yml` runs at this time every day: 03:00 in Kathmandu. */
export const BACKUP_SCHEDULE = { cron: "15 21 * * *", hourUtc: 21, minuteUtc: 15 } as const;

/**
 * Days a copy is kept (the bucket's lifecycle rule for its prefix) and locked (its bucket lock rule).
 * One object per run, filed under the tier that keeps it longest: the 1st of a month is monthly, a
 * Sunday weekly, any other scheduled day daily (grandfather-father-son).
 */
export const BACKUP_RETENTION: Record<BackupTier, { keepDays: number; lockDays: number }> = {
  daily: { keepDays: 7, lockDays: 7 },
  weekly: { keepDays: 28, lockDays: 28 },
  monthly: { keepDays: 90, lockDays: 90 },
  manual: { keepDays: 7, lockDays: 1 },
};

/**
 * The newest good copy may be this old before backups count as overdue. The backup is daily, and
 * GitHub starts scheduled runs hours late (3 to 18 h seen), so the limit is the 24-hour cycle plus
 * margin, not a same-day window. At the 23:45 UTC check the newest copy is at most ~26 h old when
 * the day's run hasn't finished yet; a missed day makes it ~50 h.
 */
export const BACKUP_MAX_AGE_HOURS = 30;

/** A run still `requested` or `running` after this is dead: the CI job stops at 30 minutes. */
export const BACKUP_STALE_MINUTES = 60;

/** Back up now waits this long after the previous request, so repeated clicks don't queue runs. */
export const BACKUP_REQUEST_COOLDOWN_MINUTES = 5;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** The newest scheduled start at or before `at`. */
export function lastScheduledBackup(at: Date): Date {
  const today = Date.UTC(
    at.getUTCFullYear(),
    at.getUTCMonth(),
    at.getUTCDate(),
    BACKUP_SCHEDULE.hourUtc,
    BACKUP_SCHEDULE.minuteUtc,
  );
  return new Date(today <= at.getTime() ? today : today - DAY_MS);
}

/**
 * The tier a run is filed under. A scheduled run goes by the day of its slot (UTC), so one that
 * GitHub starts after midnight still counts for the day it was due.
 */
export function backupTierFor(trigger: BackupTrigger, startedAt: Date): BackupTier {
  if (trigger === "manual") return "manual";
  const slot = lastScheduledBackup(startedAt);
  if (slot.getUTCDate() === 1) return "monthly";
  if (slot.getUTCDay() === 0) return "weekly";
  return "daily";
}

/** When the lifecycle rule removes a copy, and until when its lock refuses a delete. */
export function backupRetentionDates(tier: BackupTier, finishedAt: Date) {
  const { keepDays, lockDays } = BACKUP_RETENTION[tier];
  return {
    expiresAt: new Date(finishedAt.getTime() + keepDays * DAY_MS),
    lockedUntil: new Date(finishedAt.getTime() + lockDays * DAY_MS),
  };
}

/** The next scheduled start after `now`. */
export function nextScheduledBackup(now: Date): Date {
  const next = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      BACKUP_SCHEDULE.hourUtc,
      BACKUP_SCHEDULE.minuteUtc,
    ),
  );
  return next > now ? next : new Date(next.getTime() + DAY_MS);
}

/** The fields of a run that decide what the panel shows and allows. */
export type BackupRunState = {
  id: string;
  tier: BackupTier;
  status: BackupStatus;
  requestedAt: Date;
  finishedAt: Date | null;
  objectKey: string | null;
  drillResult: "passed" | "failed" | null;
  expiresAt: Date | null;
  lockedUntil: Date | null;
  deletedAt: Date | null;
};

/**
 * What a run is now: the stored status, with time applied and deletion. A run still in flight after
 * `BACKUP_STALE_MINUTES` is failed (its runner died), as `backup.check` will record it.
 */
export type BackupRunPhase =
  "requested" | "running" | "succeeded" | "failed" | "expired" | "deleted";

export const isStaleInFlight = (run: BackupRunState, now: Date) =>
  (run.status === "requested" || run.status === "running") &&
  now.getTime() - run.requestedAt.getTime() > BACKUP_STALE_MINUTES * 60_000;

export function backupRunPhase(run: BackupRunState, now: Date): BackupRunPhase {
  if (run.deletedAt) return "deleted";
  if (isStaleInFlight(run, now)) return "failed";
  if (run.status === "succeeded" && run.expiresAt && run.expiresAt <= now) return "expired";
  return run.status;
}

/** A copy that can be restored: finished, restore-checked, still in the bucket. */
export const isGoodBackup = (run: BackupRunState, now: Date) =>
  backupRunPhase(run, now) === "succeeded" && run.drillResult === "passed" && !!run.objectKey;

/**
 * Why this copy can't be deleted from the panel, or null when it can. Scheduled copies follow the
 * retention rules alone; a manual copy can go once its lock has passed, unless it is the newest good
 * backup. The bucket's own lock rules refuse the same deletes in production.
 */
export function backupDeleteRefusal(
  run: BackupRunState,
  context: { newestGoodRunId: string | null; now: Date },
): string | null {
  const phase = backupRunPhase(run, context.now);
  if (phase === "deleted") return "This backup was already deleted.";
  if (phase === "expired") return "This backup has expired and is already gone.";
  if (phase !== "succeeded" || !run.objectKey) return "Only a finished backup can be deleted.";
  if (run.tier !== "manual") {
    return "Scheduled backups are removed by the retention rules, not by hand.";
  }
  if (run.lockedUntil && run.lockedUntil > context.now) {
    return "A manual backup can be deleted 24 hours after it finishes.";
  }
  if (run.id === context.newestGoodRunId) return "This is the newest good backup, so it stays.";
  return null;
}

/**
 * Health of the backups as a whole, for the panel, the Operations alarm and `backup.check`.
 * `overdue`: on for longer than `BACKUP_MAX_AGE_HOURS`, and no good copy finished within it (a late
 * start doesn't count against a copy that is still in time).
 * `failing`: on, and the newest run that ended failed, though the due slot is covered.
 */
export type BackupHealth = "off" | "never" | "ok" | "overdue" | "failing";

export function backupHealth(input: {
  scheduleEnabled: boolean;
  /** When the setting was last saved; backups can't be overdue before they were on for the limit. */
  enabledAt?: Date | null;
  newestGood: { finishedAt: Date | null } | null;
  lastFinished?: { status: BackupStatus } | null;
  now: Date;
}): BackupHealth {
  if (!input.scheduleEnabled) return "off";
  const limit = new Date(input.now.getTime() - BACKUP_MAX_AGE_HOURS * HOUR_MS);
  const onLongEnough = !input.enabledAt || input.enabledAt < limit;
  const finishedAt = input.newestGood?.finishedAt;
  if (!finishedAt) return onLongEnough ? "overdue" : "never";
  if (finishedAt < limit && onLongEnough) return "overdue";
  return input.lastFinished?.status === "failed" ? "failing" : "ok";
}
