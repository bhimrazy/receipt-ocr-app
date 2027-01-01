import { ConfigProvider, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DbError } from "../src/errors";
import { checkReadiness } from "../src/health";
import { Db } from "../src/services";

const probeBucket = vi.hoisted(() => vi.fn());
vi.mock("@receipt-ocr/storage", () => ({ probeBucket }));

const dbWith = (use: () => Effect.Effect<unknown, DbError>) =>
  Layer.succeed(Db, { client: {} as never, use: use as never });

const noStorage = ConfigProvider.fromEnvRecord({});
const withStorage = ConfigProvider.fromEnvRecord({
  S3_BUCKET: "receipts",
  S3_ACCESS_KEY_ID: "id",
  S3_SECRET_ACCESS_KEY: "secret",
});

/** Runs the check on the test clock, moving it past the timeout. */
const run = (db: Layer.Layer<Db>, config = noStorage) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(checkReadiness);
      yield* TestClock.adjust("3 seconds");
      return yield* Fiber.join(fiber);
    }).pipe(
      Effect.provide(db),
      Effect.provideService(ConfigProvider.ConfigProvider, config),
      Effect.provide(TestClock.layer()),
    ),
  );

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("checkReadiness", () => {
  it("is ok when the database answers and storage is not configured", async () => {
    expect(await run(dbWith(() => Effect.succeed([])))).toEqual({
      ok: true,
      checks: { database: "ok", storage: "not_configured", queue: "ok" },
    });
  });

  it("is down when the query fails, with no error text in the result", async () => {
    const result = await run(
      dbWith(() => Effect.fail(new DbError({ message: "password authentication failed" }))),
    );
    expect(result).toEqual({
      ok: false,
      checks: { database: "down", storage: "not_configured", queue: "down" },
    });
    expect(JSON.stringify(result)).not.toContain("password");
  });

  it("is down when the database hangs past the timeout", async () => {
    const result = await run(dbWith(() => Effect.never));
    expect(result.checks.database).toBe("down");
  });

  it("checks storage when configured", async () => {
    probeBucket.mockResolvedValueOnce(undefined);
    expect(
      (
        await run(
          dbWith(() => Effect.succeed([])),
          withStorage,
        )
      ).checks.storage,
    ).toBe("ok");
    probeBucket.mockRejectedValueOnce(new Error("AccessDenied"));
    const down = await run(
      dbWith(() => Effect.succeed([])),
      withStorage,
    );
    expect(down).toEqual({ ok: false, checks: { database: "ok", storage: "down", queue: "ok" } });
  });

  it("is not ready when only the queue is stalled, and says no more than down", async () => {
    // Both database reads get this row: the timeouts are set, the drain has stopped.
    const row = { statement: "10s", idle: "15s", stalled: true };
    const db = { execute: async () => ({ rows: [row] }) };
    const stalled = Layer.succeed(Db, {
      client: {} as never,
      use: (query) => Effect.promise(() => query(db as never)),
    });
    expect(await run(stalled)).toEqual({
      ok: false,
      checks: { database: "ok", storage: "not_configured", queue: "down" },
    });
  });

  it("says nothing about role timeouts on a local or CI run of the production build", async () => {
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const row = { statement: "0", idle: "0", stalled: false };
    const db = { execute: async () => ({ rows: [row] }) };
    const layer = Layer.succeed(Db, {
      client: {} as never,
      use: (query) => Effect.promise(() => query(db as never)),
    });
    expect((await run(layer)).ok).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });

  it("logs missing role timeouts once per process, with no query of its own", async () => {
    // A self-hosted deployment: no VERCEL_ENV.
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BETTER_AUTH_URL", "https://receipts.example.com");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const execute = vi.fn(async () => ({ rows: [{ statement: "0", idle: "0", stalled: false }] }));
    const db = Layer.succeed(Db, {
      client: {} as never,
      use: (query) => Effect.promise(() => query({ execute } as never)),
    });
    expect((await run(db)).ok).toBe(true);
    await run(db);
    const lines = error.mock.calls.map(([line]) => JSON.parse(String(line)).event);
    expect(lines).toEqual(["db.timeouts_missing"]);
    // Per check: the database probe and the queue read.
    expect(execute).toHaveBeenCalledTimes(4);
  });
});
