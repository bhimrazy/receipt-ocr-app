import { Cause, Effect, Exit, Layer, Option } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../../../src/jobs/definition";
import {
  enqueueNewsletterOptIn,
  newsletterOptIn,
  newsletterOptInPayload,
  type NewsletterOptInPayload,
} from "../../../src/jobs/kinds/newsletter-opt-in";
import { JOB_REGISTRY } from "../../../src/jobs/registry";
import {
  CONFIRM_MAILS_PER_HOUR,
  CONFIRM_TTL_SECONDS,
  NewsletterGateway,
  verifyNewsletterToken,
} from "../../../src/newsletter";
import { DbError } from "../../../src/errors";
import { Db } from "../../../src/services";
import { withWideEvent } from "../../../src/telemetry/current";
import type { WideEvent } from "../../../src/telemetry/schema";

const secret = "test-secret-with-enough-length-0123456789";
const HOUR = 3_600_000;
type Mail = { to: string; confirmUrl: string; unsubscribeUrl: string; idempotencyKey?: string };
type Send = "ok" | "failed" | "conflict" | "not_configured";
type Lookup = "ok" | "failed" | "opted_out" | "not_configured";

/** One queued job and what it touches: the account row, the job's payload, the hourly cap and the mail. */
function setup(over: { account?: { email: string } | null; hits?: number } = {}) {
  const state = {
    account: over.account === undefined ? { email: "ada@example.com" } : over.account,
    payload: { userId: "u1" } as NewsletterOptInPayload,
    hits: over.hits ?? 0,
    leased: true,
    enabled: true,
    /** Which write the database refuses. */
    broken: null as "cap" | "save" | null,
    event: {} as WideEvent,
    attempts: 0,
    mails: [] as Mail[],
    lookups: 0,
  };
  const db = {
    select: () => db,
    from: () => db,
    where: () => db,
    limit: async () => (state.account ? [state.account] : []),
    insert: () => ({
      values: () => ({
        onConflictDoUpdate: () => ({
          returning: async () => {
            if (state.broken === "cap") throw new Error("down");
            return [{ count: ++state.hits }];
          },
        }),
      }),
    }),
    update: () => ({
      set: (row: { payload: NewsletterOptInPayload }) => ({
        where: () => ({
          returning: async () => {
            if (state.broken === "save") throw new Error("down");
            if (!state.leased) return [];
            state.payload = row.payload;
            return [{ id: "j" }];
          },
        }),
      }),
    }),
  };
  const attempt = ({ send = "ok", lookup = "ok" }: { send?: Send; lookup?: Lookup } = {}) => {
    state.attempts += 1;
    state.event = { event: "job.attempt", unit: "job_attempt" } as WideEvent;
    return Effect.runPromiseExit(
      newsletterOptIn
        .run(state.payload, {
          job: { id: "j", attempts: state.attempts } as Job,
          attempt: state.attempts,
          worker: "w",
        })
        .pipe(
          withWideEvent(state.event),
          Effect.provide(
            Layer.merge(
              Layer.succeed(Db, {
                client: {} as never,
                use: (query) =>
                  Effect.tryPromise({
                    try: () => query(db as never),
                    catch: (cause) => new DbError({ message: "down", cause }),
                  }),
              }),
              Layer.succeed(NewsletterGateway, {
                secrets: [secret],
                appUrl: "https://app.example",
                enabled: () => state.enabled,
                sendConfirmation: (mail) => Effect.sync(() => (state.mails.push(mail), send)),
                checkOptOut: () => Effect.sync(() => ((state.lookups += 1), lookup)),
                subscribe: () => Effect.die("the link does this"),
                unsubscribe: () => Effect.die("the link does this"),
              }),
            ),
          ),
        ),
    );
  };
  return { state, attempt };
}

const token = (mail?: Mail) => new URL(mail!.confirmUrl).searchParams.get("t")!;
const failureOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Option.getOrNull(Cause.findErrorOption(exit.cause)) : null;
const retryable = (kind: string) => ({ _tag: "RetryableJobError", kind });

