/**
 * `takeOverUnverified` against real Postgres. Skipped unless INTEGRATION=1.
 */
import { account, eq, passkey, session, twoFactor, user, verification } from "@receipt-ocr/db";
import { Effect, ManagedRuntime } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import { AppLayer, type AppServices } from "../src/index";
import { takeOverUnverified } from "../src/account-takeover";
import { Db } from "../src/services";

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
    await d.insert(user).values({ id, name: "Stranger", email, emailVerified });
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
        .select({ name: user.name, emailVerified: user.emailVerified })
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

describe.skipIf(!enabled)("takeOverUnverified against Postgres", () => {
  afterAll(async () => {
    for (const id of created) await db((d) => d.delete(user).where(eq(user.id, id)));
    await runtime.dispose();
  });

  it("removes every earlier way in, sets the new password and confirms the address", async () => {
    const row = await claimedRow("strip");
    const took = await run(
      takeOverUnverified({
        ...{ userId: row.id, email: row.email },
        password: { hash: "new" },
        name: "Owner",
      }),
    );
    expect(took).toBe(true);
    expect(await state(row.id)).toEqual({
      user: { name: "Owner", emailVerified: true },
      accounts: [{ providerId: "credential", password: "new" }],
      sessions: 0,
      passkeys: 0,
      factors: 0,
      tokens: 0,
    });
  });

  it("keeps the password a reset just set", async () => {
    const row = await claimedRow("keep");
    expect(
      await run(takeOverUnverified({ userId: row.id, email: row.email, password: "keep" })),
    ).toBe(true);
    const after = await state(row.id);
    expect(after.accounts).toEqual([{ providerId: "credential", password: "old" }]);
    expect(after.user).toEqual({ name: "Stranger", emailVerified: true });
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
});
