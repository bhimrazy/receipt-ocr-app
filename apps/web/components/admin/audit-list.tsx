import type { AdminAuditEntry } from "@receipt-ocr/db";
import { ocrModel } from "@receipt-ocr/ai/models";
import { formatStorage } from "@receipt-ocr/core/plans";
import Link from "next/link";
import { formatDateTime } from "@/lib/format";

const LABELS: Record<string, string> = {
  "job.rerun": "Re-ran job",
  "job.cancel": "Cancelled job",
  "job.pause": "Paused jobs",
  "job.resume": "Resumed jobs",
  "job.cooldown_clear": "Cleared provider cooldown",
  "user.role": "Changed role",
  "user.plan": "Changed plan",
  "user.ban": "Banned user",
  "user.unban": "Lifted ban",
  "user.sessions_revoke": "Signed user out everywhere",
  "user.session_revoke": "Ended one session",
  "user.verification_resend": "Resent verification email",
  "user.delete": "Deleted user",
  "user.delete_started": "Started deleting user",
  "user.impersonate_start": "Started signing in as user",
  "user.impersonate_stop": "Stopped signing in as user",
  "user.two_factor_reset": "Reset two-step sign-in",
  "workspace.member_role": "Changed member role",
  "workspace.member_remove": "Removed member",
  "workspace.invitation_cancel": "Cancelled invitation",
  "workspace.delete": "Deleted workspace",
  "workspace.delete_started": "Started deleting workspace",
  "settings.plans": "Changed plan limits",
  "settings.ocr": "Changed OCR models",
  "settings.originals": "Changed original photos",
  "connections.check": "Checked connections",
  "connections.test_email": "Sent test email",
  "support.status": "Changed support message status",
  "backups.schedule": "Changed scheduled backups",
  "backups.run_requested": "Requested a backup",
  "backups.download": "Downloaded a backup",
  "backups.delete": "Deleted a backup",
};

/** `<action>_failed` rows record a Better Auth call that failed after its audit row was written. */
function label(action: string): string {
  const base = action.endsWith("_failed") ? action.slice(0, -"_failed".length) : action;
  const text = LABELS[base] ?? base;
  return base === action ? text : `${text} (failed)`;
}

const cap = (value: unknown) =>
  typeof value === "string" ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : String(value);

type Policy = Record<string, number | null>;
const FIELDS: [string, string][] = [
  ["receiptsPerMonth", "a month"],
  ["receiptsPerDay", "a day"],
  ["poolPerDay", "pool a day"],
  ["receiptsPerMinute", "a minute"],
  ["batchMax", "a batch"],
  ["workspaces", "workspaces"],
  ["membersPerWorkspace", "members"],
  ["storageBytes", "storage"],
];

/** Storage is stored in bytes and read as "100 MB". */
const shown = (field: string, value: number | null | undefined) =>
  field === "storageBytes" && typeof value === "number" ? formatStorage(value) : value;

function planChanges(from: Record<string, Policy>, to: Record<string, Policy>): string {
  const parts: string[] = [];
  for (const plan of Object.keys(to)) {
    for (const [field, unit] of FIELDS) {
      const before = from?.[plan]?.[field];
      const after = to[plan]?.[field];
      if (before !== after) {
        parts.push(
          `${cap(plan)}: ${shown(field, before) ?? "–"} → ${shown(field, after) ?? "none"} ${unit}`,
        );
      }
    }
  }
  return parts.join(" · ") || "No change";
}

const KEEP_LABELS: Record<string, string> = {
  off: "Off",
  admins: "Admin workspaces only",
  everyone: "Everyone",
};
const keepText = (value: unknown) => {
  const keep = (value as { keep?: string } | undefined)?.keep;
  return (keep && KEEP_LABELS[keep]) ?? "Off";
};

type Chain = { chain: { model: string; enabled: boolean }[] };
const chainText = (value: Chain | undefined) =>
  value?.chain
    ?.filter((step) => step.enabled)
    .map((step) => ocrModel(step.model)?.label ?? step.model)
    .join(" → ") || "none";

