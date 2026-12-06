import { backupOverview, BACKUP_RETENTION, type BackupRunView } from "@receipt-ocr/core";
import { cn } from "@receipt-ocr/ui/lib/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { AdminPageHeader, AdminSection } from "@/components/admin/page-header";
import { BackupStatusAlert } from "@/components/admin/backup-status";
import {
  BACKUP_RUNBOOK_URL,
  BACKUP_STATUS,
  backupDuration,
  backupKindLabel,
  backupRunNote,
  formatBackupSize,
  safeRunnerUrl,
  scheduleCopy,
} from "@/lib/backups";
import { formatDate, formatDateTime } from "@/lib/format";
import { logPageRender } from "@/lib/page-event";
import { runtime } from "@/lib/runtime";
import { requireAdmin } from "@/lib/session";
import {
  BackUpNowButton,
  BackupList,
  InFlightRefresher,
  ScheduleControl,
  type BackupRow,
} from "./backup-controls";

export const metadata: Metadata = { title: "Database backups" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const link =
  "rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

function toRow(run: BackupRunView): BackupRow {
  const started = run.startedAt ?? run.requestedAt;
  const startedFull = formatDateTime(started)!;
  const fileExists = run.phase === "succeeded";
  return {
    id: run.id,
    started: startedFull.replace(/ UTC$/, ""),
    startedFull,
    kind: backupKindLabel(run),
    status: BACKUP_STATUS[run.phase],
    note: backupRunNote(run),
    size: fileExists ? formatBackupSize(run.encryptedBytes) : "–",
    took: backupDuration(run),
    keptUntil: fileExists ? formatDate(run.expiresAt) : null,
    sha256: fileExists ? run.encryptedSha256 : null,
    canDownload: run.canDownload,
    canDelete: run.canDelete,
    runnerUrl: run.phase === "failed" ? safeRunnerUrl(run.runnerUrl) : null,
  };
}

const viewItem =
  "inline-flex min-h-11 items-center rounded-md px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-8";

function ViewSwitcher({ view, keptCount }: { view: "kept" | "all"; keptCount: number }) {
  const items = [
    { value: "kept", label: `Kept copies (${keptCount})`, href: "/admin/settings/backups" },
    { value: "all", label: "Last 30 runs", href: "/admin/settings/backups?show=all" },
  ] as const;
  return (
    <nav
      aria-label="Which backups"
      className="inline-flex rounded-lg border border-border bg-card p-0.5"
    >
      {items.map((item) => (
        <Link
          aria-current={item.value === view ? "page" : undefined}
          className={cn(
            viewItem,
            item.value === view
              ? "bg-accent text-accent-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
          href={item.href}
          key={item.value}
          scroll={false}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

const KEEPS = [
  `Daily copies for ${BACKUP_RETENTION.daily.keepDays} days`,
  `Sunday copies for ${BACKUP_RETENTION.weekly.keepDays / 7} weeks`,
  `1st-of-month copies for ${BACKUP_RETENTION.monthly.keepDays} days`,
  `Manual copies for ${BACKUP_RETENTION.manual.keepDays} days`,
];

export default async function AdminBackupsPage({ searchParams }: { searchParams: SearchParams }) {
  logPageRender("/admin/settings/backups");
  await requireAdmin();
  const view = (await searchParams).show === "all" ? "all" : "kept";
  const now = new Date();
  const overview = await runtime.runPromise(backupOverview(view, now));
  const configured = overview.missingEnv.length === 0;
  const nextRun = formatDateTime(overview.nextScheduledAt)!;
  const status = {
    configured,
    missingEnv: overview.missingEnv,
    settings: overview.settings,
    newestGood: overview.newestGood,
    lastFinished: overview.lastFinished,
    inFlight: overview.inFlight,
    health: overview.health,
  };
  const disabledReason = overview.inFlight
    ? "A backup is running. Wait for it to finish."
    : !overview.dispatchConfigured
      ? "Back up now needs BACKUP_GITHUB_TOKEN and BACKUP_GITHUB_REPOSITORY in the server environment."
      : null;
  const last = overview.lastFinished;
  const schedule = scheduleCopy();

  return (
    <>
      <AdminPageHeader
        actions={configured ? <BackUpNowButton disabledReason={disabledReason} /> : undefined}
        back={{ href: "/admin/settings", label: "Settings" }}
        description={
          <>
            Encrypted copies of the database, kept in a separate bucket. Only the owner&apos;s
            offline key can open them. To restore, follow the{" "}
            <a className={link} href={BACKUP_RUNBOOK_URL} rel="noreferrer" target="_blank">
              backup runbook
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            ; this page has no restore button.
          </>
        }
        title="Database backups"
      />

      <BackupStatusAlert nextScheduledAt={overview.nextScheduledAt} now={now} status={status} />

      {configured ? (
        <div className="flex flex-col gap-10">
          <InFlightRefresher
            inFlightId={overview.inFlight?.id ?? null}
            lastFinished={
              last
                ? {
                    id: last.id,
                    ok: last.status === "succeeded",
                    message:
                      last.status === "succeeded"
                        ? "Backup finished. Restore check passed."
                        : `Backup failed: ${backupRunNote({ ...last, phase: "failed", stale: false, deletedByEmail: null }).toLowerCase()}.`,
                  }
                : null
            }
          />
          <AdminSection
            description="Set in code. Changing the time or how long copies are kept needs a pull request."
            id="backups-schedule"
            title="Schedule"
          >
            <div className="divide-y divide-border rounded-lg border border-border bg-card">
              <ScheduleControl enabled={overview.settings.scheduleEnabled} nextRun={nextRun} />
              <dl className="grid gap-4 px-4 py-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">When</dt>
                  <dd className="mt-0.5">{schedule.when}</dd>
                  <dd className="text-xs text-muted-foreground">
                    {schedule.local}. GitHub can start it a few minutes late.
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Keeps</dt>
                  {KEEPS.map((line) => (
                    <dd className="mt-0.5" key={line}>
                      {line}
                    </dd>
                  ))}
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Restore check</dt>
                  <dd className="mt-0.5">
                    Each backup is restored into a throwaway database. Every table&apos;s row count
                    must match the source.
                  </dd>
                </div>
              </dl>
            </div>
          </AdminSection>

          <AdminSection
            action={<ViewSwitcher keptCount={overview.keptCount} view={view} />}
            description="Newest first. Every copy is encrypted (.dump.age); decrypt it with the owner key as the runbook says."
            id="backups-list"
            title="Backups"
          >
            <BackupList
              empty={
                view === "kept"
                  ? "No copies kept yet. Back up now to make one."
                  : "No backups have run yet."
              }
              rows={overview.runs.map(toRow)}
            />
          </AdminSection>
        </div>
      ) : null}
    </>
  );
}
