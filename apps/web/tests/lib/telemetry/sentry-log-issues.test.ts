import { describe, expect, it } from "vitest";
import { formatEvent, type LogInput } from "@receipt-ocr/core/telemetry";
import {
  createIssueLimit,
  logIssues,
  REPEAT_AFTER_MS,
  RETRY_AFTER_MS,
} from "@/lib/telemetry/sentry-log-issues";

/** Through the real formatter, so records have the level and fields the logger gives them. */
const issues = (event: LogInput) => logIssues(formatEvent(event)!.record);
const names = (event: LogInput) => issues(event).map((issue) => issue.name);

describe("logIssues", () => {
  it.each([
    "backup.overdue",
    "db.pool_error",
    "billing.checkout_failed",
    "email.send_failed",
    "jobs.schedule_failed",
  ])("reports %s under its own name", (event) => {
    const [issue, ...rest] = issues({ event, unit: "log", level: "error" });
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ name: event, fingerprint: ["log", event] });
  });

  it("ignores info and warn events", () => {
    expect(names({ event: "user.deleted", unit: "log" })).toEqual([]);
    expect(names({ event: "billing.unmatched", unit: "log", level: "warn" })).toEqual([]);
    expect(names({ event: "auth.request", unit: "request", status_code: 429 })).toEqual([]);
  });

  it("leaves out what reportError sends", () => {
    const error = { type: "DbError" };
    for (const event of [
      { event: "request.error", unit: "log", level: "error", error },
      { event: "route.failure", unit: "log", level: "error", error },
      { event: "receipt.list", unit: "request", status_code: 500, outcome: "error", error },
      { event: "page.render", unit: "page", status_code: 500, outcome: "error", error },
    ]) {
      expect(names(event)).toEqual([]);
    }
  });

  it("leaves out an instant upload whose read failed: its job is what is reported", () => {
    const error = { type: "ExtractionFailed", kind: "bad-image" };
    expect(
      names({
        event: "receipt.upload",
        unit: "request",
        status_code: 200,
        outcome: "error",
        error,
      }),
    ).toEqual([]);
  });

  it("reports a 5xx the handler answered itself, such as Better Auth's", () => {
    const [issue] = issues({
      event: "auth.request",
      unit: "request",
      route: "/api/auth/[...all]",
      action: "callback",
      status_code: 500,
    });
    expect(issue).toMatchObject({
      name: "auth.request:callback",
      fingerprint: ["log", "auth.request", "callback"],
      tags: { action: "callback", route: "/api/auth/[...all]", status_code: "500" },
    });
  });

  it("reports a failed readiness check once, naming the check", () => {
    expect(names({ event: "health.ready", unit: "request", status_code: 503 })).toEqual([]);
    const checks = { database: "ok", storage: "not_configured", queue: "down" };
    const [issue] = issues({ event: "health.not_ready", level: "error", checks });
    expect(issue).toMatchObject({
      name: "health.not_ready:queue",
      fingerprint: ["log", "health.not_ready", "queue"],
      tags: { failed_checks: "queue" },
    });
  });

  it("never names an issue after a URL segment we don't serve", () => {
    const [issue] = issues({
      event: "auth.request",
      unit: "request",
      action: "made-up-by-a-stranger",
      status_code: 503,
    });
    expect(issue).toMatchObject({ name: "auth.request:other", tags: { action: "other" } });
  });

  it("keeps two admin actions that fail apart", () => {
    const failed = (action: string) =>
      names({ event: "admin.action_failed", unit: "log", level: "error", action });
    expect(failed("settings.plans")).toEqual(["admin.action_failed:settings.plans"]);
    expect(failed("user.ban")).toEqual(["admin.action_failed:user.ban"]);
  });

  it("names a unit's issue after the error it logged, wherever it ran, not after a warning", () => {
    const notices = ["quota.pool_full", "settings.load_failed"];
    const fields = { level: "error", notices, error_notices: ["settings.load_failed"] };
    for (const unit of [
      { event: "receipt.upload", unit: "request", status_code: 200 },
      { event: "page.render", unit: "page" },
      { event: "job.attempt", unit: "job_attempt", queue: { outcome: "succeeded" } },
    ]) {
      expect(issues({ ...unit, ...fields })).toMatchObject([
        { name: "settings.load_failed", fingerprint: ["log", "settings.load_failed"] },
      ]);
    }
  });

  it("reports a dead job by kind and error, and one that lost its lease", () => {
    const attempt = { event: "job.attempt", unit: "job_attempt" };
    const queue = { kind: "receipt.extract", outcome: "dead", error_kind: "timeout" };
    expect(issues({ ...attempt, outcome: "dead", queue })).toMatchObject([
      {
        name: "job_dead:receipt.extract:timeout",
        fingerprint: ["job_dead", "receipt.extract", "timeout"],
      },
    ]);
    const lost = { kind: "receipt.extract", outcome: "lost" };
    expect(names({ ...attempt, outcome: "lost", queue: lost })).toEqual(["job.attempt"]);
    expect(names({ ...attempt, outcome: "retry", queue: { outcome: "retry" } })).toEqual([]);
  });
});

describe("createIssueLimit", () => {
  const a = { fingerprint: ["log", "a"] };
  const b = { fingerprint: ["log", "b"] };

  it("lets each issue through once per window, independently", () => {
    let now = 0;
    const { allow } = createIssueLimit(() => now);
    expect([allow(a), allow(a), allow(b)]).toEqual([true, false, true]);
    now = REPEAT_AFTER_MS - 1;
    expect(allow(a)).toBe(false);
    now = REPEAT_AFTER_MS;
    expect(allow(a)).toBe(true);
  });

  it("tries again soon after a send that failed, still not at once", () => {
    let now = 0;
    const limit = createIssueLimit(() => now);
    limit.allow(a);
    limit.failed(a.fingerprint);
    expect(limit.allow(a)).toBe(false);
    now = RETRY_AFTER_MS;
    expect([limit.allow(a), limit.allow(a)]).toEqual([true, false]);
  });
});
