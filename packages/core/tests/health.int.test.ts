/**
 * Readiness against real Postgres: when the drain counts as stopped, and the role's timeouts.
 * Skipped unless INTEGRATION=1. Each case empties the queue inside a transaction and rolls it
 * back, so other suites' jobs neither matter nor change.
 */
import { createDb, jobControls, jobs, sql } from "@receipt-ocr/db";
import { ConfigProvider, Effect, Layer } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkReadiness } from "../src/health";
import { DRAIN_STALLED_AFTER_MS, tickScope } from "../src/jobs/live";
import { Db } from "../src/services";

const enabled = process.env.INTEGRATION === "1";
const MINUTE = 60_000;
const PAST = DRAIN_STALLED_AFTER_MS + MINUTE;
const ago = (ms: number) => new Date(Date.now() - ms);

const client = enabled ? createDb(process.env.DATABASE_URL!) : (undefined as never);
type Tx = Parameters<Parameters<typeof client.transaction>[0]>[0];

const ROLLBACK = new Error("rollback");
const inEmptyQueue = (body: (tx: Tx) => Promise<void>) =>
  client
    .transaction(async (tx) => {
      await tx.delete(jobs);
      await tx.delete(jobControls);
      await body(tx);
      throw ROLLBACK;
    })
    .catch((error: unknown) => {
      if (error !== ROLLBACK) throw error;
    });

const readiness = (tx: Tx) =>
  Effect.runPromise(
    checkReadiness.pipe(
      Effect.provide(
        Layer.succeed(Db, {
          client,
          use: (query) => Effect.promise(() => query(tx as never)),
        }),
      ),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord({})),
    ),
  );

const job = (over: Partial<typeof jobs.$inferInsert> = {}) => ({
  kind: "maintenance.purge",
  payload: {},
  maxAttempts: 3,
  runAt: ago(PAST),
  ...over,
});
const tick = (ms: number) => ({ scope: tickScope("maintenance.purge"), updatedAt: ago(ms) });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe.skipIf(!enabled)("readiness queue check", () => {
  const queueOf = async (setUp: (tx: Tx) => Promise<unknown>) => {
    let status = "";
    vi.spyOn(console, "error").mockImplementation(() => {});
    await inEmptyQueue(async (tx) => {
      await setUp(tx);
      status = (await readiness(tx)).checks.queue;
    });
    return status;
  };

  it("is down when due work waited past the limit and nothing ticked", async () => {
    expect(await queueOf((tx) => tx.insert(jobs).values(job()))).toBe("down");
    const tickedLongAgo = async (tx: Tx) => {
      await tx.insert(jobs).values(job());
      await tx.insert(jobControls).values(tick(PAST));
    };
    expect(await queueOf(tickedLongAgo)).toBe("down");
  });

  it("is down when a running job's lease ran out and nobody reaped it", async () => {
    const abandoned = job({ state: "running", lockedBy: "w", lockedUntil: ago(PAST) });
    expect(await queueOf((tx) => tx.insert(jobs).values(abandoned))).toBe("down");
  });

  it("is ok when idle, however long ago the last tick was", async () => {
    expect(await queueOf(async () => {})).toBe("ok");
    const finished = job({ state: "succeeded", finishedAt: ago(PAST) });
    const idle = async (tx: Tx) => {
      await tx.insert(jobs).values(finished);
      await tx.insert(jobControls).values(tick(PAST));
    };
    expect(await queueOf(idle)).toBe("ok");
  });

  it("is ok for a backlog, a deploy's waiting jobs or an unserved kind while the drain ticks", async () => {
    const backlog = async (tx: Tx) => {
      await tx.insert(jobs).values([job(), job({ kind: "not.served", runAt: ago(PAST * 10) })]);
      await tx.insert(jobControls).values(tick(2 * 5 * MINUTE));
    };
    expect(await queueOf(backlog)).toBe("ok");
  });

  it("is ok for jobs in backoff and ones due for less than the limit", async () => {
    const waiting = [
      job({ attempts: 1, runAt: new Date(Date.now() + 10 * MINUTE) }),
      job({ runAt: ago(DRAIN_STALLED_AFTER_MS - MINUTE) }),
    ];
    expect(await queueOf((tx) => tx.insert(jobs).values(waiting))).toBe("ok");
  });

  it("ignores paused work, but not a pause that ended or one on another kind", async () => {
    const paused = (control: typeof jobControls.$inferInsert) => async (tx: Tx) => {
      await tx.insert(jobs).values(job());
      await tx.insert(jobControls).values(control);
    };
    expect(await queueOf(paused({ scope: "queue", paused: true }))).toBe("ok");
    expect(await queueOf(paused({ scope: "kind:maintenance.purge", paused: true }))).toBe("ok");
    expect(await queueOf(paused({ scope: "kind:email.welcome", paused: true }))).toBe("down");
    expect(await queueOf(paused({ scope: "queue", paused: true, until: ago(MINUTE) }))).toBe(
      "down",
    );
  });
});

describe.skipIf(!enabled)("readiness timeout check", () => {
  it("logs an unset role timeout by name, and nothing when both are set", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const checkWith = (statement: string, idle: string) =>
      inEmptyQueue(async (tx) => {
        await tx.execute(sql.raw(`set local statement_timeout = '${statement}'`));
        await tx.execute(sql.raw(`set local idle_in_transaction_session_timeout = '${idle}'`));
        vi.resetModules();
        const fresh = await import("../src/health");
        const { Db: FreshDb } = await import("../src/services");
        await Effect.runPromise(
          fresh.checkReadiness.pipe(
            Effect.provideService(FreshDb, {
              client,
              use: (query) => Effect.promise(() => query(tx as never)),
            }),
            Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord({})),
          ),
        );
      });

    await checkWith("10s", "15s");
    expect(error).not.toHaveBeenCalled();
    await checkWith("0", "15s");
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(error.mock.calls[0]![0]))).toMatchObject({
      event: "db.timeouts_missing",
      level: "error",
      checks: { statement_timeout: false, idle_in_transaction_session_timeout: true },
    });
  });
});
