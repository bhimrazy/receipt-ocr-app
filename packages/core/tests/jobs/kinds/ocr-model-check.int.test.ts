/**
 * When a first OCR model counts as failing, and one notice per incident, against real Postgres.
 * Skipped unless INTEGRATION=1; see receipts.int.test.ts for the setup. The chain is a fake
 * `Settings`; no model is called.
 */
import type { ExtractReceiptResult, ModelId } from "@receipt-ocr/ai";
import { appSettings, eq, inArray, jobs, ocrCalls, user } from "@receipt-ocr/db";
import { Effect, Layer, ManagedRuntime } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EnvConfigLive } from "../../../src/config";
import { OCR_ALERT, ocrAlert } from "../../../src/jobs/kinds/ocr-alert";
import { OCR_MODEL_CHECK, ocrModelCheck } from "../../../src/jobs/kinds/ocr-model-check";
import { SupportNotifyMailer } from "../../../src/jobs/kinds/support-notify";
import { JobQueue } from "../../../src/jobs/queue";
import { tick } from "../../../src/jobs/runner";
import { runChain, type ExtractCall } from "../../../src/ocr";
import { currentFirstModelFailure } from "../../../src/ocr-health";
import { ocrCallRows } from "../../../src/pipeline";
import { Db } from "../../../src/services";
import { Settings } from "../../../src/settings";

const enabled = process.env.INTEGRATION === "1";
const FIRST: ModelId = "groq:qwen/qwen3.8-27b";
const SECOND: ModelId = "google:gemini-3.5-flash-lite";
const USERS = ["a", "b"].map((name) => `ocr-check-${Date.now()}-${name}`);

let chain: ModelId[] = [FIRST, SECOND];
let mailOutcome: "delivered" | "failed" = "delivered";
let mails: { jobId: string }[] = [];

const unused = Effect.die("not used by the check");
const layer = Layer.mergeAll(
  Layer.succeed(Settings, {
    get: unused,
    plans: unused,
    originals: unused,
    ocr: Effect.sync(() => ({
      chain: chain.map((model) => ({ model, enabled: true, timeoutMs: 30_000 })),
    })),
    save: () => unused,
  }),
  Layer.succeed(SupportNotifyMailer, {
    send: () => unused,
    sendOcrAlert: (notice) => Effect.sync(() => (mails.push(notice), mailOutcome)),
  }),
  JobQueue.Live,
).pipe(Layer.provideMerge(Db.Live), Layer.provideMerge(EnvConfigLive));
const runtime = ManagedRuntime.make(layer);
const db = <A>(f: (d: Parameters<Parameters<typeof Db.Service.use>[0]>[0]) => Promise<A>) =>
  runtime.runPromise(Effect.flatMap(Db, ({ use }) => use(f)));

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

type Status = (typeof ocrCalls.$inferInsert)["status"];
/** One model call `h` hours ago; a new receipt unless `receiptId` is given. */
async function call(
  h: number,
  status: Status,
  over: Partial<typeof ocrCalls.$inferInsert> = {},
): Promise<string> {
  const receiptId = over.receiptId ?? crypto.randomUUID();
  const model = over.model ?? FIRST;
  await db((d) =>
    d.insert(ocrCalls).values({
      receiptId,
      round: 1,
      step: 0,
      model,
      provider: model.slice(0, model.indexOf(":")),
      status,
      latencyMs: 100,
      createdAt: hoursAgo(h),
      ...over,
    }),
  );
  return receiptId;
}
const failures = async (hours: number[], status: Status = "not-configured") => {
  for (const h of hours) await call(h, status);
};
const failure = () => runtime.runPromise(currentFirstModelFailure);
const check = () =>
  runtime.runPromise(ocrModelCheck.run({}, {} as Parameters<typeof ocrModelCheck.run>[1]));
const notices = () => db((d) => d.select().from(jobs).where(eq(jobs.kind, OCR_ALERT)));

async function clean() {
  await db((d) => d.delete(ocrCalls).where(inArray(ocrCalls.model, [FIRST, SECOND])));
  await db((d) => d.delete(jobs).where(inArray(jobs.kind, [OCR_ALERT, OCR_MODEL_CHECK])));
  await db((d) => d.delete(appSettings).where(eq(appSettings.key, "ocr")));
}

