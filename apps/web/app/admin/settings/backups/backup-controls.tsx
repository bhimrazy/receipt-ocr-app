"use client";

import { Badge } from "@receipt-ocr/ui/components/badge";
import { Button } from "@receipt-ocr/ui/components/button";
import { ConfirmDialog, type ConfirmDialogProps } from "@receipt-ocr/ui/components/confirm-dialog";
import { notify } from "@receipt-ocr/ui/components/toast";
import { Copy, DatabaseBackup, Download, ExternalLink, Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { withStepUp } from "@/components/step-up/step-up";
import { settleAction } from "@/lib/api-request";
import { startBackoffPoll } from "@/lib/backoff-poll";
import {
  deleteBackupAction,
  downloadBackupAction,
  requestBackupNowAction,
  setBackupScheduleAction,
  type ActionResult,
} from "../../actions";

/** One run as the page lists it, every value already formatted on the server. */
export type BackupRow = {
  id: string;
  /** "6 Dec 2026, 21:15" (the column says UTC) and the same with "UTC", for labels. */
  started: string;
  startedFull: string;
  kind: string;
  status: { label: string; variant: "default" | "secondary" | "success" | "destructive" };
  note: string;
  size: string;
  took: string;
  keptUntil: string | null;
  /** The encrypted file's SHA-256, while the file exists. */
  sha256: string | null;
  canDownload: boolean;
  canDelete: boolean;
  /** The GitHub run, on failed rows. */
  runnerUrl: string | null;
};

type Confirm = Omit<ConfirmDialogProps, "open" | "onOpenChange">;

async function runAdminAction(
  call: () => Promise<ActionResult>,
  success: string,
): Promise<string | void> {
  const result = await withStepUp(() => settleAction(call()));
  if (!result.ok) return result.error;
  notify.success(success);
}

/** The page's main action: works whether or not the schedule is on. */
export function BackUpNowButton({ disabledReason }: { disabledReason: string | null }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const reasonId = useId();
  return (
    <div className="flex flex-col items-end gap-1.5 max-sm:w-full max-sm:items-stretch">
      <Button
        aria-describedby={disabledReason ? reasonId : undefined}
        className="max-sm:w-full"
        disabled={pending || disabledReason !== null}
        onClick={async () => {
          setPending(true);
          const error = await runAdminAction(
            requestBackupNowAction,
            "Backup requested. It takes about 3 minutes.",
          );
          setPending(false);
          if (error) notify.error(error);
          router.refresh();
        }}
      >
        {pending ? (
          <Loader2 aria-hidden="true" className="animate-spin" />
        ) : (
          <DatabaseBackup aria-hidden="true" />
        )}
        Back up now
      </Button>
      {disabledReason ? (
        <p className="max-w-64 text-xs text-muted-foreground sm:text-right" id={reasonId}>
          {disabledReason}
        </p>
      ) : null}
    </div>
  );
}

/** Scheduled backups on or off: a state line and one button, confirmed, then step-up. */
export function ScheduleControl({
  enabled,
  nextRun,
}: {
  enabled: boolean;
  /** "7 Dec 2026, 21:15 UTC". */
  nextRun: string;
}) {
  const [open, setOpen] = useState(false);
  // What the dialog was opened to do, so its text doesn't flip while it closes after the change.
  const [turningOff, setTurningOff] = useState(enabled);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">Scheduled backups</p>
        <p className="text-sm text-muted-foreground">
          {enabled ? `On. Next run ${nextRun}.` : "Off. Nothing runs on a schedule."}
        </p>
      </div>
      <Button
        onClick={() => {
          setTurningOff(enabled);
          setOpen(true);
        }}
        size="sm"
        variant="outline"
      >
        {enabled ? "Turn off" : "Turn on"}
      </Button>
      <ConfirmDialog
        confirmLabel={turningOff ? "Turn off" : "Turn on"}
        description={
          turningOff
            ? "No copies are made until you turn them back on. Copies already made are kept until their dates."
            : `The first one runs ${nextRun}.`
        }
        destructive={turningOff}
        onConfirm={() =>
          runAdminAction(
            () => setBackupScheduleAction({ enabled: !turningOff }),
            turningOff ? "Scheduled backups are off." : "Scheduled backups are on.",
          )
        }
        onOpenChange={setOpen}
        open={open}
        title={turningOff ? "Turn off scheduled backups?" : "Turn on scheduled backups?"}
      />
    </div>
  );
}

