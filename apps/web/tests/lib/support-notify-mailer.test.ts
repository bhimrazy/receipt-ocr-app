import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  isProduction: false,
  supportEmail: "help@example.com" as string | undefined,
}));
const sendEmail = vi.fn();
vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail,
}));
vi.mock("@/lib/mailer", () => ({ mailer: {} }));
vi.mock("@/lib/env", () => ({
  emailContext: { appUrl: "https://app.test", supportEmail: "help@example.com" },
  get isProduction() {
    return env.isProduction;
  },
  get supportEmail() {
    return env.supportEmail;
  },
}));

const { SupportNotifyMailer } = await import("@receipt-ocr/core");
const { SupportNotifyMailerLive } = await import("@/lib/support-notify-mailer");

const notice = {
  name: "Ada",
  email: "me@example.com",
  kind: "question" as const,
  messageId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  jobId: "job-1",
};
const send = () =>
  Effect.runPromise(
    Effect.flatMap(SupportNotifyMailer, (m) => m.send(notice)).pipe(
      Effect.provide(SupportNotifyMailerLive),
    ),
  );

beforeEach(() => {
  sendEmail.mockReset();
  env.isProduction = false;
  env.supportEmail = "help@example.com";
});

describe("SupportNotifyMailerLive", () => {
  it("mails SUPPORT_EMAIL with the sender as reply-to", async () => {
    sendEmail.mockResolvedValue({ delivered: true });
    expect(await send()).toBe("delivered");
    expect(sendEmail.mock.calls[0][1]).toMatchObject({
      to: "help@example.com",
      replyTo: "me@example.com",
      idempotencyKey: "job:job-1",
    });
    expect(JSON.stringify(sendEmail.mock.calls[0][1])).toContain("/admin/support");
  });

  it("mails SUPPORT_EMAIL the failing model, with what to check and a link", async () => {
    sendEmail.mockResolvedValue({ delivered: true });
    const outcome = await Effect.runPromise(
      Effect.flatMap(SupportNotifyMailer, (m) =>
        m.sendOcrAlert({
          model: "anthropic:claude-haiku-5-5",
          failureKind: "not-configured",
          scans: 14,
          since: "2026-12-03T09:12:00.000Z",
          jobId: "job-2",
        }),
      ).pipe(Effect.provide(SupportNotifyMailerLive)),
    );
    expect(outcome).toBe("delivered");
    const mail = sendEmail.mock.calls[0]![1];
    expect(mail).toMatchObject({ to: "help@example.com", idempotencyKey: "job:job-2" });
    expect(mail.text).toContain(
      "Claude Haiku 5.5 is first in the OCR model list. It failed on 14 scans since 3 Dec 2026, 09:12 UTC and read none.",
    );
    expect(mail.text).toContain("Not configured (the provider refused the calls)");
    expect(mail.text).toContain("the API key, the credit balance and the key's access");
    expect(mail.text).toContain("https://app.test/admin/operations");
  });

  it("reports a send error as failed, so the job retries", async () => {
    sendEmail.mockResolvedValue({ delivered: false, reason: "failed" });
    expect(await send()).toBe("failed");
  });

  it("fails in production without SUPPORT_EMAIL, so the job ends dead and visible", async () => {
    env.isProduction = true;
    env.supportEmail = undefined;
    expect(await send()).toBe("failed");
    env.isProduction = false;
    expect(await send()).toBe("not_configured");
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
