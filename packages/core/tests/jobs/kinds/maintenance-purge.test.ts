import { Effect, Exit, Layer } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { DbError } from "../../../src/errors";
import type { Job } from "../../../src/jobs/definition";
import {
  maintenancePurge,
  PURGE_BATCH,
  PURGE_BUDGET_MS,
} from "../../../src/jobs/kinds/maintenance-purge";
import { Db } from "../../../src/services";
import { withWideEvent } from "../../../src/telemetry/current";
import type { WideEvent } from "../../../src/telemetry/schema";

const TABLES = [
  "originals",
  "support_messages",
  "step_up_codes",
  "jobs_succeeded",
  "jobs_failed",
  "sessions",
  "step_up_events",
  "invitations",
  "verifications",
  "admin_audit_log",
  "rate_limits",
  "provider_tokens",
  "allowance_keys",
];
const LAST_ATTEMPT = 5;

/** Rows deleted, a failed batch, or rows deleted after `ms` of (test clock) time. */
type Answer = number | "timeout" | { rows: number; ms: number };

/**
 * A Db whose `use` calls answer in order: one answer per purge batch, then the orphan-sweep queue.
 * Extra calls answer 0, so a table with no scripted batches deletes nothing.
 */
const fakeDb = (answers: Answer[]) => {
  const queue = [...answers];
  let calls = 0;
  const layer = Layer.succeed(Db, {
    client: {} as never,
    use: (() => {
      calls++;
      const next = queue.shift() ?? 0;
      if (next === "timeout") {
        return Effect.fail(
          new DbError({ message: "canceling statement due to statement timeout" }),
        );
      }
      if (typeof next === "number") return Effect.succeed(next);
      return Effect.as(TestClock.adjust(next.ms), next.rows);
    }) as never,
  });
  return { layer, calls: () => calls };
};

const run = async (answers: Answer[], attempt = 1) => {
  const db = fakeDb(answers);
  const wide: WideEvent = { event: "job.attempt" };
  const exit = await Effect.runPromiseExit(
    maintenancePurge
      .run({}, { job: { id: "j", maxAttempts: LAST_ATTEMPT } as Job, attempt, worker: "w" })
      .pipe(withWideEvent(wide), Effect.provide(db.layer), Effect.provide(TestClock.layer())),
  );
  return { exit, wide, calls: db.calls() };
};

/** One short batch per table, then the sweep: `byTable` overrides a table's batches. */
const script = (byTable: Record<string, Answer[]> = {}) =>
  TABLES.flatMap((table) => byTable[table] ?? [1]);

describe("maintenance.purge", () => {
  it("purges every table, reports each one's count and queues the orphan sweep", async () => {
    const { exit, wide, calls } = await run(script());
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(wide.counts).toEqual(Object.fromEntries(TABLES.map((t) => [t, 1])));
    expect(wide.count).toBe(TABLES.length);
    expect(wide.failed_tables).toBeUndefined();
    expect(calls).toBe(TABLES.length + 1);
  });

  it("keeps going past a table that fails, then fails the run so it retries", async () => {
    const { exit, wide, calls } = await run(script({ sessions: ["timeout"] }));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("RetryableJobError");
    expect(wide.failed_tables).toEqual(["sessions"]);
    expect(wide.counts).toMatchObject({ sessions: 0, step_up_events: 1, provider_tokens: 1 });
    expect(wide.error).toMatchObject({ type: "DbError" });
    // Every table ran; the sweep waits for an attempt that succeeds.
    expect(calls).toBe(TABLES.length);
  });

  it("queues the orphan sweep on the last attempt even when it fails", async () => {
    const { exit, calls } = await run(script({ sessions: ["timeout"] }), LAST_ATTEMPT);
    expect(Exit.isFailure(exit)).toBe(true);
    expect(calls).toBe(TABLES.length + 1);
  });

  it("counts the batches a table finished before one failed, and names every failed table", async () => {
    const { exit, wide } = await run(
      script({ sessions: [PURGE_BATCH, "timeout"], provider_tokens: ["timeout"] }),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(wide.failed_tables).toEqual(["sessions", "provider_tokens"]);
    expect(wide.counts).toMatchObject({ sessions: PURGE_BATCH, provider_tokens: 0 });
  });

  it("stops after two tables fail in a row, as when the database is down", async () => {
    const { exit, wide, calls } = await run(
      script({ sessions: ["timeout"], step_up_events: ["timeout"] }),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(wide.failed_tables).toEqual(["sessions", "step_up_events"]);
    expect(Object.keys(wide.counts ?? {})).toEqual(TABLES.slice(0, 7));
    // Five tables, the two failures, and nothing after them.
    expect(calls).toBe(7);
  });

  it("starts no batch once the time budget is spent, and still succeeds with what it did", async () => {
    const { exit, wide, calls } = await run(
      script({
        jobs_succeeded: [
          { rows: PURGE_BATCH, ms: PURGE_BUDGET_MS / 2 },
          { rows: 2, ms: 1 },
        ],
        sessions: [{ rows: PURGE_BATCH, ms: PURGE_BUDGET_MS / 2 }],
      }),
    );
    expect(Exit.isSuccess(exit)).toBe(true);
    // The budget ran out during sessions' first batch: a full batch, but no second one and no later table.
    expect(wide.counts).toEqual({
      originals: 1,
      support_messages: 1,
      step_up_codes: 1,
      jobs_succeeded: PURGE_BATCH + 2,
      jobs_failed: 1,
      sessions: PURGE_BATCH,
    });
    // Seven batches over the first six tables, then the sweep.
    expect(calls).toBe(7 + 1);
  });

  it("runs a table's batches until one comes back short", async () => {
    const { exit, wide, calls } = await run(
      script({ verifications: [PURGE_BATCH, PURGE_BATCH, 3] }),
    );
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(wide.counts).toMatchObject({ verifications: 2 * PURGE_BATCH + 3 });
    expect(calls).toBe(TABLES.length + 3);
  });
});
