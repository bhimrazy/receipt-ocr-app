/**
 * A receipt whose read times out, against real Postgres and S3 (RustFS locally). Skipped unless
 * INTEGRATION=1; see receipts.int.test.ts for the setup. The model call is the real call path
 * (`extractCall`) to the offline fixture provider, slowed by FIXTURE_LATENCY_MS; the chain names
 * Claude Haiku so the ledger prices it at Haiku's rates. Nothing reaches the network.
 */
import type { ModelId } from "@receipt-ocr/ai";
import { and, eq, jobs, ocrCalls, ocrRounds, organization, sql, user } from "@receipt-ocr/db";
import { Effect, Layer, ManagedRuntime } from "effect";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { EnvConfigLive } from "../../../src/config";
import {
  EXTRACTION_TIMED_OUT_MESSAGE,
  receiptExtract,
} from "../../../src/jobs/kinds/receipt-extract";
import { JobQueue } from "../../../src/jobs/queue";
import { tick, type JobRunRecord } from "../../../src/jobs/runner";
import { extractCall, Ocr, runChain } from "../../../src/ocr";
import { ingestUpload, purgeReceiptFiles } from "../../../src/pipeline";
import { ReceiptRepo, type ReceiptScope } from "../../../src/repository";
import { Db, Storage } from "../../../src/services";
import { Settings } from "../../../src/settings";
import { ensurePersonalWorkspace } from "../../../src/workspace";

const enabled = process.env.INTEGRATION === "1";
const tag = `timeout-${Date.now()}`;
const limits = { perMinute: 1000, perDay: 1000 };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode(tag)]);

const HAIKU: ModelId = "anthropic:claude-haiku-5-5";
/** Small budgets so the test runs in seconds; each is above the chain's 2 s minimum for a step. */
const STEP_MS = 2_000;
const DEADLINE_MS = 3_000;

/** The `timeoutMs` each model call was given, in order. */
let budgets: number[] = [];

const SlowOcr = Layer.succeed(Ocr, {
  ready: Effect.void,
  extract: (file, options) => {
    const real = extractCall(file, {});
    return runChain(
      [{ model: HAIKU, enabled: true, timeoutMs: STEP_MS }],
      (input) => {
        budgets.push(input.timeoutMs);
        return real({ ...input, model: "fixture" });
      },
      DEADLINE_MS,
      { extendFirstStep: options?.extendFirstStep === true },
    );
  },
});

const layer = Layer.mergeAll(ReceiptRepo.Live, Storage.Live, SlowOcr, JobQueue.Live).pipe(
  Layer.provideMerge(Settings.Live),
  Layer.provideMerge(Db.Live),
  Layer.provideMerge(EnvConfigLive),
);
const runtime = ManagedRuntime.make(layer);
const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof layer>>) =>
  runtime.runPromise(effect);
const db = <A>(f: (d: Parameters<Parameters<typeof Db.Service.use>[0]>[0]) => Promise<A>) =>
  run(Effect.flatMap(Db, ({ use }) => use(f)));

const registry = { [receiptExtract.kind]: receiptExtract };

async function createUser(name: string): Promise<ReceiptScope> {
  const id = `${tag}-${name}`;
  await db((d) =>
    d.insert(user).values({ id, name, email: `${id}@example.com`, emailVerified: true }),
  );
  const organizationId = await run(
    ensurePersonalWorkspace({ id, name, email: `${id}@example.com` }),
  );
  if (!organizationId) throw new Error("no workspace");
  return { userId: id, organizationId, role: "owner" };
}

/** Runs the job attempt by attempt, making it due before each tick instead of waiting out backoff. */
async function runToEnd(jobId: string) {
  const runs: JobRunRecord[] = [];
  for (let i = 0; i < 6; i++) {
    const [job] = await db((d) =>
      d.select({ state: jobs.state }).from(jobs).where(eq(jobs.id, jobId)),
    );
    if (job?.state !== "queued" && job?.state !== "running") return runs;
    await db((d) =>
      d
        .update(jobs)
        .set({ runAt: new Date(0) })
        .where(and(eq(jobs.id, jobId), eq(jobs.state, "queued"))),
    );
    const stats = await run(
      tick({ worker: `${tag}-w`, registry, budgetMs: 30_000, ids: [jobId], waitForRetries: false }),
    );
    runs.push(...stats.runs);
  }
  throw new Error(`job ${jobId} never finished`);
}

