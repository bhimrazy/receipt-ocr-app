import type { EventRecord } from "@receipt-ocr/core/telemetry";

/**
 * Which log records become Sentry issues: every error-level event, grouped by its name (and by the
 * action or check that failed, when it says), and dead jobs, grouped by kind and error. Records have been through the log allowlist, and only the codes
 * picked in `tagsOf` are sent.
 */
export type LogIssue = {
  name: string;
  fingerprint: string[];
  tags: Record<string, string>;
};

/**
 * `reportError` sends the first two with their stack frames, and `health.not_ready` already says
 * what `health.ready` answered 503 for.
 */
const REPORTED_ELSEWHERE = new Set(["request.error", "route.failure", "health.ready"]);

type Fields = Record<string, unknown>;
const group = (value: unknown): Fields =>
  typeof value === "object" && value !== null ? (value as Fields) : {};

/**
 * First path segments of the auth endpoints we mount. A request's `action` is taken from its URL,
 * so anyone could otherwise open issues with names of their choosing.
 */
const AUTH_ACTIONS = new Set([
  "account-info",
  "admin",
  "callback",
  "change-email",
  "change-password",
  "delete-user",
  "error",
  "get-access-token",
  "get-session",
  "link-social",
  "list-accounts",
  "list-sessions",
  "organization",
  "passkey",
  "refresh-token",
  "request-password-reset",
  "reset-password",
  "revoke-other-sessions",
  "revoke-session",
  "revoke-sessions",
  "send-verification-email",
  "sign-in",
  "sign-out",
  "sign-up",
  "two-factor",
  "unlink-account",
  "update-session",
  "update-user",
  "verify-email",
  "verify-password",
]);

/** Outside a request, actions are constants in our code. */
const actionOf = (record: EventRecord): string | undefined => {
  if (typeof record.action !== "string") return undefined;
  return record.unit === "request" && !AUTH_ACTIONS.has(record.action) ? "other" : record.action;
};

const failedChecks = (record: EventRecord): string | undefined =>
  Object.entries(group(record.checks))
    .filter(([, value]) => value === false || value === "down")
    .map(([name]) => name)
    .join("/") || undefined;

const tagsOf = (record: EventRecord): Record<string, string> => {
  const error = group(record.error);
  const tags = {
    event: record.event,
    kind: record.kind ?? group(record.queue).kind,
    email_kind: record.email_kind,
    action: actionOf(record),
    failed_checks: failedChecks(record),
    error_type: error.type ?? error.class,
    error_kind: error.kind,
    error_code: error.code,
    route: record.route,
    status_code: record.status_code,
    request_id: record.request_id,
  };
  return Object.fromEntries(
    Object.entries(tags).flatMap(([key, value]) =>
      value === undefined || value === null ? [] : [[key, String(value)]],
    ),
  );
};

/**
 * Whether the record's own name is the issue. A request or page that carries an `error` was
 * reported by `reportError`, is the photo's fault, or is the scan whose dead job is reported; one
 * without it (a 5xx a handler answered itself, such as Better Auth's) would reach nobody. Other
 * units that are errors only because of a notice are named by the notice.
 */
const isIssueItself = (record: EventRecord, errorNotices: readonly string[]): boolean => {
  if (record.level !== "error" || REPORTED_ELSEWHERE.has(record.event)) return false;
  if (record.unit === "request" || record.unit === "page") {
    return Number(record.status_code) >= 500 && record.error === undefined;
  }
  return errorNotices.length === 0;
};

export function logIssues(record: EventRecord): LogIssue[] {
  const tags = tagsOf(record);
  const notices = [...new Set((record.error_notices as string[] | undefined) ?? [])];
  const issues = notices.map((name) => ({ name, fingerprint: ["log", name], tags }));

  const queue = group(record.queue);
  if (record.unit === "job_attempt" && queue.outcome === "dead") {
    const kind = String(queue.kind ?? "unknown");
    const errorKind = String(queue.error_kind ?? "unknown");
    issues.push({
      name: `job_dead:${kind}:${errorKind}`,
      fingerprint: ["job_dead", kind, errorKind],
      tags,
    });
  } else if (isIssueItself(record, notices)) {
    // So a failing sign-in doesn't hide a failing callback, nor a storage outage a stopped queue.
    const detail = actionOf(record) ?? failedChecks(record);
    issues.push({
      name: detail ? `${record.event}:${detail}` : record.event,
      fingerprint: ["log", record.event, ...(detail ? [detail] : [])],
      tags,
    });
  }
  return issues;
}

/**
 * An issue needs one event to open and send its email; a repeat only says it is still going on, and
 * the logs have the counts. So one per issue every six hours, which is four a day.
 *
 * Per process, so it isn't a cap on the account: Vercel runs as many instances as traffic needs, and
 * each new one sends every failing name once more. What protects the free plan's 5,000 events a month
 * is set in Sentry: spike protection and the DSN's rate limit (docs/production-environment.md, 9e).
 */
export const REPEAT_AFTER_MS = 6 * 60 * 60_000;

/** After a send that failed: soon enough to be told once Sentry is back, without retrying a storm. */
export const RETRY_AFTER_MS = 5 * 60_000;

const keyOf = (fingerprint: readonly string[]) => fingerprint.join("|");

export function createIssueLimit(now = () => Date.now()) {
  const nextAt = new Map<string, number>();
  return {
    allow: ({ fingerprint }: Pick<LogIssue, "fingerprint">): boolean => {
      const key = keyOf(fingerprint);
      if (now() < (nextAt.get(key) ?? 0)) return false;
      nextAt.set(key, now() + REPEAT_AFTER_MS);
      return true;
    },
    /** The issue's event didn't arrive. Ignores fingerprints it never allowed. */
    failed: (fingerprint: readonly string[]): void => {
      const key = keyOf(fingerprint);
      if (nextAt.has(key)) nextAt.set(key, now() + RETRY_AFTER_MS);
    },
  };
}
