/**
 * The quota statement (`countUsage`, `receiptsReadSince`) against real Postgres, on ledger rows
 * seeded directly: what counts as used across rounds, retries, live jobs, failures and window
 * edges. Each case has its own user and workspace. Skipped unless INTEGRATION=1.
 */
import { randomUUID } from "node:crypto";
import { eq, inArray, jobs, ocrCalls, ocrRounds, organization, sql, user } from "@receipt-ocr/db";
import { Effect, ManagedRuntime } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import { AppLayer, type AppServices } from "../src/index";
import { FREE_FAILED_ROUNDS, type PlanId } from "../src/plans";
import { Db } from "../src/services";
import { countUsage, receiptsReadSince, type UsageWindow } from "../src/usage";

const enabled = process.env.INTEGRATION === "1";
const runtime = ManagedRuntime.make(AppLayer);
const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
type Client = Parameters<Parameters<typeof Db.Service.use>[0]>[0];
const db = <A>(f: (d: Client) => Promise<A>) => run(Effect.flatMap(Db, ({ use }) => use(f)));

const tag = `usage-${Date.now()}`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Windows relative to the test's start; live-job checks compare with the database's now().
const NOW = Date.now();
const dayStart = new Date(NOW - 6 * HOUR);
const monthStart = new Date(NOW - 10 * DAY);
const pendingSince = new Date(NOW - 10 * MINUTE);
const ago = (ms: number) => new Date(NOW - ms);

const users: string[] = [];
const receiptIds: string[] = [];

async function subject(name: string) {
  const userId = `${tag}-${name}`;
  const organizationId = `${userId}-org`;
  users.push(userId);
  await db(async (d) => {
    await d
      .insert(user)
      .values({ id: userId, name, email: `${userId}@example.com`, emailVerified: true });
    await d.insert(organization).values({ id: organizationId, name, slug: organizationId });
  });
  return { userId, organizationId };
}

type Subject = Awaited<ReturnType<typeof subject>>;

type RoundSeed = {
  at: Date;
  receiptId?: string;
  round?: number;
  plan?: PlanId;
  /** Null: the round's workspace was deleted. */
  organizationId?: string | null;
  userId?: string;
};

async function round(s: Subject, seed: RoundSeed) {
  const receiptId = seed.receiptId ?? randomUUID();
  receiptIds.push(receiptId);
  await db((d) =>
    d.insert(ocrRounds).values({
      receiptId,
      organizationId: seed.organizationId === undefined ? s.organizationId : seed.organizationId,
      userId: seed.userId ?? s.userId,
      round: seed.round ?? 1,
      plan: seed.plan ?? "pro",
      createdAt: seed.at,
    }),
  );
  return receiptId;
}

type CallSeed = { round?: number; attempt?: number; step?: number; ok?: boolean; model?: null };

async function call(s: Subject, receiptId: string, seed: CallSeed = {}) {
  await db((d) =>
    d.insert(ocrCalls).values({
      receiptId,
      organizationId: s.organizationId,
      userId: s.userId,
      round: seed.round ?? 1,
      jobAttempt: seed.attempt ?? 1,
      step: seed.step ?? 0,
      model: seed.model === null ? null : "test-model",
      provider: seed.model === null ? null : "test",
      status: seed.ok === false ? "provider-error" : "ok",
      latencyMs: 100,
    }),
  );
}

/** A finished round that read the receipt. */
const read = async (s: Subject, seed: RoundSeed) => {
  const id = await round(s, seed);
  await call(s, id, { round: seed.round });
  return id;
};

/** A finished round that called a model and read nothing. */
const failedPaid = async (s: Subject, seed: RoundSeed) => {
  const id = await round(s, seed);
  await call(s, id, { round: seed.round, ok: false });
  return id;
};

type JobSeed = { round?: number; state: "queued" | "running"; runAt?: Date; lockedUntil?: Date };