describe.skipIf(!enabled)("receipt.extract when the model times out", () => {
  let scope: ReceiptScope;
  const latency = process.env.FIXTURE_LATENCY_MS;

  beforeAll(async () => {
    scope = await createUser("a");
    // Longer than any budget here, so every call times out.
    process.env.FIXTURE_LATENCY_MS = "6000";
  });

  afterEach(() => {
    budgets = [];
  });

  afterAll(async () => {
    if (latency === undefined) delete process.env.FIXTURE_LATENCY_MS;
    else process.env.FIXTURE_LATENCY_MS = latency;
    await run(purgeReceiptFiles({ organizationId: scope.organizationId }));
    await db(async (d) => {
      await d.delete(jobs).where(sql`${jobs.userId} like ${`${tag}%`}`);
      await d.delete(ocrCalls).where(sql`${ocrCalls.userId} like ${`${tag}%`}`);
      await d.delete(ocrRounds).where(sql`${ocrRounds.userId} like ${`${tag}%`}`);
      await d.delete(organization).where(sql`${organization.slug} like ${`${tag}%`}`);
      await d.delete(user).where(sql`${user.id} like ${`${tag}%`}`);
    });
    await runtime.dispose();
  });

  it(
    "retries a timeout once with the whole deadline, then ends the round on a second timeout",
    { timeout: 30_000 },
    async () => {
      const { receipt, jobId } = await run(
        ingestUpload({ scope, fileName: "long.jpg", body: JPEG, limits }),
      );
      const runs = await runToEnd(jobId);

      expect(runs.map((r) => [r.attempt, r.outcome, r.errorKind])).toEqual([
        [1, "retry", "timeout"],
        [2, "dead", "timeout-repeated"],
      ]);
      // The retry's model got the chain's whole deadline, not the step's own budget again. It is
      // measured as the time left, so the milliseconds before the call come off it.
      expect(budgets).toHaveLength(2);
      expect(budgets[0]).toBe(STEP_MS);
      expect(budgets[1]).toBeGreaterThan(DEADLINE_MS - 500);
      expect(budgets[1]).toBeLessThanOrEqual(DEADLINE_MS);
      const [job] = await db((d) => d.select().from(jobs).where(eq(jobs.id, jobId)));
      // Two attempts of the four allowed: no more billed calls for this round.
      expect(job).toMatchObject({
        state: "dead",
        attempts: 2,
        maxAttempts: 4,
        lastErrorKind: "timeout-repeated",
      });
      expect(await run(Effect.flatMap(ReceiptRepo, (r) => r.get(receipt.id, scope)))).toMatchObject(
        {
          status: "failed",
          errorMessage: EXTRACTION_TIMED_OUT_MESSAGE,
        },
      );

      const rows = await db((d) =>
        d
          .select()
          .from(ocrCalls)
          .where(eq(ocrCalls.receiptId, receipt.id))
          .orderBy(ocrCalls.jobAttempt, ocrCalls.step),
      );
      expect(rows.map((r) => [r.jobAttempt, r.model, r.status])).toEqual([
        [1, HAIKU, "timeout"],
        [2, HAIKU, "timeout"],
      ]);
      // Each timed-out call carries an estimated cost (tokens stay unknown), and the longer call
      // is priced higher. Haiku: 8000 input tokens x 0.10, plus 200 output tokens a second x 0.50.
      for (const row of rows) {
        expect(row.inputTokens).toBeNull();
        expect(row.outputTokens).toBeNull();
        expect(row.priceFrom).toBe("2026-11-07");
        expect(row.costMicroUsd).toBe(
          Math.round(800 + Math.ceil((row.latencyMs / 1000) * 200) * 0.5),
        );
      }
      expect(rows[1]!.latencyMs).toBeGreaterThan(rows[0]!.latencyMs);
      expect(rows[1]!.costMicroUsd!).toBeGreaterThan(rows[0]!.costMicroUsd!);
    },
  );
});