const T0 = Date.UTC(2026, 11, 1);
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: T0 }));
afterEach(() => void vi.useRealTimers());

describe("newsletter opt-in job", () => {
  it("is registered and holds an account id, not an address", () => {
    expect(JOB_REGISTRY["email.newsletter-opt-in"]).toBe(newsletterOptIn);
    expect(newsletterOptInPayload.safeParse({ userId: "u1" }).success).toBe(true);
    expect(newsletterOptInPayload.safeParse({ email: "a@b.co" }).success).toBe(false);
  });

  it("mails the account's current address a link that lasts 48 hours from now", async () => {
    const { state, attempt } = setup();
    state.account = { email: "new@example.com" };
    vi.setSystemTime(T0 + 30 * HOUR);
    const exit = await attempt();
    expect(Exit.isSuccess(exit) && exit.value).toEqual({ kind: "sent", delivered: true });
    expect(state.mails).toMatchObject([
      { to: "new@example.com", idempotencyKey: `job:j:${T0 + 30 * HOUR}` },
    ]);
    const until = T0 + 30 * HOUR + CONFIRM_TTL_SECONDS * 1000;
    expect(verifyNewsletterToken(secret, "confirm", token(state.mails[0]), until).ok).toBe(true);
    expect(verifyNewsletterToken(secret, "confirm", token(state.mails[0]), until + 1000)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("retries a failed send as the same mail under the same key", async () => {
    const { state, attempt } = setup();
    expect(failureOf(await attempt({ send: "failed" }))).toMatchObject(
      retryable("newsletter-opt-in-failed"),
    );
    vi.setSystemTime(T0 + 5 * 60_000);
    expect(Exit.isSuccess(await attempt())).toBe(true);
    expect(state.mails).toHaveLength(2);
    expect(state.mails[1]).toEqual(state.mails[0]);
  });

  it("counts the 48 hours from the mail, not from an attempt that never got to it", async () => {
    const { state, attempt } = setup();
    expect(failureOf(await attempt({ lookup: "failed" }))).toMatchObject(
      retryable("newsletter-opt-in-failed"),
    );
    expect(state.mails).toEqual([]);
    expect(state.payload.mailMadeAt).toBeUndefined();
    vi.setSystemTime(T0 + HOUR);
    await attempt();
    expect(state.payload.mailMadeAt).toBe(T0 + HOUR);
  });

  it("keeps the mail and its key up to the last moment the provider knows it", async () => {
    const { state, attempt } = setup();
    await attempt({ send: "failed" });
    vi.setSystemTime(T0 + 24 * HOUR - 1);
    await attempt();
    expect(state.mails[1]).toEqual(state.mails[0]);
  });

  it("ends without a lookup or a mail when the newsletter was switched off after queueing", async () => {
    const { state, attempt } = setup();
    await attempt({ send: "failed" });
    state.enabled = false;
    const exit = await attempt();
    expect(Exit.isSuccess(exit) && exit.value).toEqual({ kind: "sent", delivered: false });
    expect([state.lookups, state.mails.length]).toEqual([1, 1]);
  });

  it.each(["cap", "save"] as const)("retries and names a database failure (%s)", async (broken) => {
    const { state, attempt } = setup();
    state.broken = broken;
    expect(failureOf(await attempt())).toMatchObject(retryable("newsletter-opt-in-failed"));
    expect(state.event.error).toMatchObject({ type: "DbError", class: "Error" });
    expect(state.mails).toEqual([]);
  });

  it("makes a new mail once the provider has forgotten the first", async () => {
    const { state, attempt } = setup();
    await attempt({ send: "failed" });
    vi.setSystemTime(T0 + 24 * HOUR);
    await attempt();
    expect(state.payload.mailMadeAt).toBe(T0 + 24 * HOUR);
    expect(token(state.mails[1])).not.toBe(token(state.mails[0]));
    expect(state.mails.map((mail) => mail.idempotencyKey)).toEqual([
      `job:j:${T0}`,
      `job:j:${T0 + 24 * HOUR}`,
    ]);
  });

  it("counts once against the address's hourly cap, however many attempts it takes", async () => {
    const { state, attempt } = setup();
    for (let n = 0; n < CONFIRM_MAILS_PER_HOUR + 1; n++) await attempt({ send: "failed" });
    expect(state.hits).toBe(1);
    expect(Exit.isSuccess(await attempt())).toBe(true);
    expect(state.mails).toHaveLength(CONFIRM_MAILS_PER_HOUR + 2);
  });

  it("ends without a mail for an address that opted out, is over its cap or can't be mailed", async () => {
    const optedOut = setup();
    const capped = setup({ hits: CONFIRM_MAILS_PER_HOUR });
    const invalid = setup({ account: { email: '"ada"@example.com' } });
    for (const [reason, { state, attempt }, lookup] of [
      ["opted_out", optedOut, "opted_out"],
      ["rate_limited", capped, "ok"],
      ["invalid", invalid, "ok"],
    ] as const) {
      const exit = await attempt({ lookup });
      expect(Exit.isSuccess(exit) && exit.value).toEqual({ kind: "skipped", reason });
      expect(state.mails).toEqual([]);
    }
  });

  it("skips an account that has been deleted, before asking the provider anything", async () => {
    const { state, attempt } = setup({ account: null });
    const exit = await attempt();
    expect(Exit.isSuccess(exit) && exit.value).toEqual({ kind: "skipped", reason: "user-gone" });
    expect([state.lookups, state.mails.length, state.hits]).toEqual([0, 0, 0]);
  });

  it("ends when no provider is configured, and goes dead on a changed mail under a used key", async () => {
    const off = await setup().attempt({ lookup: "not_configured", send: "not_configured" });
    expect(Exit.isSuccess(off) && off.value).toEqual({ kind: "sent", delivered: false });
    const conflict = await setup().attempt({ send: "conflict" });
    expect(failureOf(conflict)).toMatchObject({
      _tag: "NonRetryableJobError",
      kind: "email-idempotency-conflict",
    });
  });

  it("sends nothing once the job is no longer its own", async () => {
    const { state, attempt } = setup();
    state.leased = false;
    expect(Exit.isFailure(await attempt())).toBe(true);
    expect(state.mails).toEqual([]);
  });
});

describe("enqueueNewsletterOptIn", () => {
  const enqueue = (rows: { account: unknown[]; inserted: unknown[] }) => {
    const values: unknown[] = [];
    const db = {
      select: () => db,
      from: () => db,
      where: () => db,
      limit: async () => rows.account,
      insert: () => ({
        values: (row: unknown) => {
          values.push(row);
          return { onConflictDoNothing: () => ({ returning: async () => rows.inserted }) };
        },
      }),
    };
    const exit = Effect.runPromiseExit(
      enqueueNewsletterOptIn("ada@example.com").pipe(
        Effect.provideService(Db, {
          client: {} as never,
          use: (query) => Effect.promise(() => query(db as never)),
        }),
      ),
    );
    return exit.then((result) => ({ result, values }));
  };

  it("queues one job per account without the address", async () => {
    const { result, values } = await enqueue({ account: [{ id: "u1" }], inserted: [{ id: "j" }] });
    expect(Exit.isSuccess(result) && result.value).toBe(true);
    expect(values).toMatchObject([
      { payload: { userId: "u1" }, userId: "u1", idempotencyKey: "newsletter-opt-in:u1" },
    ]);
    expect(JSON.stringify(values)).not.toContain("ada@example.com");
  });

  it("fails when there is no account, so the caller can log it", async () => {
    const { result, values } = await enqueue({ account: [], inserted: [] });
    expect(JSON.stringify(result)).toContain("NotFound");
    expect(values).toEqual([]);
  });
});