function useBackupActions() {
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [open, setOpen] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);

  const download = async (row: BackupRow) => {
    setDownloading(row.id);
    const result = await withStepUp(() => settleAction(downloadBackupAction({ id: row.id })));
    setDownloading(null);
    if (!result.ok) {
      notify.error(result.error);
      return;
    }
    // Not window.open: after an await, popup blockers stop it. The response is an attachment,
    // so the page stays where it is.
    if ("url" in result) window.location.assign(result.url);
    notify.success("Download started", {
      description: "The file is encrypted; decrypt it with the owner key.",
    });
  };

  const copy = async (row: BackupRow) => {
    try {
      await navigator.clipboard.writeText(row.sha256 ?? "");
      notify.success("Copied the SHA-256");
    } catch {
      notify.error("Couldn't copy. Select the text instead.");
    }
  };

  const askDelete = (row: BackupRow, focusAfter: React.RefObject<HTMLElement | null>) => {
    setConfirm({
      title: `Delete the manual backup of ${row.startedFull}?`,
      description:
        "The file is removed from the bucket and can't be recovered. Its row stays here as Deleted.",
      confirmLabel: "Delete backup",
      destructive: true,
      focusAfterConfirm: focusAfter,
      onConfirm: () =>
        runAdminAction(
          () => deleteBackupAction({ id: row.id }),
          `Deleted the backup of ${row.started} UTC.`,
        ),
    });
    setOpen(true);
  };

  const dialog = confirm ? <ConfirmDialog onOpenChange={setOpen} open={open} {...confirm} /> : null;
  return { download, copy, askDelete, downloading, dialog };
}

type Actions = ReturnType<typeof useBackupActions>;

function Checksum({ row, actions }: { row: BackupRow; actions: Actions }) {
  if (!row.sha256) return <span className="text-muted-foreground">–</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-mono text-xs tabular-nums" title={row.sha256}>
        {row.sha256.slice(0, 8)}…
      </span>
      <Button
        aria-label={`Copy the SHA-256 of the backup of ${row.startedFull}`}
        onClick={() => actions.copy(row)}
        size="icon-sm"
        variant="ghost"
      >
        <Copy aria-hidden="true" />
      </Button>
    </span>
  );
}

function RowActions({
  row,
  actions,
  focusAfterDelete,
}: {
  row: BackupRow;
  actions: Actions;
  focusAfterDelete: React.RefObject<HTMLElement | null>;
}) {
  const busy = actions.downloading === row.id;
  return (
    <span className="inline-flex items-center justify-end gap-1">
      {row.canDownload ? (
        <Button
          aria-label={`Download the backup of ${row.startedFull}`}
          disabled={busy}
          onClick={() => actions.download(row)}
          size="sm"
          variant="outline"
        >
          {busy ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <Download aria-hidden="true" />
          )}
          {busy ? "Preparing…" : "Download"}
        </Button>
      ) : null}
      {row.canDelete ? (
        <Button
          aria-label={`Delete the manual backup of ${row.startedFull}`}
          onClick={() => actions.askDelete(row, focusAfterDelete)}
          size="icon-sm"
          variant="ghost"
        >
          <Trash2 aria-hidden="true" />
        </Button>
      ) : null}
      {row.runnerUrl ? (
        <a
          aria-label={`View the GitHub run of ${row.startedFull} (opens in a new tab)`}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:h-11 max-md:px-4"
          href={row.runnerUrl}
          rel="noreferrer"
          target="_blank"
        >
          <ExternalLink aria-hidden="true" className="size-4" />
          View run
        </a>
      ) : null}
    </span>
  );
}

const hasActions = (row: BackupRow) => row.canDownload || row.canDelete || !!row.runnerUrl;

