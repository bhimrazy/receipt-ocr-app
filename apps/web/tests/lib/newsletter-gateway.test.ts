import { NewsletterGateway } from "@receipt-ocr/core";
import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  newsletterConfirmEmail: () => ({ subject: "s" }),
  onDeviceConfirmEmail: () => ({ subject: "s" }),
  sendEmail,
}));
vi.mock("@/lib/env", () => ({ emailContext: { appUrl: "https://app.example" } }));
vi.mock("@/lib/mailer", () => ({ mailer: {} }));

const { NewsletterGatewayLive } = await import("@/lib/newsletter-gateway");

const send = (idempotencyKey?: string) =>
  Effect.runPromise(
    Effect.flatMap(NewsletterGateway, (gateway) =>
      gateway.sendConfirmation({
        list: "product_updates",
        to: "a@b.co",
        confirmUrl: "https://app.example/c",
        unsubscribeUrl: "https://app.example/u",
        expiresInSeconds: 60,
        idempotencyKey,
      }),
    ).pipe(Effect.provide(NewsletterGatewayLive)),
  );

beforeEach(() => sendEmail.mockReset());

describe("newsletter confirmation mail", () => {
  it("gives up after 5 seconds, and carries a key only when a job sends it", async () => {
    sendEmail.mockResolvedValue({ delivered: true });
    expect(await send()).toBe("ok");
    expect(sendEmail.mock.lastCall?.[1]).toMatchObject({ to: "a@b.co", timeoutMs: 5_000 });
    expect(sendEmail.mock.lastCall?.[1]).not.toHaveProperty("idempotencyKey");
    await send("job:n1");
    expect(sendEmail.mock.lastCall?.[1]).toMatchObject({ idempotencyKey: "job:n1" });
  });

  it("tells a used key with other content apart from a failure worth retrying", async () => {
    const failed = { delivered: false, reason: "failed" };
    sendEmail.mockResolvedValueOnce({ ...failed, errorName: "invalid_idempotent_request" });
    expect(await send("job:n1")).toBe("conflict");
    sendEmail.mockResolvedValueOnce({ ...failed, errorName: "concurrent_idempotent_requests" });
    expect(await send("job:n1")).toBe("failed");
  });
});