describe.skipIf(!enabled)("the first OCR model keeps failing (integration)", () => {
  beforeAll(async () => {
    await db((d) =>
      d.insert(user).values(USERS.map((id) => ({ id, name: "A", email: `${id}@example.com` }))),
    );
  });
  beforeEach(async () => {
    vi.stubEnv("GROQ_API_KEY", "test");
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test");
    chain = [FIRST, SECOND];
    mailOutcome = "delivered";
    mails = [];
    await clean();
  });
  afterAll(async () => {
    await clean();
    await db((d) => d.delete(user).where(inArray(user.id, USERS)));
    vi.unstubAllEnvs();
    await runtime.dispose();
  });

  it("is on after three scans over two weeks, with the most common kind and the start", async () => {
    await failures([14 * 24, 2]);
    await call(7 * 24, "timeout");
    const found = await failure();
    expect(found).toMatchObject({ model: FIRST, failureKind: "not-configured", scans: 3 });
    expect(Math.abs(found!.since.getTime() - hoursAgo(14 * 24).getTime())).toBeLessThan(60_000);
  });

  it("is on six hours after one burst of uploads with a dead key, with no later scan", async () => {
    await failures([5, 5, 5, 5]);
    expect(await failure()).toBeNull();
    await clean();
    await failures([6.1, 6.1, 6.1, 6.1]);
    expect(await failure()).toMatchObject({ failureKind: "not-configured", scans: 4 });
  });

  it("needs two users for a kind that one person's files can cause", async () => {
    for (const h of [72, 48, 24]) await call(h, "timeout", { userId: USERS[0] });
    expect(await failure()).toBeNull();
    await call(12, "timeout", { userId: USERS[1] });
    expect(await failure()).toMatchObject({ failureKind: "timeout", scans: 4 });
  });

  it("sees the first model failing in the rows a real chain run writes", async () => {
    const extract: ExtractCall = ({ model }) =>
      model === FIRST
        ? Effect.fail({ kind: "not-configured", usage: null, cause: undefined })
        : Effect.succeed({ model, usage: null } as unknown as ExtractReceiptResult);
    const steps = [FIRST, SECOND].map((model) => ({ model, enabled: true, timeoutMs: 30_000 }));
    for (const h of [72, 48, 24]) {
      const { model, attempts } = await Effect.runPromise(runChain(steps, extract));
      expect(model).toBe(SECOND);
      const rows = ocrCallRows(attempts, {
        receiptId: crypto.randomUUID(),
        scope: { organizationId: "unused", userId: "unused" },
        round: 1,
        jobAttempt: 1,
        at: hoursAgo(h),
      });
      await db((d) =>
        d.insert(ocrCalls).values(rows.map((r) => ({ ...r, organizationId: null, userId: null }))),
      );
    }
    expect(await failure()).toMatchObject({
      model: FIRST,
      failureKind: "not-configured",
      scans: 3,
    });
  });

  it("is off for one photo retried, a short outage, a 429 burst and unreadable files", async () => {
    const photo = await call(30, "invalid-output");
    await call(20, "invalid-output", { receiptId: photo, round: 2 });
    await call(1, "invalid-output", { receiptId: photo, round: 3 });
    expect(await failure()).toBeNull();
    await clean();
    await failures([50, 49.5, 49, 48], "provider-error");
    expect(await failure()).toBeNull();
    await clean();
    await failures([3, 2.9, 2.8, 2.7], "rate-limited");
    expect(await failure()).toBeNull();
    await clean();
    await failures([72, 48, 24], "bad-image");
    await failures([71, 47, 23], "unsupported-file");
    expect(await failure()).toBeNull();
  });

  it("ends when the model reads a scan, and starts again from the next failure", async () => {
    await failures([96, 72, 48]);
    expect(await failure()).not.toBeNull();
    await call(40, "ok");
    expect(await failure()).toBeNull();
    await failures([30, 20, 10]);
    const again = await failure();
    expect(again).toMatchObject({ scans: 3 });
    expect(again!.since.getTime()).toBeGreaterThan(hoursAgo(31).getTime());
  });

  it("ignores failures from before the chain was saved, and those made as a fallback", async () => {
    await failures([96, 72, 48]);
    await db((d) =>
      d.insert(appSettings).values({ key: "ocr", value: {}, updatedAt: hoursAgo(1) }),
    );
    expect(await failure()).toBeNull();
    await db((d) => d.delete(appSettings).where(eq(appSettings.key, "ocr")));
    // No save, as when a deploy changes the default chain: the new first model only failed as a fallback.
    chain = [SECOND, FIRST];
    for (const h of [96, 72, 48]) await call(h, "not-configured", { model: SECOND, step: 1 });
    expect(await failure()).toBeNull();
  });

  it("queues one notice per incident", async () => {
    await failures([96, 72, 48]);
    expect(await check()).toEqual({ failing: true, queued: true });
    expect(await check()).toEqual({ failing: true, queued: false });
    await db((d) => d.update(jobs).set({ state: "succeeded" }).where(eq(jobs.kind, OCR_ALERT)));
    expect(await check()).toEqual({ failing: true, queued: false });
    const [first] = await notices();
    expect(first!.payload).toMatchObject({ model: FIRST, failureKind: "not-configured", scans: 3 });

    // That incident was announced two days ago; the model recovered and fails again.
    await db((d) =>
      d
        .update(jobs)
        .set({ createdAt: hoursAgo(47) })
        .where(eq(jobs.kind, OCR_ALERT)),
    );
    await call(40, "ok");
    expect(await check()).toEqual({ failing: false, queued: false });
    await failures([30, 20, 10]);
    expect(await check()).toEqual({ failing: true, queued: true });
    expect(await notices()).toHaveLength(2);
  });

  it("retries a failed notice as the same job, and announces again only once it is dead", async () => {
    await failures([96, 72, 48]);
    await check();
    mailOutcome = "failed";
    const attempt = async () => {
      await db((d) =>
        d
          .update(jobs)
          .set({ runAt: new Date(0) })
          .where(eq(jobs.kind, OCR_ALERT)),
      );
      await runtime.runPromise(
        tick({
          worker: "ocr-alert-test",
          registry: { [OCR_ALERT]: ocrAlert },
          budgetMs: 10_000,
          waitForRetries: false,
        }),
      );
    };
    await attempt();
    expect(await check()).toEqual({ failing: true, queued: false });
    mailOutcome = "delivered";
    await attempt();
    expect(mails).toHaveLength(2);
    expect(mails[0]).toEqual(mails[1]);
    expect(await notices()).toMatchObject([{ state: "succeeded", attempts: 2 }]);

    await db((d) => d.update(jobs).set({ state: "dead" }).where(eq(jobs.kind, OCR_ALERT)));
    expect(await check()).toEqual({ failing: true, queued: true });
  });
});
