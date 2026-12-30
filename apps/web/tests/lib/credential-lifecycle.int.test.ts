/**
 * What stops counting when a sign-in factor, an email or a password changes, and how requested
 * emails are capped, against real Postgres. Skipped unless INTEGRATION=1 (see auth.int.test.ts).
 */
import {
  createDb,
  eq,
  passkey,
  rateLimit,
  session,
  sql,
  twoFactor,
  user,
  verification,
} from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { APIError } from "better-auth/api";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const enabled = process.env.INTEGRATION === "1";
const sent: SendEmailInput[] = [];

vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    sent.push(input);
    return { delivered: true };
  },
}));

const tag = `int-cred-${Date.now()}`;
const password = "int-password-123";
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const octet = () => 1 + Math.floor(Math.random() * 250);
const newIp = () => `10.${octet()}.${octet()}.${octet()}`;

const sessionCookie = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .filter((c) => c.includes("session_token=") && !c.endsWith("="))
    .join("; ");

const status = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 200;
  } catch (error) {
    if (error instanceof APIError) return error.statusCode;
    throw error;
  }
};

describe.skipIf(!enabled)("credential lifecycle", { timeout: 30_000 }, () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let loadAdminAccess: typeof import("@/lib/step-up-check").loadAdminAccess;

  beforeAll(async () => {
    // Read once when lib/env.ts loads, so it is set before the first import.
    vi.stubEnv("ADMIN_MFA_ENFORCE", "true");
    ({ auth } = await import("@/lib/auth"));
    ({ loadAdminAccess } = await import("@/lib/step-up-check"));
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.execute(
      sql`delete from organization where id in (select m.organization_id from member m join "user" u on u.id = m.user_id where u.email like ${`${tag}%`})`,
    );
    await db.delete(user).where(sql`${user.email} like ${`${tag}%`}`);
  });

  async function newUser(name: string) {
    const email = `${tag}-${name}@example.com`;
    const res = await auth.api.signUpEmail({
      body: { email, password, name },
      returnHeaders: true,
    });
    const headers = new Headers({ cookie: sessionCookie(res.headers) });
    return { id: res.response.user.id, email, headers };
  }

  const signIn = async (email: string) => {
    const res = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
    return new Headers({ cookie: sessionCookie(res.headers) });
  };

  const sessionOf = async (headers: Headers) =>
    (await auth.api.getSession({ headers, query: { disableCookieCache: true } }))?.session;

  const mailsTo = (email: string) => sent.filter((mail) => mail.to === email);

  const resetToken = (email: string) =>
    new URL(
      mailsTo(email)
        .at(-1)!
        .text.match(/https?:\/\/\S+/)![0],
    ).pathname
      .split("/")
      .at(-1)!;

  const requestReset = async (email: string) => {
    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
    return resetToken(email);
  };

  /**
   * An admin with two passkeys and an authenticator. `signedInWithFactor` proved a factor when it
   * signed in; the calling session and `elsewhere` did in a check afterwards.
   */
  async function provedAdmin(name: string, strongMethod: "mfa" | "passkey" = "mfa") {
    const admin = await newUser(name);
    const elsewhere = await signIn(admin.email);
    const signedInWithFactor = await signIn(admin.email);
    await db
      .update(user)
      .set({ role: "admin", twoFactorEnabled: true })
      .where(eq(user.id, admin.id));
    await db
      .insert(twoFactor)
      .values({ id: `${tag}-${name}`, userId: admin.id, secret: "sealed", backupCodes: "sealed" });
    await db.insert(passkey).values(
      ["old", "kept"].map((key) => ({
        id: `${tag}-${name}-${key}`,
        userId: admin.id,
        publicKey: "key",
        credentialID: `${tag}-${name}-${key}`,
        counter: 0,
        deviceType: "multiDevice",
        backedUp: true,
      })),
    );
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "totp" })
      .where(eq(session.userId, admin.id));
    const strong = await sessionOf(signedInWithFactor);
    await db
      .update(session)
      .set({ authMethod: strongMethod, stepUpAt: null, stepUpMethod: null })
      .where(eq(session.id, strong!.id));
    return { ...admin, elsewhere, signedInWithFactor };
  }

  describe("removing a sign-in factor", () => {
    const removals = {
      passkey: (headers: Headers, name: string) =>
        auth.api.deletePasskey({
          body: { id: `${tag}-${name}-old` },
          headers,
          returnHeaders: true,
        }),
      authenticator: (headers: Headers) =>
        auth.api.disableTwoFactor({ body: { password }, headers, returnHeaders: true }),
      "backup codes": (headers: Headers) =>
        auth.api.generateBackupCodes({ body: { password }, headers, returnHeaders: true }),
    };

    it.each(["passkey", "authenticator", "backup codes"] as const)(
      "%s: other sessions stay signed in but prove a current factor again for admin",
      async (removed) => {
        const name = `admin-${removed.replace(" ", "-")}`;
        const admin = await provedAdmin(name, removed === "passkey" ? "passkey" : "mfa");
        const others = [admin.signedInWithFactor, admin.elsewhere];
        for (const headers of others) {
          expect(await loadAdminAccess((await sessionOf(headers))!.id)).toBe("ok");
        }

        const res = await removals[removed](admin.headers, name);
        // The user still has a factor, or adds one again.
        await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, admin.id));

        for (const headers of others) {
          const other = await sessionOf(headers);
          expect(other).toBeTruthy();
          expect(await loadAdminAccess(other!.id)).toBe("verify");
        }
        // Turning two-step sign-in off replaces the session that did it.
        const replaced = sessionCookie(res.headers);
        const current = await sessionOf(
          replaced ? new Headers({ cookie: replaced }) : admin.headers,
        );
        expect(current).toBeTruthy();
        if (removed !== "authenticator") expect(await loadAdminAccess(current!.id)).toBe("ok");
      },
    );

    it("ends the sessions the admin started as someone else", async () => {
      const admin = await provedAdmin("admin-impersonating");
      const customer = await newUser("customer");
      const started = (await sessionOf(await signIn(customer.email)))!;
      await db.update(session).set({ impersonatedBy: admin.id }).where(eq(session.id, started.id));
      await removals.passkey(admin.headers, "admin-impersonating");
      const left = await db
        .select({ id: session.id })
        .from(session)
        .where(eq(session.userId, customer.id));
      expect(left.map((row) => row.id)).toEqual([(await sessionOf(customer.headers))!.id]);
    });

    it("a refused removal leaves the other sessions as they were", async () => {
      const admin = await provedAdmin("admin-refused");
      const other = (await sessionOf(admin.elsewhere))!;
      expect(
        await status(
          auth.api.disableTwoFactor({ body: { password: "wrong-one" }, headers: admin.headers }),
        ),
      ).toBe(400);
      expect(await loadAdminAccess(other.id)).toBe("ok");
    });
  });

  describe("changing the account's email", () => {
    /** A reset link, a deletion link and a trusted device, each stored under the user's id. */
    async function withPendingLinks(name: string) {
      const account = await newUser(name);
      await db.update(user).set({ emailVerified: true }).where(eq(user.id, account.id));
      const token = await requestReset(account.email);
      const expiresAt = new Date(Date.now() + 3_600_000);
      await db.insert(verification).values([
        { id: `${tag}-${name}-delete`, identifier: `${tag}-${name}`, value: account.id, expiresAt },
        {
          id: `${tag}-${name}-trust`,
          identifier: `trust-device:${tag}-${name}`,
          value: account.id,
          expiresAt,
        },
      ]);
      return { ...account, token };
    }

    const pending = async (userId: string) =>
      (
        await db
          .select({ id: verification.id })
          .from(verification)
          .where(eq(verification.value, userId))
      ).map((row) => row.id);

    const changes: Record<
      string,
      (account: { id: string; email: string; headers: Headers }, newEmail: string) => Promise<void>
    > = {
      "from Settings": async (account, newEmail) => {
        await db
          .update(session)
          .set({ stepUpAt: new Date(), stepUpMethod: "email" })
          .where(eq(session.userId, account.id));
        await auth.api.changeEmail({
          headers: account.headers,
          body: { newEmail, callbackURL: "/app/settings" },
        });
        for (const address of [account.email, newEmail]) {
          const link = mailsTo(address)
            .at(-1)!
            .text.match(/https?:\/\/\S+\/verify-email\?\S+/)![0];
          // Until the second link is opened the address, and what was sent to it, are unchanged.
          expect(await pending(account.id)).toHaveLength(3);
          await auth.handler(new Request(link, { headers: account.headers }));
        }
      },
      "by an admin": async (account, newEmail) => {
        const admin = await provedAdmin("admin-editor");
        await auth.api.adminUpdateUser({
          headers: admin.headers,
          body: { userId: account.id, data: { email: newEmail } },
        });
      },
    };

    it.each(Object.keys(changes))("%s: links sent to the old address stop working", async (how) => {
      const name = `move-${how.replaceAll(" ", "-").toLowerCase()}`;
      const account = await withPendingLinks(name);
      const newEmail = `${tag}-${name}-new@example.com`;
      await changes[how]!(account, newEmail);
      const [row] = await db.select().from(user).where(eq(user.id, account.id));
      expect(row?.email).toBe(newEmail);

      expect(await pending(account.id)).toEqual([`${tag}-${name}-trust`]);
      const reset = (token: string) =>
        status(auth.api.resetPassword({ body: { token, newPassword: `${password}-2` } }));
      expect(await reset(account.token)).toBe(400);
      expect(await reset(await requestReset(newEmail))).toBe(200);
    });

    it("another profile change keeps them", async () => {
      const account = await withPendingLinks("rename");
      await auth.api.updateUser({ headers: account.headers, body: { name: "New Name" } });
      expect(await pending(account.id)).toHaveLength(3);
    });
  });

  it("caps reset emails per client for an address, and for the address as a whole", async () => {
    const { email } = await newUser("caps");
    const ask = async (ip: string, times: number) => {
      const before = mailsTo(email).length;
      for (let i = 0; i < times; i++) {
        // Better Auth's own per-minute limit for the IP would answer first.
        await db
          .delete(rateLimit)
          .where(sql`${rateLimit.key} like ${`${ip}|/request-password-reset`}`);
        const res = await auth.handler(
          new Request(`${origin}/api/auth/request-password-reset`, {
            method: "POST",
            headers: { origin, "content-type": "application/json", "x-forwarded-for": ip },
            body: JSON.stringify({ email, redirectTo: "/reset-password" }),
          }),
        );
        // The answer never says whether an email went out.
        expect(res.status).toBe(200);
      }
      return mailsTo(email).length - before;
    };
    const first = newIp();
    expect(await ask(first, 6)).toBe(3);
    // Someone else still gets theirs, and refused requests used up nothing of the address's ten.
    expect(await ask(newIp(), 3)).toBe(3);
    expect(await ask(newIp(), 3)).toBe(3);
    expect(await ask(newIp(), 3)).toBe(1);
    expect(await ask(newIp(), 1)).toBe(0);
  });

  it("a completed password reset lifts the sign-in limit once; asking for one doesn't", async () => {
    const { email } = await newUser("locked");
    const attempt = (pass: string) =>
      status(auth.api.signInEmail({ body: { email, password: pass } }));
    const wrong = async (times: number) => {
      const codes = [];
      for (let i = 0; i < times; i++) codes.push(await attempt("wrong-password-1"));
      return codes;
    };
    expect(await wrong(11)).toEqual([...Array(10).fill(401), 429]);
    expect(await attempt(password)).toBe(429);

    const token = await requestReset(email);
    const reset = (value: string) =>
      status(auth.api.resetPassword({ body: { token: value, newPassword: `${password}-new` } }));
    expect(await reset("not-a-real-token")).toBe(400);
    expect(await attempt(password)).toBe(429);

    expect(await reset(token)).toBe(200);
    expect(await attempt(`${password}-new`)).toBe(200);
    // The limit itself still holds, and the spent link lifts nothing.
    expect(await wrong(11)).toEqual([...Array(10).fill(401), 429]);
    expect(await reset(token)).toBe(400);
    expect(await attempt(`${password}-new`)).toBe(429);
  });
});
