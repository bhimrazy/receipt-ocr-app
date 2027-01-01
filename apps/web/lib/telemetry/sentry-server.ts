import "server-only";
import * as Sentry from "@sentry/node";
import { addEventSink } from "@receipt-ocr/core/telemetry";
import { setErrorReporter, type ErrorReport } from "./errors";
import { sentryEnvironment, sentryRelease } from "./sentry-config";
import { scrubEvent } from "./sentry-event";
import { createIssueLimit, logIssues } from "./sentry-log-issues";

/**
 * Server-side Sentry, errors only. Loaded by `register()` only when SENTRY_DSN
 * is a valid DSN; importing this module is what loads the SDK.
 *
 * - No tracing, no OpenTelemetry provider, no module hooks, no default
 *   integrations: just uncaught exceptions, unhandled rejections and the
 *   errors we report (`reportError`), so cold start and requests pay nothing
 *   until an error happens.
 * - Error-level log events and dead jobs arrive through one event sink (`sentry-log-issues.ts`),
 *   which leaves out what `reportError` already sent and limits repeats.
 * - Every event is rebuilt from an allowlist (`scrubEvent`), and the errors we
 *   report are synthetic: our error fields and the original stack frames,
 *   never the original message or cause chain (security plan B1).
 * - Sending is asynchronous; the event-sink flush (one `after()` per request)
 *   waits for it, so a Vercel function doesn't freeze with an error unsent.
 */

const NO_DATA: Sentry.NodeOptions["dataCollection"] = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0,
};

/**
 * Only the frames of a stack. The message goes first, whole: it can hold data (a failed insert's item names), and one of
 * its own lines can look like a frame.
 */
export function framesOf(error: unknown): string {
  try {
    if (!(error instanceof Error)) return "";
    const { stack = "", message } = error;
    const at = stack.indexOf(message);
    return (at === -1 ? stack : stack.slice(at + message.length))
      .split("\n")
      .filter((line) => /^\s+at /.test(line))
      .slice(0, 50)
      .join("\n");
  } catch {
    return "";
  }
}

/** A stand-in error named after our error fields, with the original's frames. */
export function syntheticError(report: ErrorReport): Error {
  const { fields } = report;
  const name = fields.type ?? fields.class ?? "Error";
  const message = [fields.kind, fields.code].filter(Boolean).join(":") || name;
  const error = new Error(message);
  error.name = name;
  const frames = framesOf(report.error);
  error.stack = frames ? `${name}: ${message}\n${frames}` : `${name}: ${message}`;
  return error;
}

const toTags = (report: ErrorReport) => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries({
    ...report.tags,
    error_type: report.fields.type,
    error_kind: report.fields.kind,
    error_code: report.fields.code,
    digest: report.fields.digest,
  })) {
    if (value !== undefined && value !== null) out[key] = String(value);
  }
  return out;
};

/**
 * Sentry's dedupe, for exceptions only. It drops a message equal to the last event sent, however
 * long ago, so a log event that came back after its issue was resolved would never reopen it.
 */
function dedupeExceptions(): ReturnType<typeof Sentry.dedupeIntegration> {
  const dedupe = Sentry.dedupeIntegration();
  return {
    ...dedupe,
    processEvent: (event, hint, client) =>
      event.message || !dedupe.processEvent ? event : dedupe.processEvent(event, hint, client),
  };
}

export function startSentryServer(
  dsn: string,
  env: Record<string, string | undefined> = process.env,
  /** For tests: where envelopes go instead of Sentry. */
  transport?: Sentry.NodeOptions["transport"],
): void {
  const limit = createIssueLimit();
  const client = Sentry.init({
    dsn,
    ...(transport ? { transport } : {}),
    // Inlined at build (next.config.ts), so server and browser report the release the source maps
    // were uploaded under.
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE || sentryRelease(env),
    environment: sentryEnvironment(env),
    enableOpenTelemetrySetup: false,
    enableRuntimeChannelInjection: false,
    defaultIntegrations: false,
    integrations: [
      Sentry.onUncaughtExceptionIntegration(),
      Sentry.onUnhandledRejectionIntegration(),
      dedupeExceptions(),
    ],
    dataCollection: NO_DATA,
    sendClientReports: false,
    maxBreadcrumbs: 0,
    beforeSend: (event) => scrubEvent(event),
    beforeSendTransaction: () => null,
  });
  // A send that failed or was refused (offline, 429) has no 2xx status. One cut off by a frozen
  // instance never gets here, so that name waits out the full window on that instance.
  client?.on("afterSendEvent", (event, response) => {
    const status = response?.statusCode ?? 0;
    if (event.fingerprint && (status < 200 || status >= 300)) limit.failed(event.fingerprint);
  });
  setErrorReporter((report) => {
    Sentry.captureException(syntheticError(report), { level: "error", tags: toTags(report) });
  });
  addEventSink({
    write: (record) => {
      for (const issue of logIssues(record).filter(limit.allow)) {
        Sentry.captureMessage(issue.name, {
          level: "error",
          tags: issue.tags,
          fingerprint: issue.fingerprint,
        });
      }
    },
    flush: async () => {
      await Sentry.flush(2_000);
    },
    shutdown: async () => {
      await Sentry.close(2_000);
    },
  });
}