/** One plain line describing what changed, from the entry's metadata. */
function details(entry: AdminAuditEntry): string | null {
  const meta = (entry.metadata ?? {}) as Record<string, unknown>;
  switch (entry.action) {
    case "user.role":
    case "user.plan":
    case "support.status":
      return `${cap(meta.from)} → ${cap(meta.to)}`;
    case "user.ban":
      return meta.days ? `For ${meta.days} ${meta.days === 1 ? "day" : "days"}` : "Permanent";
    case "user.two_factor_reset": {
      const sessions = Number(meta.sessions ?? 0);
      const passkeys = Number(meta.passkeys ?? 0);
      return [
        meta.authenticator ? "Authenticator app removed" : null,
        passkeys ? `${passkeys} passkey${passkeys === 1 ? "" : "s"} removed` : null,
        `signed out of ${sessions} ${sessions === 1 ? "session" : "sessions"}`,
      ]
        .filter(Boolean)
        .join(", ");
    }
    case "workspace.member_role":
      return `${meta.member}: ${cap(meta.from)} → ${cap(meta.to)}`;
    case "workspace.member_remove":
      return `${meta.member} (${cap(meta.role)})`;
    case "workspace.invitation_cancel":
      return String(meta.email ?? "");
    case "workspace.delete":
    case "user.delete": {
      const files = Number(meta.files ?? 0);
      return `${files} stored ${files === 1 ? "file" : "files"} deleted`;
    }
    // Written before the receipts go in batches; a matching delete row follows unless refused.
    case "workspace.delete_started":
    case "user.delete_started": {
      const count = Number(meta.receipts ?? 0);
      return `${count} ${count === 1 ? "receipt" : "receipts"} to delete`;
    }
    case "backups.schedule":
      return meta.to ? "Turned on" : "Turned off";
    case "settings.plans":
      return planChanges(meta.from as Record<string, Policy>, meta.to as Record<string, Policy>);
    case "settings.ocr":
      return `${chainText(meta.from as Chain)} became ${chainText(meta.to as Chain)}`;
    case "settings.originals":
      return `${keepText(meta.from)} → ${keepText(meta.to)}`;
    case "connections.check": {
      const statuses = Object.entries((meta.statuses ?? {}) as Record<string, string>);
      return statuses.map(([id, status]) => `${id.replace("_", ": ")} ${status}`).join(", ");
    }
    case "connections.test_email":
      return cap(meta.outcome);
    default:
      return typeof meta.error === "string" ? `Error: ${meta.error}` : null;
  }
}

function targetHref(entry: AdminAuditEntry): string | null {
  if (!entry.targetId || /\.delete(_started)?$/.test(entry.action)) return null;
  if (entry.targetType === "user") return `/admin/users/${entry.targetId}`;
  if (entry.targetType === "workspace") return `/admin/workspaces/${entry.targetId}`;
  if (entry.targetType === "settings") return "/admin/settings";
  if (entry.targetType === "support") return "/admin/support?status=all";
  if (entry.targetType === "backup") return "/admin/settings/backups?show=all";
  if (entry.targetType === "job")
    return entry.action === "job.rerun" || entry.action === "job.cancel"
      ? `/admin/jobs/${entry.targetId}`
      : "/admin/jobs";
  return null;
}

/** Newest first. `showTarget` is off on a user's or workspace's own page. */
export function AuditList({
  entries,
  showTarget = true,
  empty = "No admin actions yet.",
}: {
  entries: AdminAuditEntry[];
  showTarget?: boolean;
  empty?: string;
}) {
  if (entries.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
        {empty}
      </p>
    );
  }
  return (
    <ol className="divide-y divide-border rounded-lg border border-border bg-card">
      {entries.map((entry) => {
        const href = targetHref(entry);
        const line = details(entry);
        return (
          <li
            className="grid gap-1 px-4 py-3 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4"
            key={entry.id}
          >
            <time
              className="font-mono text-xs text-muted-foreground tabular-nums sm:pt-0.5"
              dateTime={entry.createdAt.toISOString()}
            >
              {formatDateTime(entry.createdAt)}
            </time>
            <div className="min-w-0 text-sm">
              <p className="break-words">
                <span className="font-medium">{label(entry.action)}</span>
                {/* Settings actions already name their target. */}
                {showTarget && entry.targetLabel && entry.targetType !== "settings" ? (
                  <>
                    {" "}
                    {href ? (
                      <Link
                        className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        href={href}
                      >
                        {entry.targetLabel}
                      </Link>
                    ) : (
                      <span className="text-foreground">{entry.targetLabel}</span>
                    )}
                  </>
                ) : null}
              </p>
              {line ? <p className="mt-0.5 break-words text-muted-foreground">{line}</p> : null}
              {entry.reason ? (
                <p className="mt-1.5 border-l-2 border-border pl-2.5 break-words text-muted-foreground">
                  Reason: <span className="text-foreground">{entry.reason}</span>
                </p>
              ) : null}
              <p className="mt-1 text-xs break-all text-muted-foreground">By {entry.actorEmail}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