function TableRow({ row, actions }: { row: BackupRow; actions: Actions }) {
  const header = useRef<HTMLTableCellElement>(null);
  return (
    <tr className="border-b border-border/60 last:border-0">
      <th
        className="px-4 py-2 text-left align-top font-normal"
        ref={header}
        scope="row"
        tabIndex={-1}
      >
        <span className="block font-mono text-xs whitespace-nowrap tabular-nums">
          {row.started}
        </span>
        <span className="block text-xs text-muted-foreground">{row.kind}</span>
      </th>
      <td className="px-4 py-2 align-top">
        <Badge variant={row.status.variant}>{row.status.label}</Badge>
        <span className="mt-0.5 block text-xs text-muted-foreground">{row.note}</span>
      </td>
      <td className="px-4 py-2 text-right align-top font-mono text-xs whitespace-nowrap tabular-nums">
        {row.size}
      </td>
      <td className="px-4 py-2 text-right align-top font-mono text-xs whitespace-nowrap tabular-nums">
        {row.took}
      </td>
      <td className="px-4 py-2 align-top font-mono text-xs whitespace-nowrap tabular-nums">
        {row.keptUntil ?? <span className="text-muted-foreground">–</span>}
      </td>
      <td className="px-4 py-2 align-top">
        <Checksum actions={actions} row={row} />
      </td>
      <td className="px-4 py-2 text-right align-top">
        <RowActions actions={actions} focusAfterDelete={header} row={row} />
      </td>
    </tr>
  );
}

function ListItem({ row, actions }: { row: BackupRow; actions: Actions }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const details = [row.kind, row.size !== "–" ? row.size : null, row.took !== "–" ? row.took : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <h3 className="rounded-sm outline-none" ref={heading} tabIndex={-1}>
          <span className="font-mono text-sm tabular-nums">{row.started}</span>{" "}
          <span className="text-xs text-muted-foreground">UTC</span>
        </h3>
        <Badge variant={row.status.variant}>{row.status.label}</Badge>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{details}</p>
      <p className="text-xs text-muted-foreground">
        {row.note}
        {row.keptUntil ? ` · Kept until ${row.keptUntil}` : ""}
      </p>
      {hasActions(row) ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          {row.sha256 ? <Checksum actions={actions} row={row} /> : <span />}
          <RowActions actions={actions} focusAfterDelete={heading} row={row} />
        </div>
      ) : null}
    </li>
  );
}

/** A table at `lg` and up, a stacked list below; `display: none` keeps one out of the a11y tree. */
export function BackupList({ rows, empty }: { rows: BackupRow[]; empty: string }) {
  const actions = useBackupActions();
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
        {empty}
      </p>
    );
  }
  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-border bg-card lg:block">
        <table className="w-full min-w-[52rem] text-sm">
          <caption className="sr-only">Backups, newest first</caption>
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th className="px-4 py-2 text-left font-medium" scope="col">
                Started (UTC)
              </th>
              <th className="px-4 py-2 text-left font-medium" scope="col">
                Status
              </th>
              <th className="px-4 py-2 text-right font-medium" scope="col">
                Size
              </th>
              <th className="px-4 py-2 text-right font-medium" scope="col">
                Took
              </th>
              <th className="px-4 py-2 text-left font-medium" scope="col">
                Kept until
              </th>
              <th className="px-4 py-2 text-left font-medium" scope="col">
                SHA-256
              </th>
              <th className="px-4 py-2 text-right font-medium" scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <TableRow actions={actions} key={row.id} row={row} />
            ))}
          </tbody>
        </table>
      </div>
      <ul
        aria-label="Backups, newest first"
        className="divide-y divide-border rounded-lg border border-border bg-card lg:hidden"
      >
        {rows.map((row) => (
          <ListItem actions={actions} key={row.id} row={row} />
        ))}
      </ul>
      {actions.dialog}
    </>
  );
}

/**
 * While a run is in flight, refreshes the page on a backed-off schedule; when it ends with the page
 * open, says how it went.
 */
export function InFlightRefresher({
  inFlightId,
  lastFinished,
}: {
  inFlightId: string | null;
  lastFinished: { id: string; ok: boolean; message: string } | null;
}) {
  const router = useRouter();
  const watched = useRef<string | null>(inFlightId);
  const check = useCallback(async () => {
    router.refresh();
    return false;
  }, [router]);

  useEffect(() => {
    if (!inFlightId) return;
    watched.current = inFlightId;
    return startBackoffPoll({
      check,
      isHidden: () => document.hidden,
      onVisibilityChange: (listener) => {
        document.addEventListener("visibilitychange", listener);
        return () => document.removeEventListener("visibilitychange", listener);
      },
    });
  }, [inFlightId, check]);

  useEffect(() => {
    if (inFlightId || !lastFinished || watched.current !== lastFinished.id) return;
    watched.current = null;
    if (lastFinished.ok) notify.success(lastFinished.message);
    else notify.error(lastFinished.message);
  }, [inFlightId, lastFinished]);

  return null;
}
