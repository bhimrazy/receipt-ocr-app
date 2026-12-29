/**
 * Taking over and replacing unconfirmed accounts against real Postgres. Skipped unless INTEGRATION=1.
 */
import {
  account,
  billingSubscriptions,
  eq,
  inArray,
  jobs,
  member,
  organization,
  passkey,
  receipts,
  session,
  sql,
  stepUpEvents,
  supportMessages,
  twoFactor,
  user,
  verification,
} from "@receipt-ocr/db";
import { Effect, Exit, ManagedRuntime } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import { AppLayer, type AppServices } from "../src/index";
import { deleteUnusedUnverified, takeOverUnverified } from "../src/account-takeover";
import type { Tx } from "../src/audit";
import { enqueueNewsletterOptIn } from "../src/jobs/kinds/newsletter-opt-in";
import { Db } from "../src/services";
import { ensurePersonalWorkspace } from "../src/workspace";

const enabled = process.env.INTEGRATION === "1";
const runtime = ManagedRuntime.make(AppLayer);
const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
const db = <A>(f: (d: Parameters<Parameters<typeof Db.Service.use>[0]>[0]) => Promise<A>) =>
  run(Effect.flatMap(Db, ({ use }) => use(f)));

const tag = `takeover-${Date.now()}`;
const created: string[] = [];

/** An unconfirmed row carrying every way in a stranger could have added. */
async function claimedRow(name: string, emailVerified = false) {
  const id = `${tag}-${name}`;
  const email = `${id}@example.com`;
  created.push(id);
  const now = new Date();
  const later = new Date(Date.now() + 3_600_000);
  await db(async (d) => {
    await d.insert(user).values({
      id,
      name: "Stranger",
      email,
      emailVerified,
      image: "https://images.example.com/a.png",
    });
    await d.insert(account).values([
      { id: `${id}-cred`, accountId: id, providerId: "credential", userId: id, password: "old" },
      { id: `${id}-gh`, accountId: `${id}-gh`, providerId: "github", userId: id },
    ]);
    await d
      .insert(session)
      .values({ id: `${id}-s`, token: `${id}-t`, userId: id, expiresAt: later, updatedAt: now });
    await d.insert(passkey).values({
      id: `${id}-pk`,
      publicKey: "pk",
      userId: id,
      credentialID: `${id}-cid`,
      counter: 0,
      deviceType: "singleDevice",
      backedUp: false,
    });
    await d
      .insert(twoFactor)
      .values({ id: `${id}-2fa`, secret: "s", backupCodes: "b", userId: id });
    await d
      .insert(verification)
      .values({ id: `${id}-v`, identifier: `${id}-reset`, value: id, expiresAt: later });
  });
  return { id, email };
}

const state = (id: string) =>
  db(async (d) => ({
    user: (
      await d
        .select({ name: user.name, emailVerified: user.emailVerified, image: user.image })
        .from(user)
        .where(eq(user.id, id))
    )[0],
    accounts: await d
      .select({ providerId: account.providerId, password: account.password })
      .from(account)
      .where(eq(account.userId, id)),
    sessions: (await d.select().from(session).where(eq(session.userId, id))).length,
    passkeys: (await d.select().from(passkey).where(eq(passkey.userId, id))).length,
    factors: (await d.select().from(twoFactor).where(eq(twoFactor.userId, id))).length,
    tokens: (await d.select().from(verification).where(eq(verification.value, id))).length,
  }));

