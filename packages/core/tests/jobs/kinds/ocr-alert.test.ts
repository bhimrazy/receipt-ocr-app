import { Effect, Exit, Layer } from "effect";
import { describe, expect, it } from "vitest";
import type { JobContext } from "../../../src/jobs/definition";
import { ocrAlert, type OcrAlertPayload } from "../../../src/jobs/kinds/ocr-alert";
import { SupportNotifyMailer } from "../../../src/jobs/kinds/support-notify";
import { JOB_REGISTRY } from "../../../src/jobs/registry";

const payload: OcrAlertPayload = {
  model: "anthropic:claude-haiku-5-5",
  failureKind: "not-configured",
  scans: 14,
  since: "2026-12-03T09:12:00.000Z",
};
type Outcome = "delivered" | "not_configured" | "failed" | "rejected";

function runWith(outcome: Outcome) {
  const sent: unknown[] = [];
  const mailer = Layer.succeed(SupportNotifyMailer, {
    send: () => Effect.die("not a support message"),
    sendOcrAlert: (notice) => Effect.sync(() => (sent.push(notice), outcome)),
  });
  const attempt = () =>
    Effect.runPromiseExit(
      ocrAlert
        .run(payload, { job: { id: "job-1" } } as JobContext)
        .pipe(Effect.provide(mailer)) as Effect.Effect<unknown, unknown>,
    );
  return { sent, attempt };
}

describe("email.ocr-alert", () => {
  it("is a registered job kind", () => {
    expect(JOB_REGISTRY["email.ocr-alert"]).toBe(ocrAlert);
  });

  it("retries a failed send with the same content and job id, so the provider sends one mail", async () => {
    const { sent, attempt } = runWith("failed");
    for (let i = 0; i < 2; i++) {
      const exit = await attempt();
      expect(JSON.stringify(exit)).toContain("RetryableJobError");
    }
    expect(sent).toEqual([
      { ...payload, jobId: "job-1" },
      { ...payload, jobId: "job-1" },
    ]);
  });

  it("doesn't retry a notice that can't be rendered, and succeeds without a mailer", async () => {
    expect(JSON.stringify(await runWith("rejected").attempt())).toContain("NonRetryableJobError");
    expect(Exit.isSuccess(await runWith("not_configured").attempt())).toBe(true);
  });
});