/** A receipt job for the round. Its kind is unique to this file, so no other suite's tick marks it served. */
async function job(receiptId: string, seed: JobSeed) {
  await db((d) =>
    d.insert(jobs).values({
      kind: `receipt.${tag}`,
      state: seed.state,
      payload: { receiptId, round: seed.round ?? 1 },
      maxAttempts: 4,
      receiptId,
      runAt: seed.runAt ?? new Date(),
      lockedUntil: seed.lockedUntil ?? null,
    }),
  );
}

const window = (over: Partial<UsageWindow> = {}): UsageWindow => ({
  dayStart,
  minuteStart: ago(MINUTE),
  monthStart,
  pendingSince,
  plan: "pro",
  scope: "workspace",
  allowanceKeys: [],
  includePlanPool: false,
  includeGlobal: false,
  ...over,
});

const usage = (s: Subject, over: Partial<UsageWindow> = {}) =>
  db((d) => countUsage(d, s, window(over)));

const usedByAdmin = (s: Subject, since: Date) =>
  db((d) =>
    d
      .execute<{ used: number }>(sql`select ${receiptsReadSince(sql`${s.userId}`, since)} as used`)
      .then((r) => r.rows[0]!.used),
  );

describe.skipIf(!enabled)("quota statement against Postgres", () => {
  afterAll(async () => {
    await db(async (d) => {
      await d.delete(jobs).where(eq(jobs.kind, `receipt.${tag}`));
      await d.delete(ocrCalls).where(inArray(ocrCalls.receiptId, receiptIds));
      await d.delete(ocrRounds).where(inArray(ocrRounds.receiptId, receiptIds));
      await d.delete(organization).where(
        inArray(
          organization.id,
          users.map((u) => `${u}-org`),
        ),
      );
      await d.delete(user).where(inArray(user.id, users));
    });
    await runtime.dispose();
  });

  it("counts a read receipt once, however many rounds and attempts read it", async () => {
    const s = await subject("reads");
    const id = await read(s, { at: ago(HOUR) });
    // A retry round that read it again, with a fallback step and an automatic retry before it.
    await round(s, { at: ago(30 * MINUTE), receiptId: id, round: 2 });
    await call(s, id, { round: 2, attempt: 1, ok: false });
    await call(s, id, { round: 2, attempt: 2, step: 0, ok: false });
    await call(s, id, { round: 2, attempt: 2, step: 1 });
    await read(s, { at: ago(2 * HOUR) });
    expect(await usage(s)).toMatchObject({ day: 2, month: 2 });
  });

  it("a retry that reads a failed receipt counts the receipt, and its failed round as a free failure", async () => {
    const s = await subject("retry");
    const id = await failedPaid(s, { at: ago(HOUR) });
    expect(await usage(s)).toMatchObject({ day: 0, month: 0 });
    await round(s, { at: ago(30 * MINUTE), receiptId: id, round: 2 });
    await call(s, id, { round: 2 });
    expect(await usage(s)).toMatchObject({ day: 1, month: 1 });
    // Five more failures fit the allowance with the first; the next one counts.
    for (let i = 0; i < FREE_FAILED_ROUNDS - 1; i++) await failedPaid(s, { at: ago(HOUR) });
    expect(await usage(s)).toMatchObject({ day: 1, month: 1 });
    await failedPaid(s, { at: ago(HOUR) });
    expect(await usage(s)).toMatchObject({ day: 2, month: 2 });
  });

  it("failed rounds past the free allowance count; rounds that never called a model never do", async () => {
    const s = await subject("failures");
    for (let i = 0; i < FREE_FAILED_ROUNDS + 2; i++) await failedPaid(s, { at: ago(HOUR) });
    for (let i = 0; i < 3; i++) {
      const id = await round(s, { at: ago(HOUR) });
      await call(s, id, { ok: false, model: null });
    }
    expect(await usage(s)).toMatchObject({ day: 2, month: 2 });
    // A later day start leaves every failure out of the day, not the month.
    expect(await usage(s, { dayStart: ago(30 * MINUTE) })).toMatchObject({ day: 0, month: 2 });
  });

  it("counts rounds in flight: a live job, even after failed attempts, or recent with no calls yet", async () => {
    const s = await subject("in-flight");
    const queued = await round(s, { at: ago(20 * MINUTE) });
    await job(queued, { state: "queued" });
    // Between automatic retries: failed calls so far, job queued again.
    const retrying = await round(s, { at: ago(20 * MINUTE) });
    await call(s, retrying, { ok: false });
    await job(retrying, { state: "queued", runAt: new Date(Date.now() + MINUTE) });
    const running = await round(s, { at: ago(20 * MINUTE) });
    await job(running, { state: "running", lockedUntil: new Date(Date.now() + MINUTE) });
    // No job row yet, younger than pendingSince.
    await round(s, { at: ago(MINUTE) });
    expect(await usage(s)).toMatchObject({ day: 4, month: 4 });
    // Admin lists leave rounds in flight out.
    expect(await usedByAdmin(s, dayStart)).toBe(0);
  });

  it("stops counting a round whose job is orphaned or that aged out with no calls", async () => {
    const s = await subject("orphans");
    const stale = await round(s, { at: ago(HOUR) });
    await job(stale, { state: "queued", runAt: ago(HOUR) });
    const lost = await round(s, { at: ago(HOUR) });
    await job(lost, { state: "running", lockedUntil: ago(HOUR) });
    // Failed calls and an orphaned job: over, and a paid failure (within the allowance).
    const failed = await round(s, { at: ago(HOUR) });
    await call(s, failed, { ok: false });
    await job(failed, { state: "running", lockedUntil: ago(HOUR) });
    await round(s, { at: ago(20 * MINUTE) });
    expect(await usage(s)).toMatchObject({ day: 0, month: 0 });
  });

  it("a live job's failed calls are not a paid failure yet", async () => {
    const s = await subject("live-failures");
    for (let i = 0; i < FREE_FAILED_ROUNDS + 1; i++) {
      const id = await round(s, { at: ago(HOUR) });
      await call(s, id, { ok: false });
      await job(id, { state: "queued" });
    }
    // Each counts once, as in flight, not also as a failure past the allowance.
    expect(await usage(s)).toMatchObject({ day: FREE_FAILED_ROUNDS + 1 });
    expect(await usedByAdmin(s, dayStart)).toBe(0);
  });

  it("puts a round at the day's or month's first instant inside it, and one just before outside", async () => {
    const s = await subject("edges");
    await read(s, { at: dayStart });
    await read(s, { at: new Date(dayStart.getTime() - 1) });
    await read(s, { at: monthStart });
    await read(s, { at: new Date(monthStart.getTime() - 1) });
    expect(await usage(s)).toMatchObject({ day: 1, month: 3 });
    expect(await usage(s, { monthStart: null })).toMatchObject({ day: 1, month: null });
    expect(await usedByAdmin(s, monthStart)).toBe(3);
  });

  it("free failures are counted per window, so the month can count failures the day doesn't", async () => {
    const s = await subject("window-failures");
    for (let i = 0; i < 4; i++) await failedPaid(s, { at: ago(2 * DAY) });
    for (let i = 0; i < 4; i++) await failedPaid(s, { at: ago(HOUR) });
    // Day: 4 failures, all free. Month: 8, three past the allowance.
    expect(await usage(s)).toMatchObject({ day: 0, month: 8 - FREE_FAILED_ROUNDS });
  });

  it("scope and plan: the workspace's rounds and the user's in deleted workspaces, of the window's plan only", async () => {
    const s = await subject("scope");
    const other = await subject("scope-member");
    await read(s, { at: ago(HOUR) });
    // A teammate's round in the same workspace.
    await read(other, { at: ago(HOUR), organizationId: s.organizationId });
    // The user's round in a workspace since deleted.
    await read(s, { at: ago(HOUR), organizationId: null });
    // The user's round in the teammate's workspace.
    await read(s, { at: ago(HOUR), organizationId: other.organizationId });
    // A Free round.
    await read(s, { at: ago(HOUR), plan: "free" });
    expect(await usage(s, { scope: "workspace" })).toMatchObject({ day: 3, month: 3 });
    expect(await usage(s, { scope: "user" })).toMatchObject({ day: 3, month: 3 });
    expect(await usage(s, { scope: "user", plan: "free" })).toMatchObject({ day: 1, month: 1 });
    // The admin count is every plan, every workspace.
    expect(await usedByAdmin(s, dayStart)).toBe(4);
  });

  it("a receipt read in rounds on both sides of the day start counts once in the day and once in the month", async () => {
    const s = await subject("across-days");
    const id = await read(s, { at: new Date(dayStart.getTime() - HOUR) });
    await round(s, { at: ago(HOUR), receiptId: id, round: 2 });
    await call(s, id, { round: 2 });
    expect(await usage(s)).toMatchObject({ day: 1, month: 1 });
  });

  it("an orphaned job's round with failed model calls is a paid failure, counted past the allowance", async () => {
    const s = await subject("orphan-paid");
    for (let i = 0; i < FREE_FAILED_ROUNDS + 1; i++) {
      const id = await failedPaid(s, { at: ago(HOUR) });
      await job(id, { state: "running", lockedUntil: ago(HOUR) });
    }
    expect(await usage(s)).toMatchObject({ day: 1, month: 1 });
    expect(await usedByAdmin(s, dayStart)).toBe(1);
  });

  it("the admin list counts each listed user's own rounds through the correlated column", async () => {
    const a = await subject("list-a");
    const b = await subject("list-b");
    const c = await subject("list-c");
    await read(a, { at: ago(HOUR) });
    await read(a, { at: ago(HOUR), plan: "free" });
    await read(b, { at: ago(HOUR) });
    for (let i = 0; i < FREE_FAILED_ROUNDS + 1; i++) await failedPaid(b, { at: ago(HOUR) });
    // A read before the window.
    await read(c, { at: new Date(dayStart.getTime() - HOUR) });
    const ids = [a.userId, b.userId, c.userId];
    const rows = await db((d) =>
      d
        .execute<{ id: string; used: number }>(
          sql`select u.id, ${receiptsReadSince(sql.raw("u.id"), dayStart)} as used from "user" u
            where u.id in (${sql.join(
              ids.map((id) => sql`${id}`),
              sql`, `,
            )}) order by u.id`,
        )
        .then((r) => r.rows),
    );
    expect(rows.map((r) => [r.id, r.used])).toEqual([
      [a.userId, 2],
      [b.userId, 2],
      [c.userId, 0],
    ]);
  });

  it("counts the burst minute, the plan's daily pool and the global cap, failures and retries included", async () => {
    const s = await subject("pools");
    const pools = { includePlanPool: true, includeGlobal: true };
    const before = await usage(s, pools);
    // A Pro round that failed twice with a model, then once before calling one.
    const id = await round(s, { at: new Date() });
    await call(s, id, { attempt: 1, ok: false });
    await call(s, id, { attempt: 2, ok: false });
    await call(s, id, { attempt: 3, ok: false, model: null });
    await round(s, { at: new Date(), plan: "free" });
    // Outside the minute, inside the day.
    await round(s, { at: ago(2 * MINUTE) });
    const after = await usage(s, pools);
    expect(before.userMinute).toBe(0);
    expect(after.userMinute).toBe(2);
    // The two Pro rounds; other suites' rows are in both readings.
    expect(after.planDay! - before.planDay!).toBe(2);
    // Three rounds, plus the one retry attempt that called a model.
    expect(after.globalDay! - before.globalDay!).toBe(4);
    expect(await usage(s)).toMatchObject({ planDay: null, globalDay: null });
  });
});
