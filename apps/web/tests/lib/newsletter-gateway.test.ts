import { Db, NewsletterGateway, startNewsletterOptIn } from "@receipt-ocr/core";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const provider = vi.hoisted(() => ({ sendEmail: vi.fn(), contactOptedOut: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  newsletterConfirmEmail: () => ({ subject: "s" }),
  ...provider,
}));
vi.mock("@/lib/mailer", () => ({ mailer: {} }));

/** The gateway as it is wired under these settings, read by the real `env`. */
async function gatewayWith(settings: { apiKey?: string; segmentId?: string }) {
  vi.resetModules();
  vi.stubEnv("BETTER_AUTH_SECRETS", "");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-with-enough-length-0123456789");
  vi.stubEnv("RESEND_API_KEY", settings.apiKey ?? "");
  vi.stubEnv("RESEND_NEWSLETTER_SEGMENT_ID", settings.segmentId ?? "");
  return (await import("@/lib/newsletter-gateway")).NewsletterGatewayLive;
}

const send = async (idempotencyKey?: string) => {
  const live = await gatewayWith({ apiKey: "key", segmentId: "segment" });
  return Effect.runPromise(
    Effect.flatMap(NewsletterGateway, (gateway) =>
      gateway.sendConfirmation({
        list: "product_updates",
        to: "a@b.co",
        confirmUrl: "https://app.example/c",
        unsubscribeUrl: "https://app.example/u",
        expiresInSeconds: 60,
        idempotencyKey,
      }),
    ).pipe(Effect.provide(live)),
  );
};

beforeEach(() => {
  provider.sendEmail.mockReset().mockResolvedValue({ delivered: true });
  provider.contactOptedOut.mockReset().mockResolvedValue({ ok: true, optedOut: false });
});
afterEach(() => vi.unstubAllEnvs());

describe("newsletter confirmation mail", () => {
  it("gives up after 5 seconds, and carries a key only when a job sends it", async () => {
    expect(await send()).toBe("ok");
    expect(provider.sendEmail.mock.lastCall?.[1]).toMatchObject({ to: "a@b.co", timeoutMs: 5_000 });
    expect(provider.sendEmail.mock.lastCall?.[1]).not.toHaveProperty("idempotencyKey");
    await send("job:n1");
    expect(provider.sendEmail.mock.lastCall?.[1]).toMatchObject({ idempotencyKey: "job:n1" });
  });

  it("tells a used key with other content apart from a failure worth retrying", async () => {
    const failed = { delivered: false, reason: "failed" };
    provider.sendEmail.mockResolvedValueOnce({
      ...failed,
      errorName: "invalid_idempotent_request",
    });
    expect(await send("job:n1")).toBe("conflict");
    provider.sendEmail.mockResolvedValueOnce({
      ...failed,
      errorName: "concurrent_idempotent_requests",
    });
    expect(await send("job:n1")).toBe("failed");
  });
});

describe("newsletter settings", () => {
  const optIn = async (settings: { apiKey?: string; segmentId?: string }) => {
    const live = await gatewayWith(settings);
    const db = Layer.succeed(Db, {
      client: {} as never,
      use: () => Effect.succeed({ allowed: true, retryAfterSeconds: 1 } as never),
    });
    return Effect.runPromise(
      startNewsletterOptIn("a@b.co").pipe(Effect.provide(Layer.merge(live, db))),
    );
  };

  it("sends nothing when the segment is missing but the mail key is present", async () => {
    // What the lookup answers without a segment.
    provider.contactOptedOut.mockResolvedValue({ ok: false, reason: "not_configured" });
    expect(await optIn({ apiKey: "key" })).toBe("not_configured");
    expect(provider.sendEmail).not.toHaveBeenCalled();
  });

  it("still hands the mail over to be logged when there is no mail provider at all", async () => {
    provider.contactOptedOut.mockResolvedValue({ ok: false, reason: "not_configured" });
    provider.sendEmail.mockResolvedValue({ delivered: false, reason: "not_configured" });
    expect(await optIn({ segmentId: "segment" })).toBe("not_configured");
    expect(provider.sendEmail).toHaveBeenCalledOnce();
  });
});
