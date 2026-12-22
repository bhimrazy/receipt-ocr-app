import { Db, NewsletterGateway } from "@receipt-ocr/core";
import { jobs } from "@receipt-ocr/db";
import { Effect, Layer } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  provider: vi.fn(),
  database: { down: false, inserted: [] as { table: unknown; row: unknown }[] },
  env: { newsletterEnabled: true },
  logger: { info: vi.fn(), error: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  get newsletterEnabled() {
    return mocks.env.newsletterEnabled;
  },
}));
vi.mock("@/lib/newsletter-gateway", () => ({ NewsletterGatewayLive: {} }));
vi.mock("@/lib/log", () => ({
  logger: mocks.logger,
  errorFields: (error: Error) => ({ type: error.name }),
}));
// Like the real runtime: it can reach the database and the email provider.
vi.mock("@/lib/runtime", () => {
  const call = (name: string) => () => Effect.sync(() => (mocks.provider(name), "ok" as const));
  const db = {
    select: () => db,
    from: () => db,
    where: () => db,
    limit: async () => [{ id: "u1", email: "a@b.co" }],
    insert: (table: unknown) => ({
      values: (row: unknown) => {
        mocks.database.inserted.push({ table, row });
        const returning = async () => [{ id: "j1", count: 1 }];
        return {
          onConflictDoNothing: () => ({ returning }),
          onConflictDoUpdate: () => ({ returning }),
        };
      },
    }),
  };
  const services = Layer.merge(
    Layer.succeed(Db, {
      client: {} as never,
      use: (query) =>
        Effect.promise(async () => {
          if (mocks.database.down) throw new Error("a@b.co");
          return query(db as never);
        }),
    }),
    Layer.succeed(NewsletterGateway, {
      secrets: ["test-secret-with-enough-length-0123456789"],
      appUrl: "https://app.example",
      enabled: () => true,
      sendConfirmation: call("send"),
      checkOptOut: call("lookup"),
      subscribe: call("subscribe"),
      unsubscribe: call("unsubscribe"),
    }),
  );
  return {
    runtime: {
      runPromise: (effect: Effect.Effect<unknown, unknown, Db | NewsletterGateway>) =>
        Effect.runPromise(effect.pipe(Effect.provide(services))),
    },
  };
});

const { requestProductUpdates } = await import("@/lib/newsletter");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.database.down = false;
  mocks.database.inserted = [];
  mocks.env.newsletterEnabled = true;
});

describe("requestProductUpdates", () => {
  it("only writes a job: the email provider isn't called during sign-up", async () => {
    await requestProductUpdates("a@b.co");
    expect(mocks.database.inserted).toEqual([
      { table: jobs, row: expect.objectContaining({ payload: { userId: "u1" } }) },
    ]);
    expect(mocks.provider).not.toHaveBeenCalled();
    expect(mocks.logger.error).not.toHaveBeenCalled();
  });

  it("logs a queueing failure without the address, and never fails the sign-up", async () => {
    mocks.database.down = true;
    await expect(requestProductUpdates("a@b.co")).resolves.toBeUndefined();
    expect(mocks.logger.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(mocks.logger.error.mock.calls)).not.toContain("a@b.co");
  });

  it("queues nothing while the newsletter is off", async () => {
    mocks.env.newsletterEnabled = false;
    await requestProductUpdates("a@b.co");
    expect(mocks.database.inserted).toEqual([]);
  });
});
