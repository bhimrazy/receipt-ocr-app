import { Effect, Exit, Layer } from "effect";
import { describe, expect, it } from "vitest";
import { DbError } from "../../../src/errors";
import type { Job } from "../../../src/jobs/definition";
import { maintenancePurge, PURGE_BATCH } from "../../../src/jobs/kinds/maintenance-purge";
import { Db } from "../../../src/services";
import { withWideEvent } from "../../../src/telemetry/current";
import type { WideEvent } from "../../../src/telemetry/schema";

const TABLES = [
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
];

type Answer = number | "timeout";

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
      return next === "timeout"
        ? Effect.fail(new DbError({ message: "canceling statement due to statement timeout" }))
        : Effect.succeed(next);
    }) as never,
  });
  return { layer, calls: () => calls };
};

const run = async (answers: Answer[]) => {
  const db = fakeDb(answers);
  const wide: WideEvent = { event: "job.attempt" };
  const exit = await Effect.runPromiseExit(
    maintenancePurge
      .run({}, { job: { id: "j" } as Job, attempt: 1, worker: "w" })
      .pipe(withWideEvent(wide), Effect.provide(db.layer)),
  );
  return { exit, wide, calls: db.calls() };
};

/** One short batch per table, then the sweep: `byTable` overrides a table's batches. */
const script = (byTable: Record<string, Answer[]> = {}) =>
  TABLES.flatMap((table) => byTable[table] ?? [1]);

describe("maintenance.purge", () => {
  it("purges every table and reports each one's count", async () => {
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
    // Every table ran and the orphan sweep was still queued.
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

  it("runs a table's batches until one comes back short", async () => {
    const { exit, wide, calls } = await run(
      script({ verifications: [PURGE_BATCH, PURGE_BATCH, 3] }),
    );
    expect(Exit.isSuccess(exit)).toBe(true);
    expect(wide.counts).toMatchObject({ verifications: 2 * PURGE_BATCH + 3 });
    expect(calls).toBe(TABLES.length + 3);
  });
});
