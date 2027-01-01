import { createTransport, flush } from "@sentry/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DbError } from "@receipt-ocr/core";
import { createDb, receiptItems } from "@receipt-ocr/db";
import { errorFields, flushEventSinks, logger } from "@receipt-ocr/core/telemetry";
import { reportError, setErrorReporter } from "@/lib/telemetry/errors";
import { REPEAT_AFTER_MS, RETRY_AFTER_MS } from "@/lib/telemetry/sentry-log-issues";
import { framesOf, startSentryServer, syntheticError } from "@/lib/telemetry/sentry-server";

vi.mock("server-only", () => ({}));

const DSN = "https://0123456789abcdef0123456789abcdef@o1.ingest.us.sentry.io/2";
const envelopes: string[] = [];
let offline = false;
let statusCode = 200;

/** An AI SDK failure as it really arrives: the receipt in the message, the cause chain and `.text`. */
function providerFailure() {
  const validation = new Error(
    'Type validation failed: Value: {"merchant":"Dr Smith Clinic","total":9.5}',
  );
  validation.name = "AI_TypeValidationError";
  const error = new Error("No object generated: response did not match schema.", {
    cause: validation,
  });
  error.name = "AI_NoObjectGeneratedError";
  Object.assign(error, { text: '{"merchant":"Dr Smith Clinic"}' });
  return error;
}

beforeAll(async () => {
  startSentryServer(
    DSN,
    { VERCEL_GIT_COMMIT_SHA: "9bd27c4aaaa", VERCEL_ENV: "production" },
    (options) =>
      createTransport(options, async (request) => {
        if (offline) throw new Error("ECONNREFUSED");
        envelopes.push(
          typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body),
        );
        return { statusCode };
      }),
  );
});

afterAll(() => setErrorReporter(undefined));

beforeEach(() => {
  envelopes.length = 0;
  offline = false;
  statusCode = 200;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Sentry on the server", () => {
  it("sends a stand-in error: our fields and the frames, never the message or causes (security plan B1)", async () => {
    const error = providerFailure();
    const fields = { ...errorFields(error), type: "OcrError", kind: "invalid-output" };
    reportError({
      error,
      fields,
      tags: {
        route: "/api/receipts",
        method: "POST",
        request_id: "0f8fad5b-d9cb-469f-a165-70867728950e",
        status_code: 502,
      },
    });
    await flush(2_000);
    const sent = envelopes.join("\n");
    expect(sent).toContain('"type":"OcrError"');
    expect(sent).toContain('"value":"invalid-output"');
    expect(sent).toContain('"release":"9bd27c4"');
    expect(sent).toContain('"route":"/api/receipts"');
    for (const leak of [
      "Dr Smith",
      // The key with the value: a bare "9.5" can turn up by chance in the event's timestamp.
      '"total":9.5',
      "Type validation",
      "AI_TypeValidationError",
      "No object generated",
    ]) {
      expect(sent).not.toContain(leak);
    }
  });

  it("keeps frames only, so a multi-line message can't ride along in the stack", () => {
    const error = new Error("line one\nparams: jane@example.com\n  not a frame");
    const frames = framesOf(error);
    expect(frames).not.toContain("jane");
    expect(frames.split("\n").every((line) => /^\s+at /.test(line))).toBe(true);
    expect(syntheticError({ error, fields: { type: "DbError", code: "23505" } }).message).toBe(
      "23505",
    );
  });

  it("keeps a failed insert's item names out, even one that reads like a frame", async () => {
    const database = createDb("postgres://u:p@127.0.0.1:1/x"); // nothing listens there
    const name = "Jane Smith\n    at Smith Clinic (secret:1:2)";
    const error = await database
      .insert(receiptItems)
      .values({ receiptId: "r1", name })
      .catch((caught: unknown) => caught);
    expect((error as Error).stack).toContain("Smith Clinic");
    for (const sent of [error, new DbError({ message: "Database request failed", cause: error })]) {
      reportError({ error: sent, fields: errorFields(sent), tags: {} });
    }
    await flush();
    expect(envelopes.length).toBeGreaterThan(0);
    expect(envelopes.join()).not.toContain("Smith");
  });

  it("sends an error event as one issue by name, with its codes and nothing it dropped", async () => {
    logger.error({
      event: "email.send_failed",
      unit: "log",
      email_kind: "welcome",
      user_id: "u_secret_1",
      error: { type: "ResendError", kind: "daily_quota_exceeded" },
      to: "jane@example.com",
      message: "Dr Smith Clinic could not be reached",
    });
    await flush(2_000);
    expect(envelopes).toHaveLength(1);
    const event = JSON.parse(envelopes[0]!.split("\n")[2]!);
    expect(event).toMatchObject({
      message: "email.send_failed",
      level: "error",
      fingerprint: ["log", "email.send_failed"],
    });
    expect(event.tags).toEqual({
      event: "email.send_failed",
      email_kind: "welcome",
      error_type: "ResendError",
      error_kind: "daily_quota_exceeded",
    });
    expect(envelopes[0]).not.toMatch(/jane|Smith|u_secret_1/);
  });

  it("sends a storm once, and the same event again hours later", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (let i = 0; i < 500; i++) logger.error({ event: "db.pool_error", unit: "log" });
    await flush(2_000);
    expect(envelopes).toHaveLength(1);
    // Nothing else was sent in between, which is when Sentry's own dedupe would drop it.
    vi.setSystemTime(Date.now() + REPEAT_AFTER_MS);
    logger.error({ event: "db.pool_error", unit: "log" });
    await flush(2_000);
    expect(envelopes).toHaveLength(2);
  });

  it("still drops an exception reported twice in a row", async () => {
    const report = { error: new Error("x"), fields: { type: "DbError", kind: "twice" } };
    reportError(report);
    reportError(report);
    await flush(2_000);
    expect(envelopes).toHaveLength(1);
  });

  it("never fails the caller when Sentry can't be reached", async () => {
    offline = true;
    expect(() => logger.error({ event: "backup.overdue", unit: "log" })).not.toThrow();
    await expect(flushEventSinks()).resolves.toBeUndefined();
  });

  it.each([
    ["Sentry was unreachable", "jobs.schedule_failed", () => (offline = true)],
    ["Sentry refused the event", "telemetry.start_failed", () => (statusCode = 500)],
  ])("sends an event again minutes later when %s", async (_why, event, breakSentry) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    breakSentry();
    logger.error({ event, unit: "log" });
    await flush(2_000);
    offline = false;
    statusCode = 200;
    envelopes.length = 0;

    logger.error({ event, unit: "log" });
    await flush(2_000);
    expect(envelopes).toHaveLength(0);

    vi.setSystemTime(Date.now() + RETRY_AFTER_MS);
    logger.error({ event, unit: "log" });
    await flush(2_000);
    expect(envelopes).toHaveLength(1);
  });
});
