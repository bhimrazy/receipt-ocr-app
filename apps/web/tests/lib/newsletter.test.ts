import { beforeEach, describe, expect, it, vi } from "vitest";

const sendEmail = vi.hoisted(() => vi.fn());

vi.mock("@receipt-ocr/core", async () => {
  const { Context, Effect } = await import("effect");
  const NewsletterGateway = Context.GenericTag<{
    sendConfirmation: (input: object) => import("effect").Effect.Effect<string>;
  }>("gateway");
  return {
    NewsletterGateway,
    // Stands in for the service: sends through whichever gateway it is given.
    startNewsletterOptIn: (to: string) =>
      Effect.flatMap(NewsletterGateway, (gateway) =>
        gateway.sendConfirmation({ list: "product_updates", to }),
      ),
    requestNewsletterSubscription: () => Effect.die("only for the public form"),
  };
});
vi.mock("@receipt-ocr/email", () => ({
  newsletterConfirmEmail: () => ({ subject: "s" }),
  onDeviceConfirmEmail: () => ({ subject: "s" }),
  sendEmail,
}));
vi.mock("@/lib/env", () => ({
  emailContext: { appUrl: "https://app.example" },
  emailEnv: {},
  newsletterEnabled: true,
  newsletterEnv: {},
  newsletterSecrets: () => ["secret"],
}));
vi.mock("@/lib/mailer", () => ({ mailer: {} }));
vi.mock("@/lib/runtime", async () => {
  const { Effect } = await import("effect");
  return { runtime: { runPromise: Effect.runPromise } };
});
const logger = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/log", () => ({ logger, errorFields: () => ({}) }));

const { requestProductUpdates } = await import("@/lib/newsletter");

beforeEach(() => vi.clearAllMocks());

describe("requestProductUpdates", () => {
  it("starts the opt-in without the public form's minimum time, and limits the send", async () => {
    sendEmail.mockResolvedValue({ delivered: true });
    await requestProductUpdates("a@b.co");
    expect(sendEmail.mock.lastCall?.[1]).toMatchObject({ to: "a@b.co", timeoutMs: 5_000 });
    expect(logger.error).not.toHaveBeenCalled();
  });
});
