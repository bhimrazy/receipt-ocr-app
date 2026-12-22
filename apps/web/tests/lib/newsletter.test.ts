import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enqueue: vi.fn(),
  runPromise: vi.fn(),
  sendEmail: vi.fn(),
  contactOptedOut: vi.fn(),
  env: { newsletterEnabled: true },
  logger: { info: vi.fn(), error: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@receipt-ocr/core", async () => ({
  NewsletterGateway: (await import("effect")).Context.GenericTag("gateway"),
  enqueueNewsletterOptIn: (email: string) => mocks.enqueue(email),
}));
vi.mock("@receipt-ocr/email", () => ({
  contactOptedOut: mocks.contactOptedOut,
  newsletterConfirmEmail: () => ({ subject: "s" }),
  onDeviceConfirmEmail: () => ({ subject: "s" }),
  sendEmail: mocks.sendEmail,
}));
vi.mock("@/lib/env", () => ({
  get newsletterEnabled() {
    return mocks.env.newsletterEnabled;
  },
}));
vi.mock("@/lib/runtime", () => ({ runtime: { runPromise: mocks.runPromise } }));
vi.mock("@/lib/log", () => ({
  logger: mocks.logger,
  errorFields: (error: Error) => ({ type: error.name }),
}));

const { requestProductUpdates } = await import("@/lib/newsletter");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.env.newsletterEnabled = true;
});

describe("requestProductUpdates", () => {
  it("only queues the opt-in: the email provider isn't called during sign-up", async () => {
    mocks.enqueue.mockReturnValue("effect");
    mocks.runPromise.mockResolvedValue(true);
    await requestProductUpdates("a@b.co");
    expect(mocks.enqueue).toHaveBeenCalledWith("a@b.co");
    expect(mocks.runPromise.mock.calls).toEqual([["effect"]]);
    expect(mocks.contactOptedOut).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("logs a queueing failure without the address, and never fails the sign-up", async () => {
    mocks.runPromise.mockRejectedValue(new Error("a@b.co"));
    await expect(requestProductUpdates("a@b.co")).resolves.toBeUndefined();
    expect(mocks.logger.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(mocks.logger.error.mock.calls)).not.toContain("a@b.co");
  });

  it("queues nothing while the newsletter is off", async () => {
    mocks.env.newsletterEnabled = false;
    await requestProductUpdates("a@b.co");
    expect(mocks.runPromise).not.toHaveBeenCalled();
  });
});