/** What an email sign-up leaves until its address is confirmed: a password and a workspace. */
async function unusedRow(name: string) {
  const id = `${tag}-unused-${name}`;
  const email = `${id}@example.com`;
  created.push(id);
  await db(async (d) => {
    await d.insert(user).values({ id, name: "Someone", email });
    await d
      .insert(account)
      .values({ id: `${id}-cred`, accountId: id, providerId: "credential", userId: id });
    await d.insert(verification).values({
      id: `${id}-v`,
      identifier: `${id}-reset`,
      value: id,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
  });
  const organizationId = (await run(ensurePersonalWorkspace({ id, name: "Someone", email })))!;
  return { id, email, organizationId };
}

type Unused = Awaited<ReturnType<typeof unusedRow>>;

const left = (row: Unused) =>
  db(async (d) => ({
    users: (await d.select().from(user).where(eq(user.id, row.id))).length,
    passwords: (await d.select().from(account).where(eq(account.userId, row.id))).length,
    members: (await d.select().from(member).where(eq(member.userId, row.id))).length,
    workspaces: (await d.select().from(organization).where(eq(organization.id, row.organizationId)))
      .length,
    tokens: (await d.select().from(verification).where(eq(verification.value, row.id))).length,
  }));
const everything = { users: 1, passwords: 1, members: 1, workspaces: 1, tokens: 1 };
const nothing = { users: 0, passwords: 0, members: 0, workspaces: 0, tokens: 0 };

/**
 * Resolves once `count` backends wait on this transaction, directly or behind one that does. Reads
 * `pg_locks`, because a transaction sees the `pg_stat_activity` of its first look, without
 * connections opened later.
 */
async function untilWaiting(tx: Tx, count: number) {
  for (;;) {
    const { rows } = await tx.execute<{ n: number }>(sql`
      with recursive blocked as materialized (
        select pid, pg_blocking_pids(pid) as by from (select distinct pid from pg_locks where not granted) w
      ), waiting(pid) as (
        select pid from blocked where pg_backend_pid() = any(by)
        union
        select b.pid from blocked b join waiting w on w.pid = any(b.by)
      ) select count(*)::int as n from waiting`);
    if (Number(rows[0]?.n ?? 0) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe.skipIf(!enabled)("unconfirmed accounts against Postgres", () => {
  afterAll(async () => {
    if (created.length > 0) {
      await db((d) =>
        d
          .delete(organization)
          .where(
            inArray(
              organization.id,
              d
                .select({ id: member.organizationId })
                .from(member)
                .where(inArray(member.userId, created)),
            ),
          ),
      );
      await db((d) => d.delete(user).where(inArray(user.id, created)));
    }
    await runtime.dispose();
  });

  it("removes every earlier way in, sets the new password and confirms the address", async () => {
    const row = await claimedRow("strip");
    const customer = await claimedRow("customer", true);
    await db((d) =>
      d.insert(session).values({
        id: `${row.id}-as`,
        token: `${row.id}-as`,
        userId: customer.id,
        impersonatedBy: row.id,
        expiresAt: new Date(Date.now() + 3_600_000),
        updatedAt: new Date(),
      }),
    );
    const took = await run(
      takeOverUnverified({
        ...{ userId: row.id, email: row.email },
        password: { hash: "new" },
        name: "Owner",
      }),
    );
    expect(took).toBe(true);
    expect(await state(row.id)).toEqual({
      user: { name: "Owner", emailVerified: true, image: null },
      accounts: [{ providerId: "credential", password: "new" }],
      sessions: 0,
      passkeys: 0,
      factors: 0,
      tokens: 0,
    });
    // The session it started as someone else is gone; that user's own one stays.
    expect((await state(customer.id)).sessions).toBe(1);
  });

  it("keeps the password a reset just set", async () => {
    const row = await claimedRow("keep");
    expect(
      await run(takeOverUnverified({ userId: row.id, email: row.email, password: "keep" })),
    ).toBe(true);
    const after = await state(row.id);
    expect(after.accounts).toEqual([{ providerId: "credential", password: "old" }]);
    expect(after.user).toEqual({ name: "Stranger", emailVerified: true, image: null });
  });

  it("changes nothing on a confirmed row or a mismatched address", async () => {
    const confirmed = await claimedRow("confirmed", true);
    expect(
      await run(
        takeOverUnverified({
          userId: confirmed.id,
          email: confirmed.email,
          password: { hash: "x" },
        }),
      ),
    ).toBe(false);
    const other = await claimedRow("other");
    expect(
      await run(
        takeOverUnverified({
          userId: other.id,
          email: "else@example.com",
          password: { hash: "x" },
        }),
      ),
    ).toBe(false);
    for (const id of [confirmed.id, other.id]) {
      const after = await state(id);
      expect(after.accounts).toHaveLength(2);
      expect(after.sessions).toBe(1);
    }
  });

  it("writes the admin role only when asked, and only on the row it confirms", async () => {
    const roleOf = async (id: string) =>
      (await db((d) => d.select({ role: user.role }).from(user).where(eq(user.id, id))))[0]?.role;
    const password = { hash: "new" };
    const take = (row: { id: string; email: string }, grantAdmin?: boolean) =>
      run(takeOverUnverified({ userId: row.id, email: row.email, password, grantAdmin }));

    const plain = await claimedRow("role-plain");
    expect(await take(plain)).toBe(true);
    expect(await roleOf(plain.id)).toBe("user");
    const listed = await claimedRow("role-listed");
    expect(await take(listed, true)).toBe(true);
    expect(await roleOf(listed.id)).toBe("admin");

    const confirmed = await claimedRow("role-confirmed", true);
    expect(await take(confirmed, true)).toBe(false);
    const moved = await claimedRow("role-moved");
    expect(await take({ id: moved.id, email: "else@example.com" }, true)).toBe(false);
    for (const { id } of [confirmed, moved]) expect(await roleOf(id)).toBe("user");
  });

  it("lets only one of two concurrent take-overs through", async () => {
    const row = await claimedRow("race");
    const results = await Promise.all(
      ["a", "b"].map((hash) =>
        run(takeOverUnverified({ userId: row.id, email: row.email, password: { hash } })),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const after = await state(row.id);
    expect(after.accounts).toHaveLength(1);
  });

  describe("deleteUnusedUnverified", () => {
    const remove = (row: Unused) => run(deleteUnusedUnverified(row.email));

    it("removes an unused account with its empty workspace, keeping signed-out support messages", async () => {
      const row = await unusedRow("plain");
      const [message] = await db((d) =>
        d
          .insert(supportMessages)
          .values({
            submissionId: crypto.randomUUID(),
            kind: "question",
            source: "public",
            name: "Someone",
            email: row.email,
            message: "A test question",
          })
          .returning({ id: supportMessages.id }),
      );
      expect(await remove(row)).toEqual({ userId: row.id, deleted: true });
      expect(await left(row)).toEqual(nothing);
      const kept = await db((d) =>
        d.delete(supportMessages).where(eq(supportMessages.id, message!.id)).returning(),
      );
      expect(kept).toHaveLength(1);
      expect(await remove(row)).toBeNull();
    });

    it("removes an account whose sign-up queued the newsletter opt-in", async () => {
      const row = await unusedRow("opt-in");
      expect(await run(enqueueNewsletterOptIn(row.email))).toBe(true);
      expect(await remove(row)).toEqual({ userId: row.id, deleted: true });
      expect(await left(row)).toEqual(nothing);
      const queued = await db((d) =>
        d
          .delete(jobs)
          .where(eq(jobs.idempotencyKey, `newsletter-opt-in:${row.id}`))
          .returning({ userId: jobs.userId }),
      );
      expect(queued).toEqual([{ userId: null }]);
    });

    it("keeps an account that was used, shared, billed or changed by an admin", async () => {
      const other = await unusedRow("other");
      const uses: Record<string, (row: Unused) => Promise<unknown>> = {
        receipt: (row) =>
          db((d) =>
            d.insert(receipts).values({
              organizationId: row.organizationId,
              userId: row.id,
              status: "failed",
              fileName: "a.jpg",
            }),
          ),
        job: (row) =>
          db((d) =>
            d.insert(jobs).values({
              kind: "receipt.extract",
              state: "succeeded",
              payload: {},
              maxAttempts: 1,
              organizationId: row.organizationId,
            }),
          ),
        stepUp: (row) =>
          db((d) =>
            d.insert(stepUpEvents).values({
              userId: row.id,
              action: "account.delete",
              method: "email",
              outcome: "sent",
            }),
          ),
        shared: (row) =>
          db((d) =>
            d.insert(member).values({
              id: `${row.id}-m`,
              organizationId: row.organizationId,
              userId: other.id,
              role: "member",
              createdAt: new Date(),
            }),
          ),
        subscription: (row) =>
          db((d) =>
            d.insert(billingSubscriptions).values({
              organizationId: row.organizationId,
              userId: row.id,
              provider: "paddle",
              providerSubscriptionId: `sub_${row.id}`,
              providerCustomerId: `ctm_${row.id}`,
              status: "canceled",
              plan: "pro",
              providerUpdatedAt: new Date(),
            }),
          ),
        github: (row) =>
          db((d) =>
            d.insert(account).values({
              id: `${row.id}-gh`,
              accountId: row.id,
              providerId: "github",
              userId: row.id,
            }),
          ),
        banned: (row) => db((d) => d.update(user).set({ banned: true }).where(eq(user.id, row.id))),
        admin: (row) => db((d) => d.update(user).set({ role: "admin" }).where(eq(user.id, row.id))),
        pro: (row) => db((d) => d.update(user).set({ plan: "pro" }).where(eq(user.id, row.id))),
      };
      const workspaces: string[] = [];
      for (const [name, use] of Object.entries(uses)) {
        const row = await unusedRow(name);
        workspaces.push(row.organizationId);
        await use(row);
        expect(await remove(row), name).toEqual({ userId: row.id, deleted: false });
        expect(await left(row), name).toMatchObject({ users: 1, workspaces: 1, tokens: 1 });
      }
      await db((d) => d.delete(jobs).where(inArray(jobs.organizationId, workspaces)));
      await db((d) =>
        d
          .delete(billingSubscriptions)
          .where(eq(billingSubscriptions.providerSubscriptionId, `sub_${tag}-unused-subscription`)),
      );
    });

    it("racing a confirmation, whoever locks the account first wins and the other does nothing", async () => {
      for (const first of ["confirm", "replace"] as const) {
        const row = await unusedRow(`race-${first}`);
        const confirm = () =>
          run(takeOverUnverified({ userId: row.id, email: row.email, password: { hash: "new" } }));
        const { confirmed, replaced } = await db((d) =>
          d.transaction(async (tx) => {
            await tx.select().from(user).where(eq(user.id, row.id)).for("update");
            if (first === "confirm") {
              const confirmed = confirm();
              await untilWaiting(tx, 1);
              const replaced = remove(row);
              await untilWaiting(tx, 2);
              return { confirmed: { done: confirmed }, replaced: { done: replaced } };
            }
            const replaced = remove(row);
            await untilWaiting(tx, 1);
            const confirmed = confirm();
            await untilWaiting(tx, 2);
            return { confirmed: { done: confirmed }, replaced: { done: replaced } };
          }),
        );
        if (first === "confirm") {
          expect(await confirmed.done).toBe(true);
          expect(await replaced.done).toBeNull();
          expect(await left(row)).toMatchObject({ users: 1, passwords: 1, workspaces: 1 });
          expect((await state(row.id)).user?.emailVerified).toBe(true);
        } else {
          expect(await replaced.done).toEqual({ userId: row.id, deleted: true });
          expect(await confirmed.done).toBe(false);
          expect(await left(row)).toEqual(nothing);
        }
      }
    });

    it("sees a session committed while it waited", async () => {
      const row = await unusedRow("session");
      const { done } = await db((d) =>
        d.transaction(async (tx) => {
          await tx.insert(session).values({
            id: `${row.id}-s`,
            token: `${row.id}-t`,
            userId: row.id,
            expiresAt: new Date(Date.now() + 3_600_000),
            updatedAt: new Date(),
          });
          const done = remove(row);
          await untilWaiting(tx, 1);
          return { done };
        }),
      );
      expect(await done).toEqual({ userId: row.id, deleted: false });
      expect(await left(row)).toEqual(everything);
    });

    it("gives up without waiting when the workspace is in use", async () => {
      const row = await unusedRow("busy");
      const exit = await db((d) =>
        d.transaction(async (tx) => {
          await tx
            .select()
            .from(organization)
            .where(eq(organization.id, row.organizationId))
            .for("update");
          return runtime.runPromiseExit(deleteUnusedUnverified(row.email));
        }),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      expect(await left(row)).toEqual(everything);
    });

    it("leaves everything in place when the last delete fails", async () => {
      const row = await unusedRow("fails");
      const fn = `takeover_fail_${Date.now()}`;
      await db(async (d) => {
        await d.execute(
          sql.raw(`create function ${fn}() returns trigger language plpgsql as $$
            begin if old.id = '${row.id}' then raise exception 'blocked'; end if; return old; end $$`),
        );
        await d.execute(
          sql.raw(
            `create trigger ${fn} before delete on "user" for each row execute function ${fn}()`,
          ),
        );
      });
      try {
        const exit = await runtime.runPromiseExit(deleteUnusedUnverified(row.email));
        expect(Exit.isFailure(exit)).toBe(true);
        expect(await left(row)).toEqual(everything);
      } finally {
        await db(async (d) => {
          await d.execute(sql.raw(`drop trigger if exists ${fn} on "user"`));
          await d.execute(sql.raw(`drop function if exists ${fn}()`));
        });
      }
    });
  });
});
