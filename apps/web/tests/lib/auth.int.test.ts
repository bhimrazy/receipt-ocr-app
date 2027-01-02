/**
 * Better Auth against real Postgres. Skipped unless INTEGRATION=1; run with
 * `bun run --filter @receipt-ocr/web test:int` after `bun run db:migrate`,
 * with DATABASE_URL and BETTER_AUTH_SECRET set.
 */
import {
  account,
  and,
  billingSubscriptions,
  createDb,
  eq,
  jobs,
  member,
  organization,
  receipts,
  session,
  sql,
  user,
  verification,
} from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { APIError } from "better-auth/api";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { cheapPasswords } from "../cheap-passwords";

const enabled = process.env.INTEGRATION === "1";
const sent: SendEmailInput[] = [];

vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    sent.push(input);
    return { delivered: true };
  },
}));

const tag = `int-auth-${Date.now()}`;
const email = `${tag}@example.com`;
const password = "int-password-123";
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

describe.skipIf(!enabled)("Better Auth hardening against Postgres", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let cookie: string;
  let userId: string;

  beforeAll(async () => {
    await cheapPasswords();
    ({ auth } = await import("@/lib/auth"));
    const signUp = await auth.api.signUpEmail({
      body: { email, password, name: "<b>Int</b> Tester" },
      returnHeaders: true,
    });
    userId = signUp.response.user.id;
    // Only the session token is needed; the cookie cache is off.
    cookie = signUp.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .filter((c) => c?.includes("session_token="))
      .join("; ");
    // A free plan allows one (personal) workspace; creating a second needs pro.
    await db.update(user).set({ plan: "pro" }).where(eq(user.id, userId));
  });

  afterAll(async () => {
    await db.delete(organization).where(sql`${organization.slug} like ${`${tag}%`}`);
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (row) {
      await db.delete(jobs).where(eq(jobs.userId, row.id));
      await db.execute(
        sql`delete from organization where id in (select organization_id from member where user_id = ${row.id})`,
      );
      await db.delete(user).where(eq(user.id, row.id));
    }
  });

  const status = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return 200;
    } catch (error) {
      if (error instanceof APIError) return error.statusCode;
      throw error;
    }
  };

  // With verification required the welcome waits for afterEmailVerification, which needs a mailbox.
  it.skipIf(process.env.AUTH_REQUIRE_EMAIL_VERIFICATION !== "false")(
    "queues exactly one welcome email job when sign-up needs no verification",
    async () => {
      const { queueWelcomeEmail } = await import("@/lib/welcome");
      await queueWelcomeEmail(userId);
      const rows = await db.select().from(jobs).where(eq(jobs.userId, userId));
      expect(rows.filter((j) => j.kind === "email.welcome")).toHaveLength(1);
    },
  );

  it("P1-1: the personal workspace built from a hostile display name is plain text", async () => {
    const [org] = await db
      .execute<{ name: string }>(
        sql`select o.name from organization o join member m on m.organization_id = o.id where m.user_id = ${userId}`,
      )
      .then((r) => r.rows);
    expect(org?.name).toBe("bInt/b Tester's Workspace");
  });

  it("P1-1: rejects markup and over-long workspace names on create and update with 400", async () => {
    const headers = new Headers({ cookie });
    const create = (name: string, slug: string) =>
      auth.api.createOrganization({ headers, body: { name, slug: `${tag}-${slug}` } });
    expect(await status(create('Acme</strong><h1 style="color:red">locked</h1>', "a"))).toBe(400);
    expect(await status(create("x".repeat(81), "b"))).toBe(400);
    expect(await status(create("  Acme Books  ", "c"))).toBe(200);
    const [created] = await db
      .select()
      .from(organization)
      .where(eq(organization.slug, `${tag}-c`));
    expect(created?.name).toBe("Acme Books");

    const update = (name: string) =>
      auth.api.updateOrganization({
        headers,
        body: { organizationId: created!.id, data: { name } },
      });
    expect(await status(update("Acme</strong><h1>Your account is locked</h1>"))).toBe(400);
    expect(await status(update("x".repeat(20_000)))).toBe(400);
    expect(await status(update("Acme Ltd"))).toBe(200);
  });

  it("P2-2: stores reset tokens hashed, and the emailed link still works", async () => {
    sent.length = 0;
    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
    const link = sent.at(-1)?.text.match(/https?:\/\/\S+/)?.[0];
    const token = link && new URL(link).pathname.split("/").at(-1);
    expect(token).toBeTruthy();
    const rows = await db.select({ identifier: verification.identifier }).from(verification);
    expect(rows.some((row) => row.identifier.includes(token!))).toBe(false);
    expect(
      await status(
        auth.api.resetPassword({ body: { token: token!, newPassword: `${password}-2` } }),
      ),
    ).toBe(200);
  });

  it("caps reset emails per address and still answers like an unknown address", async () => {
    const other = `${tag}-limit@example.com`;
    const created = await auth.api.signUpEmail({ body: { email: other, password, name: "Limit" } });
    sent.length = 0;
    for (let i = 0; i < 5; i++) {
      const res = await auth.api.requestPasswordReset({
        body: { email: other, redirectTo: "/reset-password" },
      });
      expect(res.status).toBe(true);
    }
    expect(sent.filter((mail) => mail.to === other)).toHaveLength(3);
    const unknown = await auth.api.requestPasswordReset({
      body: { email: `${tag}-nobody@example.com`, redirectTo: "/reset-password" },
    });
    expect(unknown.status).toBe(true);
    await db.execute(
      sql`delete from organization where id in (select organization_id from member where user_id = ${created.user.id})`,
    );
    await db.delete(user).where(eq(user.id, created.user.id));
  });

  it("stores no Google or GitHub tokens on link, re-link or sign-in", async () => {
    const ctx = await auth.$context;
    const expiresAt = new Date(Date.now() + 3_600_000);
    const tokens = {
      accessToken: "ya29.access",
      refreshToken: "1//refresh",
      idToken: "eyJ.id.token",
      accessTokenExpiresAt: expiresAt,
      refreshTokenExpiresAt: expiresAt,
    };
    const created = await ctx.internalAdapter.createAccount({
      userId,
      providerId: "google",
      accountId: `${tag}-google`,
      scope: "openid,email",
      ...tokens,
    });
    await ctx.internalAdapter.updateAccount(created.id, {
      ...tokens,
      scope: "openid,email,profile",
    });
    const [row] = await db.select().from(account).where(eq(account.id, created.id));
    expect(row).toMatchObject({
      accountId: `${tag}-google`,
      scope: "openid,email,profile",
      accessToken: null,
      refreshToken: null,
      idToken: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
    });
    // A plain sign-in writes nothing to the account row; a re-link still goes through the update hook.
    expect(auth.options.account?.updateAccountOnSignIn).toBe(false);
    const [credential] = await db
      .select({ password: account.password })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, "credential")));
    expect(credential?.password).toBeTruthy();
    await db.delete(account).where(eq(account.id, created.id));
  });

  it("answers 404 on the endpoints that hand out provider tokens", async () => {
    const call = (path: string, method = "GET") =>
      auth.handler(
        new Request(`${origin}/api/auth${path}`, {
          method,
          headers: { cookie, origin, "content-type": "application/json" },
          ...(method === "POST" ? { body: JSON.stringify({ providerId: "google" }) } : {}),
        }),
      );
    for (const path of ["/get-access-token", "/refresh-token", "/account-info"]) {
      expect((await call(path, "POST")).status, path).toBe(404);
      expect((await call(path)).status, path).toBe(404);
    }
    expect((await call("/list-accounts")).status).not.toBe(404);
  });

  it("GHSA-c85h: refuses role lists and stores padded roles trimmed", async () => {
    // The reset above revoked earlier sessions; sign in with the new password.
    const signIn = await auth.api.signInEmail({
      body: { email, password: `${password}-2` },
      returnHeaders: true,
    });
    cookie = signIn.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .filter((c) => c?.includes("session_token="))
      .join("; ");
    const headers = new Headers({ cookie });
    // Comped to Pro above, the user owns their personal workspace and "Acme Books": the
    // Pro cap of 2. A third is refused on the server, saying why.
    const third = auth.api.createOrganization({
      headers,
      body: { name: "Roles", slug: `${tag}-roles` },
    });
    await expect(third).rejects.toMatchObject({
      status: "FORBIDDEN",
      body: { message: expect.stringContaining("the most on Pro") },
    });
    const [org] = await db
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, `${tag}-c`));
    const invite = (role: string) =>
      auth.api.createInvitation({
        headers,
        body: { organizationId: org!.id, email: `${tag}-x@example.com`, role: role as "member" },
      });
    // Padding doesn't skip the step-up that granting owner needs.
    for (const role of ["owner", " owner", "admin, owner"]) {
      await expect(invite(role)).rejects.toMatchObject({ body: { code: "STEP_UP_REQUIRED" } });
    }
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(eq(session.userId, userId));
    expect(await status(invite("admin, owner"))).toBe(400);
    // 1.7.16+ trims roles before our hook, so padding can no longer smuggle in a different role.
    const padded = await invite(" owner");
    expect(padded.role).toBe("owner");
    expect(await status(invite("member"))).toBe(200);
  });

  it("refuses an invitation past the Free member limit, counting pending ones", async () => {
    const boss = `${tag}-seats@example.com`;
    const signUp = await auth.api.signUpEmail({
      body: { email: boss, password, name: "Seats" },
      returnHeaders: true,
    });
    const headers = new Headers({
      cookie: signUp.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .filter((c) => c?.includes("session_token="))
        .join("; "),
    });
    const [personal] = await db
      .select({ id: member.organizationId })
      .from(member)
      .where(eq(member.userId, signUp.response.user.id));
    const invite = (to: string) =>
      auth.api.createInvitation({
        headers,
        body: { organizationId: personal!.id, email: `${tag}-${to}@example.com`, role: "member" },
      });
    // The owner plus one pending invitation fill Free's 2.
    expect(await status(invite("one"))).toBe(200);
    await expect(invite("two")).rejects.toMatchObject({
      status: "FORBIDDEN",
      body: { message: expect.stringContaining("Free workspaces have up to 2 members") },
    });
    // Re-inviting someone already invited replaces that invitation, so it still goes out.
    expect(await status(invite("one"))).toBe(200);
    await db.delete(organization).where(eq(organization.id, personal!.id));
    await db.delete(user).where(eq(user.id, signUp.response.user.id));
  });

  it("M3: locks sign-in per address after 10 attempts, atomically, the same for unknown addresses", async () => {
    const victim = `${tag}-victim@example.com`;
    const ghost = `${tag}-ghost@example.com`;
    const created = await auth.api.signUpEmail({ body: { email: victim, password, name: "V" } });
    const attempt = (address: string, pass: string) =>
      auth.api.signInEmail({ body: { email: address, password: pass } });
    const bodyOf = async (promise: Promise<unknown>) => {
      try {
        await promise;
        return null;
      } catch (error) {
        return error instanceof APIError
          ? { code: error.statusCode, message: error.message }
          : error;
      }
    };
    // 15 parallel wrong guesses: at most 10 reach the password check (401), the rest are 429.
    for (const address of [victim, ghost]) {
      const codes = await Promise.all(
        Array.from({ length: 15 }, () => status(attempt(address, "wrong-password-1"))),
      );
      expect(codes.filter((code) => code === 401)).toHaveLength(10);
      expect(codes.filter((code) => code === 429)).toHaveLength(5);
    }
    const lockedKnown = await bodyOf(attempt(victim, password));
    const lockedUnknown = await bodyOf(attempt(ghost, password));
    expect(lockedKnown).toEqual({ code: 429, message: expect.any(String) });
    expect(lockedKnown).toEqual(lockedUnknown);
    // Not permanent: ageing the counter past the window reopens sign-in.
    await db
      .execute(
        sql`update app_rate_limits set window_start = window_start - ${16 * 60 * 1000} where key like 'signin-fail:%'`,
      )
      .then((r) => r.rows);
    // The real password then clears the count, so a fresh budget of wrong guesses follows.
    expect(await status(attempt(victim, password))).toBe(200);
    for (let i = 0; i < 9; i++) expect(await status(attempt(victim, "wrong-password-1"))).toBe(401);
    expect(await status(attempt(victim, password))).toBe(200);
    await db.execute(
      sql`delete from organization where id in (select organization_id from member where user_id = ${created.user.id})`,
    );
    await db.delete(user).where(eq(user.id, created.user.id));
    await db.execute(sql`delete from app_rate_limits where key like 'signin-fail:%'`);
  });

  it("guards the admin plugin endpoints: no last-admin demotion, no banning or removing admins", async () => {
    const make = async (name: string, role: string) => {
      const created = await auth.api.signUpEmail({
        body: { email: `${tag}-${name}@example.com`, password, name },
        returnHeaders: true,
      });
      await db
        .update(user)
        .set({ role, emailVerified: true })
        .where(eq(user.id, created.response.user.id));
      const signIn = await auth.api.signInEmail({
        body: { email: `${tag}-${name}@example.com`, password },
        returnHeaders: true,
      });
      const cookie = signIn.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .filter((c) => c?.includes("session_token="))
        .join("; ");
      return { id: created.response.user.id, headers: new Headers({ cookie }) };
    };
    const a = await make("adm-a", "admin");
    const b = await make("adm-b", "admin");
    const plain = await make("adm-plain", "user");
    // Admin mutations need a passed factor check first; two-factor.int.test.ts covers passing one.
    await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, a.id));
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "totp" })
      .where(eq(session.userId, a.id));
    // Isolate from admins other tests or a shared database may hold.
    await db
      .execute(
        sql`update "user" set banned = true where role like '%admin%' and id not in (${a.id}, ${b.id})`,
      )
      .then((r) => r.rows);
    const setRole = (actor: typeof a, userId: string, role: string) =>
      auth.api.setRole({ headers: actor.headers, body: { userId, role: role as "user" } });
    expect(await status(setRole(a, a.id, "user"))).toBe(403);
    expect(await status(auth.api.banUser({ headers: a.headers, body: { userId: b.id } }))).toBe(
      403,
    );
    expect(await status(auth.api.removeUser({ headers: a.headers, body: { userId: b.id } }))).toBe(
      403,
    );
    // Ordinary users are still manageable.
    expect(await status(setRole(a, plain.id, "admin"))).toBe(200);
    expect(await status(setRole(a, plain.id, "user"))).toBe(200);
    // Last admin: with the actor itself no longer counted (banned after signing in), demoting the
    // other admin would leave none.
    await db.update(user).set({ banned: true }).where(eq(user.id, a.id));
    const lastAdmin = await auth.api
      .setRole({ headers: a.headers, body: { userId: b.id, role: "user" } })
      .catch((error: unknown) => error);
    expect(lastAdmin).toBeInstanceOf(APIError);
    expect((lastAdmin as APIError).message).toMatch(/last admin/);
    const [still] = await db.select({ role: user.role }).from(user).where(eq(user.id, b.id));
    expect(still?.role).toBe("admin");
    for (const id of [a.id, b.id, plain.id]) {
      await db.execute(
        sql`delete from organization where id in (select organization_id from member where user_id = ${id})`,
      );
      await db.delete(user).where(eq(user.id, id));
    }
  });

  it("M3: caps password-change attempts per user", async () => {
    // Past the step-up gate, which refuses before the cap counts.
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(eq(session.userId, userId));
    const headers = new Headers({ cookie });
    const change = () =>
      auth.api.changePassword({
        headers,
        body: { currentPassword: "wrong-password-1", newPassword: `${password}-9` },
      });
    const results: number[] = [];
    for (let i = 0; i < 11; i++) results.push(await status(change()));
    expect(results.slice(0, 10).every((code) => code !== 429)).toBe(true);
    expect(results[10]).toBe(429);
    await db.execute(sql`delete from app_rate_limits where key = ${`pwchange:${userId}`}`);
  });

  // Last: it deletes this user's sessions.
  it("M-A: the buyer of a charging subscription can't be removed, demoted or leave", async () => {
    const sessionCookie = (headers: Headers) =>
      headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .filter((c) => c?.includes("session_token="))
        .join("; ");
    const ownerHeaders = new Headers({ cookie });
    const buyerEmail = `${tag}-buyer@example.com`;
    const buyerUp = await auth.api.signUpEmail({
      body: { email: buyerEmail, password, name: "Pat Payer" },
      returnHeaders: true,
    });
    const buyerHeaders = new Headers({ cookie: sessionCookie(buyerUp.headers) });
    const buyerId = buyerUp.response.user.id;

    const orgId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    await db
      .insert(organization)
      .values({ id: orgId, name: "Pays", slug: `${tag}-pays`, createdAt: new Date() });
    await db.insert(member).values([
      {
        id: crypto.randomUUID(),
        organizationId: orgId,
        userId,
        role: "owner",
        createdAt: new Date(),
      },
      {
        id: memberId,
        organizationId: orgId,
        userId: buyerId,
        role: "owner",
        createdAt: new Date(),
      },
    ]);
    const subscriptionId = `sub_${tag}`;
    await db.insert(billingSubscriptions).values({
      organizationId: orgId,
      userId: buyerId,
      provider: "paddle",
      providerSubscriptionId: subscriptionId,
      providerCustomerId: `ctm_${tag}`,
      status: "active",
      plan: "pro",
      providerUpdatedAt: new Date(),
    });

    const message = async (promise: Promise<unknown>) => {
      try {
        await promise;
        return "ok";
      } catch (error) {
        return error instanceof APIError ? String(error.body?.message) : String(error);
      }
    };
    const cancelHint = "Cancel the subscription in Plan and billing, or let it end, before";
    expect(
      await message(
        auth.api.updateMemberRole({
          headers: ownerHeaders,
          body: { organizationId: orgId, memberId, role: "admin" },
        }),
      ),
    ).toBe(`Pat Payer pays for Pro on this workspace. ${cancelHint} changing their role.`);
    expect(
      await message(
        auth.api.removeMember({
          headers: ownerHeaders,
          body: { organizationId: orgId, memberIdOrEmail: memberId },
        }),
      ),
    ).toBe(`Pat Payer pays for Pro on this workspace. ${cancelHint} removing them.`);
    expect(
      await message(
        auth.api.leaveOrganization({ headers: buyerHeaders, body: { organizationId: orgId } }),
      ),
    ).toBe(`You pay for Pro on this workspace. ${cancelHint} leaving.`);

    // Once it can't charge any more, the same actions go through.
    await db
      .update(billingSubscriptions)
      .set({ status: "canceled" })
      .where(eq(billingSubscriptions.providerSubscriptionId, subscriptionId));
    expect(
      await message(
        auth.api.leaveOrganization({ headers: buyerHeaders, body: { organizationId: orgId } }),
      ),
    ).toBe("ok");
    await db
      .delete(billingSubscriptions)
      .where(eq(billingSubscriptions.providerSubscriptionId, subscriptionId));
    await db.delete(user).where(eq(user.id, buyerId));
  });

  it("deleting a workspace queues its files' deletion with the rows, and neither when the delete fails", async () => {
    const headers = new Headers({ cookie });
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(eq(session.userId, userId));
    const workspace = async (name: string) => {
      const id = crypto.randomUUID();
      await db
        .insert(organization)
        .values({ id, name, slug: `${tag}-${name}`, createdAt: new Date() });
      await db.insert(member).values({
        id: crypto.randomUUID(),
        organizationId: id,
        userId,
        role: "owner",
        createdAt: new Date(),
      });
      const key = `${tag}/${name}.jpg`;
      await db.insert(receipts).values({
        organizationId: id,
        userId,
        status: "failed",
        fileName: `${name}.jpg`,
        imageObjectKey: key,
      });
      return { id, key };
    };
    const deleteJobs = (organizationId: string) =>
      db
        .select({ payload: jobs.payload })
        .from(jobs)
        .where(and(eq(jobs.kind, "storage.delete"), eq(jobs.organizationId, organizationId)));
    const exists = async (organizationId: string) =>
      (await db.select().from(organization).where(eq(organization.id, organizationId))).length;

    const { setProductEventSender } = await import("@/lib/telemetry/analytics");
    const events: unknown[] = [];
    setProductEventSender((event) => events.push(event));
    const gone = await workspace("gone");
    await auth.api.deleteOrganization({ headers, body: { organizationId: gone.id } });
    // The owner is on Pro in these tests.
    const event = {
      name: "workspace_deleted",
      userId,
      workspaceId: gone.id,
      props: { plan: "pro", receipts: 1, workspace_id: gone.id },
    };
    expect(events).toEqual([event]);
    expect(await exists(gone.id)).toBe(0);
    expect(await deleteJobs(gone.id)).toEqual([{ payload: { keys: [gone.key] } }]);

    const kept = await workspace("kept");
    const fn = `auth_fail_${Date.now()}`;
    // On receipts: they are deleted in batches before the organization row.
    await db.execute(
      sql.raw(`create function ${fn}() returns trigger language plpgsql as $$
        begin if old.organization_id = '${kept.id}' then raise exception 'blocked'; end if; return old; end $$`),
    );
    await db.execute(
      sql.raw(
        `create trigger ${fn} before delete on receipts for each row execute function ${fn}()`,
      ),
    );
    try {
      await expect(
        auth.api.deleteOrganization({ headers, body: { organizationId: kept.id } }),
      ).rejects.toThrow();
    } finally {
      setProductEventSender(undefined);
      await db.execute(sql.raw(`drop trigger if exists ${fn} on receipts`));
      await db.execute(sql.raw(`drop function if exists ${fn}()`));
    }
    expect(events).toEqual([event]);
    expect(await exists(kept.id)).toBe(1);
    expect(await deleteJobs(kept.id)).toEqual([]);
    await db.delete(jobs).where(eq(jobs.organizationId, gone.id));
  });

  it("words the refusal for the owner when a subscription starts while the workspace is being deleted", async () => {
    const headers = new Headers({ cookie });
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(eq(session.userId, userId));
    const id = crypto.randomUUID();
    await db
      .insert(organization)
      .values({ id, name: "late", slug: `${tag}-late`, createdAt: new Date() });
    await db.insert(member).values({
      id: crypto.randomUUID(),
      organizationId: id,
      userId,
      role: "owner",
      createdAt: new Date(),
    });
    const { runtime } = await import("@/lib/runtime");
    const original = runtime.runPromiseExit;
    const exits: string[] = [];
    // The first check has passed by the time core deletes.
    const spy = vi.spyOn(runtime, "runPromiseExit").mockImplementation(async (effect, options) => {
      await db
        .insert(billingSubscriptions)
        .values({
          organizationId: id,
          userId,
          provider: "paddle",
          providerSubscriptionId: `sub_${tag}_late`,
          providerCustomerId: `ctm_${tag}_late`,
          status: "active",
          plan: "pro",
          providerUpdatedAt: new Date(),
        })
        .onConflictDoNothing();
      const exit = await original.call(runtime, effect, options);
      exits.push(exit._tag);
      return exit as never;
    });
    try {
      await expect(
        auth.api.deleteOrganization({ headers, body: { organizationId: id } }),
      ).rejects.toMatchObject({
        statusCode: 400,
        body: { message: expect.stringMatching(/^Cancel this workspace's Pro subscription/) },
      });
    } finally {
      spy.mockRestore();
    }
    expect(exits).toEqual(["Failure"]);
    await db.delete(billingSubscriptions).where(eq(billingSubscriptions.organizationId, id));
    await db.delete(organization).where(eq(organization.id, id));
  });

  const verifiedUser = async (name: string) => {
    const created = await auth.api.signUpEmail({
      body: { email: `${tag}-${name}@example.com`, password, name },
    });
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, created.user.id));
    return { id: created.user.id, email: `${tag}-${name}@example.com` };
  };
  const googleAccounts = (id: string) =>
    db
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, id), eq(account.providerId, "google")));

  it("sends a new user's country before signed_up", async () => {
    const { setPersonSender, setProductEventSender } = await import("@/lib/telemetry/analytics");
    const calls: unknown[] = [];
    vi.stubEnv("VERCEL", "1");
    setPersonSender((id, properties) => calls.push([id, properties]));
    setProductEventSender((event) => calls.push([event.userId, event.name]));
    const address = `${tag}-country@example.com`;
    try {
      const res = await auth.handler(
        new Request(`${origin}/api/auth/sign-up/email`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin,
            "x-forwarded-for": "10.78.0.1",
            "x-vercel-ip-country": "NP",
          },
          body: JSON.stringify({ email: address, password, name: "New" }),
        }),
      );
      expect(res.status).toBe(200);
      const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, address));
      expect(calls).toEqual([
        [row!.id, { $geoip_country_code: "NP" }],
        [row!.id, "signed_up"],
      ]);
    } finally {
      setPersonSender(undefined);
      setProductEventSender(undefined);
      vi.unstubAllEnvs();
      await db.execute(
        sql`delete from organization where id in (select m.organization_id from member m join "user" u on u.id = m.user_id where u.email = ${address})`,
      );
      await db.delete(user).where(eq(user.email, address));
    }
  });

  it("refuses to link Google to an existing account at sign-in, and links it from Settings", async () => {
    const { handleOAuthUserInfo, linkOAuthAccount } = await import("better-auth/oauth2");
    const ctx = { context: await auth.$context } as never;
    const owner = await verifiedUser("oauth-owner");
    const userInfo = { id: `${tag}-g`, email: owner.email, name: "Owner", emailVerified: true };
    const googleAccount = { providerId: "google", accountId: `${tag}-g` };

    const signIn = await handleOAuthUserInfo(ctx, {
      userInfo,
      account: googleAccount,
      callbackURL: "/app",
    });
    expect(signIn.error).toBe("account not linked");
    expect(signIn.data).toBeNull();
    expect(await googleAccounts(owner.id)).toHaveLength(0);

    const linked = await linkOAuthAccount(ctx, {
      link: { userId: owner.id, email: owner.email },
      account: googleAccount,
      userInfo,
    } as never);
    expect(linked).toEqual({ linked: true });
    expect(await googleAccounts(owner.id)).toHaveLength(1);
    await db.delete(user).where(eq(user.id, owner.id));
  });

  it("Better Auth itself gives an unconfirmed user no session through a provider", async () => {
    const { handleOAuthUserInfo } = await import("better-auth/oauth2");
    const context = await auth.$context;
    // CI configures no provider; the entry carries the flag `socialProviderOptions` sets.
    const ctx = {
      context: {
        ...context,
        socialProviders: [{ id: "github", options: { requireEmailVerification: true } }],
      },
    } as never;
    const providerEmail = `${tag}-gh-unverified@example.com`;
    const result = await handleOAuthUserInfo(ctx, {
      userInfo: {
        id: `${tag}-gh`,
        email: providerEmail,
        name: "Unconfirmed",
        emailVerified: false,
      },
      account: { providerId: "github", accountId: `${tag}-gh` },
      callbackURL: "/app",
    });
    const [row] = await db
      .select({ id: user.id, emailVerified: user.emailVerified })
      .from(user)
      .where(eq(user.email, providerEmail));
    const sessions = row ? await db.select().from(session).where(eq(session.userId, row.id)) : [];
    if (row) await db.delete(user).where(eq(user.id, row.id));
    expect(result.error).toBe("email_not_verified");
    expect(result.data).toBeNull();
    expect(row?.emailVerified).toBe(false);
    expect(sessions).toHaveLength(0);
  });

  it("a confirmation link signs in a user without a second factor, but not one with TOTP", async () => {
    const { createEmailVerificationToken } = await import("better-auth/api");
    const { secret } = await auth.$context;
    const verify = async (name: string, twoFactorEnabled: boolean) => {
      const created = await auth.api.signUpEmail({
        body: { email: `${tag}-${name}@example.com`, password, name },
      });
      const id = created.user.id;
      await db.update(user).set({ emailVerified: false, twoFactorEnabled }).where(eq(user.id, id));
      await db.delete(session).where(eq(session.userId, id));
      const token = await createEmailVerificationToken(
        secret,
        `${tag}-${name}@example.com`,
        undefined,
        3600,
        { userId: id },
      );
      const response = await auth.api.verifyEmail({
        query: { token, callbackURL: "/sign-in?redirect=%2Fapp%2Fhistory" },
        asResponse: true,
      });
      const [row] = await db
        .select({ emailVerified: user.emailVerified })
        .from(user)
        .where(eq(user.id, id));
      const sessions = await db.select().from(session).where(eq(session.userId, id));
      await db.delete(user).where(eq(user.id, id));
      return { response, verified: row?.emailVerified, sessions: sessions.length };
    };

    const plain = await verify("verify-plain", false);
    expect(plain.verified).toBe(true);
    expect(plain.sessions).toBe(1);
    expect(plain.response.headers.get("location")).toBe("/sign-in?redirect=%2Fapp%2Fhistory");

    const withTotp = await verify("verify-totp", true);
    expect(withTotp.verified).toBe(true);
    expect(withTotp.sessions).toBe(0);
    expect(withTotp.response.status).toBe(302);
    expect(withTotp.response.headers.get("location")).toBe(
      "/sign-in?redirect=%2Fapp%2Fhistory&verified=1",
    );
    expect(withTotp.response.headers.getSetCookie().join()).not.toContain("session_token=");
  });

  it("only the renewal POST moves a session on, and never one that isn't remembered", async () => {
    const own = `${tag}-renewal@example.com`;
    const created = await auth.api.signUpEmail({ body: { email: own, password, name: "Renewal" } });
    const ownId = created.user.id;
    const signIn = async (rememberMe: boolean) => {
      const { headers } = await auth.api.signInEmail({
        body: { email: own, password, rememberMe },
        returnHeaders: true,
      });
      return headers
        .getSetCookie()
        .map((c) => c.split(";")[0]!)
        .join("; ");
    };
    const renew = async (sessionCookies: string) => {
      const response = await auth.handler(
        new Request(`${origin}/api/auth/get-session`, {
          method: "POST",
          headers: { cookie: sessionCookies, origin, "content-type": "application/json" },
          body: "{}",
        }),
      );
      expect(response.status).toBe(200);
      return response.headers.getSetCookie().join();
    };
    const [remembered, browserOnly] = [await signIn(true), await signIn(false)];
    const expiresAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await db.update(session).set({ expiresAt }).where(eq(session.userId, ownId));
    const read = async (sessionCookies: string) =>
      (await auth.api.getSession({
        headers: new Headers({ cookie: sessionCookies }),
      })) as import("@/lib/auth").Session | null;

    const due = await read(remembered);
    expect(due).toMatchObject({ needsRefresh: true, session: { expiresAt } });
    await auth.api.listSessions({ headers: new Headers({ cookie: remembered }) });
    expect((await read(remembered))?.session.expiresAt).toEqual(expiresAt);

    const kept = await read(browserOnly);
    expect(kept?.session.expiresAt).toEqual(expiresAt);
    expect(kept?.needsRefresh).toBeUndefined();
    expect(await renew(browserOnly)).not.toContain("session_token=");
    expect((await read(browserOnly))?.session.expiresAt).toEqual(expiresAt);

    expect(await renew(remembered)).toMatch(/session_token=[^;]+; Max-Age=604800/);
    expect((await read(remembered))!.session.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 6.9 * 24 * 60 * 60 * 1000,
    );
    await db.delete(user).where(eq(user.id, ownId));
  });

  it("a revoked session stops working on auth endpoints at once (cookie cache off)", async () => {
    await db.delete(session).where(eq(session.userId, userId));
    const headers = new Headers({ cookie });
    expect(await auth.api.getSession({ headers })).toBeNull();
    expect(await status(auth.api.listOrganizations({ headers }))).toBe(401);
  });
});
