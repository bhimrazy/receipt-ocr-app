import type { backupStatus } from "@receipt-ocr/core";
import { Alert, AlertDescription, AlertTitle } from "@receipt-ocr/ui/components/alert";
import type { Effect } from "effect";
import Link from "next/link";
import {
  BACKUP_RUNBOOK_URL,
  backupRunNote,
  formatAgo,
  formatSince,
  safeRunnerUrl,
} from "@/lib/backups";
import { formatDateTime } from "@/lib/format";

export type BackupStatusSummary = Effect.Effect.Success<ReturnType<typeof backupStatus>>;

const link =
  "rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

/** True when the page, Settings and Operations should warn: on, and overdue or the last run failed. */
export const backupsFailing = (status: BackupStatusSummary) =>
  status.configured && (status.health === "overdue" || status.health === "failing");

/** What went wrong with the newest run that ended, as a sentence. */
function lastRunSentence(status: BackupStatusSummary) {
  const run = status.lastFinished;
  if (!run || run.status !== "failed") {
    return "No run has finished since. Check that the Database Backup workflow is still enabled in GitHub.";
  }
  const note = backupRunNote({ ...run, phase: "failed", stale: false, deletedByEmail: null });
  const scheduled = run.trigger === "schedule" ? "scheduled " : "";
  return `The last ${scheduled}run: ${note.charAt(0).toLowerCase()}${note.slice(1)}.`;
}

function FailingBody({ status, now }: { status: BackupStatusSummary; now: Date }) {
  const runnerUrl =
    status.lastFinished?.status === "failed" ? safeRunnerUrl(status.lastFinished.runnerUrl) : null;
  return (
    <>
      {lastRunSentence(status)}{" "}
      {runnerUrl ? (
        <a className={link} href={runnerUrl} rel="noreferrer" target="_blank">
          View the run on GitHub
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : null}
      {runnerUrl ? "." : null}
      {status.inFlight ? " A new backup is running now." : null}
      {status.newestGood?.finishedAt && status.health === "failing"
        ? ` The last good one is from ${formatAgo(status.newestGood.finishedAt, now)}.`
        : null}
    </>
  );
}

const failingTitle = (status: BackupStatusSummary, now: Date) =>
  status.newestGood?.finishedAt
    ? `No good backup since ${formatSince(status.newestGood.finishedAt, now)}`
    : "No good backup yet";

/** The one status line at the top of the Database backups page. */
export function BackupStatusAlert({
  status,
  now,
  nextScheduledAt,
}: {
  status: BackupStatusSummary;
  now: Date;
  nextScheduledAt: Date;
}) {
  if (!status.configured) {
    return (
      <Alert className="mb-8" variant="warning">
        <AlertTitle>Backups aren&apos;t set up on this server</AlertTitle>
        <AlertDescription>
          <p>Set these in the server environment, then redeploy:</p>
          <ul className="my-1 list-disc pl-5">
            {status.missingEnv.map((name) => (
              <li key={name}>
                <code className="font-mono text-xs">{name}</code>
              </li>
            ))}
          </ul>
          <p>
            The runner&apos;s own secrets are set in GitHub, and this page can&apos;t check them.
            Steps are in the{" "}
            <a className={link} href={BACKUP_RUNBOOK_URL} rel="noreferrer" target="_blank">
              backup runbook
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            .
          </p>
        </AlertDescription>
      </Alert>
    );
  }
  if (backupsFailing(status)) {
    return (
      <Alert className="mb-8" variant="warning">
        <AlertTitle>{failingTitle(status, now)}</AlertTitle>
        <AlertDescription>
          <FailingBody now={now} status={status} />
        </AlertDescription>
      </Alert>
    );
  }
  const { scheduleEnabled } = status.settings;
  if (!status.newestGood) {
    return (
      <Alert className="mb-8">
        <AlertTitle>No backups yet</AlertTitle>
        <AlertDescription>
          {scheduleEnabled
            ? `Back up now to make the first copy and check that it restores, or wait for the first scheduled one at ${formatDateTime(nextScheduledAt)}.`
            : "Back up now to make the first copy and check that it restores. Then turn on scheduled backups."}
        </AlertDescription>
      </Alert>
    );
  }
  if (!scheduleEnabled) {
    return (
      <Alert className="mb-8" variant="warning">
        <AlertTitle>Scheduled backups are off</AlertTitle>
        <AlertDescription>
          No copies are made unless you back up now. Turn them on under Schedule.
        </AlertDescription>
      </Alert>
    );
  }
  const finishedAt = status.newestGood.finishedAt!;
  return (
    <Alert className="mb-8" variant="success">
      <AlertTitle>Last good backup {formatAgo(finishedAt, now)}</AlertTitle>
      <AlertDescription>
        {formatDateTime(finishedAt)}. Restore check passed. Next run{" "}
        {formatDateTime(nextScheduledAt)}.
      </AlertDescription>
    </Alert>
  );
}

/** Operations' banner: shown only when backups are set up, on, and failing. */
export function BackupAlarm({ status, now }: { status: BackupStatusSummary; now: Date }) {
  if (!backupsFailing(status)) return null;
  return (
    <Alert className="mb-6" variant="warning">
      <AlertTitle>{failingTitle(status, now)}</AlertTitle>
      <AlertDescription>
        <FailingBody now={now} status={status} />{" "}
        <Link className={link} href="/admin/settings/backups">
          Open Database backups
        </Link>
        .
      </AlertDescription>
    </Alert>
  );
}
