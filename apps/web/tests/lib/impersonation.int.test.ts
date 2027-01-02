/**
 * Impersonation sessions against real Better Auth and Postgres: the 1-hour cap holds without the
 * browser's dont_remember cookie, and every path that ends a user's access or credentials also
 * ends the sessions they started as someone else. Skipped unless INTEGRATION=1.
 */
import { createDb, eq, inArray, session, sql, user } from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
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

const tag = `int-imp-${Date.now()}`;
const password = "int-password-123";
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const HOUR = 60 * 60 * 1000;

const sessionCookie = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .filter((c) => c.includes("session_token=") && !c.endsWith("="))
    .join("; ");

describe.skipIf(!enabled)("impersonation sessions", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let core: typeof import("@receipt-ocr/core");
  let runtime: typeof import("@/lib/runtime").runtime;
  const created: string[] = [];
  let actor: Awaited<ReturnType<typeof newUser>>;
  let customer: Awaited<ReturnType<typeof newUser>>;

  async function newUser(name: string, role = "user") {
    const email = `${tag}-${name}@example.com`;
    const res = await auth.api.signUpEmail({ body: { email, password, name } });
    created.push(res.user.id);
    await db.update(user).set({ role, emailVerified: true }).where(eq(user.id, res.user.id));
    const signIn = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
    const cookie = sessionCookie(signIn.headers);
    // A passed check this session, by a method the user has: admins never get the email one.
    await db
      .update(user)
      .set({ twoFactorEnabled: role === "admin" })
      .where(eq(user.id, res.user.id));
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: role === "admin" ? "totp" : "email" })
      .where(eq(session.userId, res.user.id));
    return { id: res.user.id, email, cookie, headers: new Headers({ cookie }) };
  }

  const call = (cookie: string, path: string, body?: unknown) =>
    auth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );

  /** A session row as Better Auth's impersonate-user writes it. */
  async function seed(impersonatedBy: string, createdAt = new Date()) {
    const id = `${tag}-s-${crypto.randomUUID()}`;
    await db.insert(session).values({
      id,
      token: id,
      userId: customer.id,
      impersonatedBy,
      authMethod: "impersonation",
      createdAt,
      expiresAt: new Date(createdAt.getTime() + HOUR),
    });
    return id;
  }

  const alive = async (id: string) =>
    (await db.select({ id: session.id }).from(session).where(eq(session.id, id))).length === 1;

  beforeAll(async () => {
    await cheapPasswords();
    ({ auth } = await import("@/lib/auth"));
    ({ runtime } = await import("@/lib/runtime"));
    core = await import("@receipt-ocr/core");
    actor = await newUser("actor", "admin");
    customer = await newUser("customer");
  }, 60_000);

  afterAll(async () => {
    await db.delete(session).where(sql`${session.id} like ${`${tag}%`}`);
    for (const id of created) {
      await db.execute(
        sql`delete from organization where id in (select organization_id from member where user_id = ${id})`,
      );
    }
    await db.delete(user).where(inArray(user.id, created));
  });

  it("never slides past an hour, even without the dont_remember cookie", async () => {
    const started = await auth.api.impersonateUser({
      headers: actor.headers,
      body: { userId: customer.id },
      returnHeaders: true,
    });
    const cookie = sessionCookie(started.headers);
    expect(cookie).not.toContain("dont_remember");

    // A 1-hour session is always due for Better Auth's refresh against a 7-day lifetime.
    expect((await call(cookie, "/get-session")).status).toBe(200);
    const [row] = await db
      .select()
      .from(session)
      .where(sql`${session.impersonatedBy} = ${actor.id} and ${session.userId} = ${customer.id}`);
    expect(row!.expiresAt.getTime()).toBeLessThanOrEqual(row!.createdAt.getTime() + HOUR + 1000);

    // A row from before the cap, slid two days ago: due for Better Auth's daily refresh.
    await db
      .update(session)
      .set({
        createdAt: new Date(Date.now() - 2 * 24 * HOUR),
        expiresAt: new Date(Date.now() + 5 * 24 * HOUR),
      })
      .where(eq(session.id, row!.id));
    await call(cookie, "/get-session");
    const [capped] = await db.select().from(session).where(eq(session.id, row!.id));
    expect(capped?.expiresAt.getTime() ?? 0).toBeLessThanOrEqual(Date.now());
    expect(await (await call(cookie, "/get-session")).json()).toBeNull();
  });

  it("allows a session only while it is under an hour old and its admin is an unbanned admin", async () => {
    const admin = await newUser("check", "admin");
    const allowed = (row: { createdAt: Date; expiresAt: Date }, by = admin.id) =>
      runtime.runPromise(core.impersonationAllowed({ ...row, impersonatedBy: by }));
    const fresh = { createdAt: new Date(), expiresAt: new Date(Date.now() + HOUR) };
    expect(await allowed(fresh)).toBe(true);
    expect(
      await allowed({
        createdAt: new Date(Date.now() - 2 * HOUR),
        expiresAt: new Date(Date.now() + 24 * HOUR),
      }),
    ).toBe(false);
    expect(await allowed(fresh, `${tag}-nobody`)).toBe(false);
    await db.update(user).set({ banned: true }).where(eq(user.id, admin.id));
    expect(await allowed(fresh)).toBe(false);
    await db
      .update(user)
      .set({ banExpires: new Date(Date.now() - 1000) })
      .where(eq(user.id, admin.id));
    expect(await allowed(fresh)).toBe(true);
    await db.update(user).set({ banned: false, role: "user" }).where(eq(user.id, admin.id));
    expect(await allowed(fresh)).toBe(false);
  });

  const paths: [
    string,
    string,
    (target: Awaited<ReturnType<typeof newUser>>) => Promise<unknown>,
  ][] = [
    [
      "demotion",
      "admin",
      (t) => auth.api.setRole({ headers: actor.headers, body: { userId: t.id, role: "user" } }),
    ],
    ["ban", "user", (t) => auth.api.banUser({ headers: actor.headers, body: { userId: t.id } })],
    [
      "removal",
      "user",
      (t) => auth.api.removeUser({ headers: actor.headers, body: { userId: t.id } }),
    ],
    [
      "admin revoke of all sessions",
      "admin",
      (t) => auth.api.revokeUserSessions({ headers: actor.headers, body: { userId: t.id } }),
    ],
    [
      "admin password set",
      "user",
      (t) =>
        auth.api.setUserPassword({
          headers: actor.headers,
          body: { userId: t.id, newPassword: `${password}-admin` },
        }),
    ],
    [
      "admin revoke with an id the endpoint coerces",
      "admin",
      (t) =>
        auth.api.revokeUserSessions({
          headers: actor.headers,
          body: { userId: [t.id] as unknown as string },
        }),
    ],
    [
      "account deletion",
      "user",
      async (t) => {
        sent.length = 0;
        expect((await call(t.cookie, "/delete-user", {})).status).toBe(200);
        const link = sent.at(-1)?.text.match(/https?:\/\/\S+/)?.[0];
        const token = link?.match(/token=([^&#\s]+)/)?.[1];
        expect(token).toBeTruthy();
        return call(t.cookie, "/delete-user", { token });
      },
    ],
    ["sign out everywhere", "admin", (t) => call(t.cookie, "/revoke-sessions", {})],
    ["sign out other devices", "admin", (t) => call(t.cookie, "/revoke-other-sessions", {})],
    [
      "password change",
      "admin",
      (t) =>
        auth.api.changePassword({
          headers: t.headers,
          body: { currentPassword: password, newPassword: `${password}-new` },
        }),
    ],
    [
      "password reset",
      "admin",
      async (t) => {
        sent.length = 0;
        await auth.api.requestPasswordReset({
          body: { email: t.email, redirectTo: "/reset-password" },
        });
        const link = sent.at(-1)?.text.match(/https?:\/\/\S+/)?.[0];
        const token = link && new URL(link).pathname.split("/").at(-1);
        expect(token).toBeTruthy();
        await auth.api.resetPassword({ body: { token: token!, newPassword: `${password}-r` } });
      },
    ],
    [
      "second-factor reset",
      "admin",
      (t) =>
        runtime.runPromise(
          core.resetSecondFactor(
            { id: t.id, email: t.email },
            { actor: { id: actor.id, email: actor.email }, reason: "test" },
          ),
        ),
    ],
  ];

  it.each(paths)("ends the sessions a user started as someone else on %s", async (_, role, run) => {
    const target = await newUser(`t-${crypto.randomUUID().slice(0, 8)}`, role);
    const theirs = await seed(target.id);
    const others = await seed(actor.id);
    const result = await run(target);
    if (result instanceof Response) expect(result.status).toBe(200);
    expect(await alive(theirs)).toBe(false);
    expect(await alive(others)).toBe(true);
  });

  /** Makes Postgres refuse to delete the session `id` while `condition` holds. */
  async function whileUndeletable(id: string, condition: string, run: () => Promise<void>) {
    const name = `int_imp_${crypto.randomUUID().replaceAll("-", "")}`;
    await db.execute(
      sql.raw(`create function ${name}() returns trigger language plpgsql as $$ begin
        if ${condition} then raise exception 'refused by test'; end if; return old; end $$`),
    );
    await db.execute(
      sql.raw(`create trigger ${name} before delete on session for each row
        when (old.id = '${id}') execute function ${name}()`),
    );
    try {
      await run();
    } finally {
      await db.execute(sql.raw(`drop trigger ${name} on session`));
      await db.execute(sql.raw(`drop function ${name}()`));
    }
  }

  it("ends them after the user's own sessions, so none can start in between", async () => {
    const target = await newUser("order", "admin");
    const theirs = await seed(target.id);
    const ownLeft = `exists (select 1 from session where user_id = '${target.id}')`;
    await whileUndeletable(theirs, ownLeft, async () => {
      expect((await call(target.cookie, "/revoke-sessions", {})).status).toBe(200);
      expect(await alive(theirs)).toBe(false);
    });
  });

  it("still changes the password and sends the notice when ending them fails", async () => {
    const target = await newUser("notice", "admin");
    const theirs = await seed(target.id);
    sent.length = 0;
    await whileUndeletable(theirs, "true", async () => {
      await auth.api.changePassword({
        headers: target.headers,
        body: { currentPassword: password, newPassword: `${password}-new` },
      });
      expect(await alive(theirs)).toBe(true);
    });
    expect(sent.map((mail) => mail.to)).toContain(target.email);
  });

  it("keeps them when a role change leaves the user an admin", async () => {
    const target = await newUser("still-admin", "admin");
    const theirs = await seed(target.id);
    await auth.api.setRole({ headers: actor.headers, body: { userId: target.id, role: "admin" } });
    expect(await alive(theirs)).toBe(true);
  });
});
