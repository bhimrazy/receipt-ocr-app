import type { EventRecord } from "@receipt-ocr/core/telemetry";

/**
 * Which log records become Sentry issues: every error-level event, grouped by its name, and dead
 * jobs, grouped by kind and error. Records have been through the log allowlist, and only the codes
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

const tagsOf = (record: EventRecord): Record<string, string> => {
  const error = group(record.error);
  const failed = Object.entries(group(record.checks))
    .filter(([, value]) => value === false || value === "down")
    .map(([name]) => name);
  const tags = {
    event: record.event,
    kind: record.kind ?? group(record.queue).kind,
    email_kind: record.email_kind,
    action: record.action,
    failed_checks: failed.join("/") || undefined,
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
    issues.push({ name: record.event, fingerprint: ["log", record.event], tags });
  }
  return issues;
}

/**
 * The free plan has 5,000 events a month for everything, about 160 a day. An issue needs one event
 * to open and send its email; repeats only show it is still going on. At one per name every six
 * hours, fifteen names failing all day in each of two instances is 120. The counts are in the logs.
 */
export const REPEAT_AFTER_MS = 6 * 60 * 60_000;

/** Per process: a new instance sends each name once more. */
export function createIssueLimit(now = () => Date.now()): (issue: LogIssue) => boolean {
  const sentAt = new Map<string, number>();
  return ({ name }) => {
    const last = sentAt.get(name);
    if (last !== undefined && now() - last < REPEAT_AFTER_MS) return false;
    sentAt.set(name, now());
    return true;
  };
}
