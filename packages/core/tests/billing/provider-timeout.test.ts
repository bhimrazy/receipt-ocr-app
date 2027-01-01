import { Cause, Effect, Exit, Fiber, Layer, Option, TestClock, TestContext } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { Billing } from "../../src/billing/service";
import { Db } from "../../src/services";
import { Settings } from "../../src/settings";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("aborts a provider call past its time limit, before the caller hears of it", async () => {
  vi.stubEnv("PADDLE_ENV", "sandbox");
  vi.stubEnv("PADDLE_API_KEY", "test_key");
  vi.stubEnv("NEXT_PUBLIC_PADDLE_CLIENT_TOKEN", "test_token");
  vi.stubEnv("PADDLE_WEBHOOK_SECRET", "test_secret");
  vi.stubEnv("PADDLE_PRICE_PRO_MONTHLY", "pri_month");
  vi.stubEnv("PADDLE_PRICE_PRO_YEARLY", "pri_year");
  const log: string[] = [];
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    log.push("request");
    return new Promise(() => init.signal!.addEventListener("abort", () => log.push("abort")));
  });
  const unused = Layer.mergeAll(
    Layer.succeed(Db, {} as Db["Type"]),
    Layer.succeed(Settings, {} as Settings["Type"]),
  );
  const exit = await Effect.runPromise(
    Effect.gen(function* () {
      const billing = yield* Billing;
      const fiber = yield* Effect.fork(
        billing
          .cancelNow("sub_1")
          .pipe(Effect.tapError(() => Effect.sync(() => log.push("failed")))),
      );
      yield* TestClock.adjust("11 seconds");
      return yield* Fiber.await(fiber);
    }).pipe(
      Effect.provide(Billing.Live.pipe(Layer.provide(unused))),
      Effect.provide(TestContext.TestContext),
    ),
  );
  expect(log).toEqual(["request", "abort", "failed"]);
  expect(Exit.isFailure(exit) && Option.getOrNull(Cause.failureOption(exit.cause))).toMatchObject({
    _tag: "BillingProviderError",
    kind: "timeout",
  });
});
