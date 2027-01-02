/**
 * What stops counting when a sign-in factor, an email or a password changes, and how requested
 * emails are capped, against real Postgres. Skipped unless INTEGRATION=1 (see auth.int.test.ts).
 */
import { BILLING_CUSTOMER_EMAIL } from "@receipt-ocr/core";
import {
  and,
  createDb,
  eq,
  jobs,
  passkey,
  rateLimit,
  session,
  sql,
  stepUpCodes,
  twoFactor,
  user,
  verification,
} from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { APIError } from "better-auth/api";
import { Effect } from "effect";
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

/** Makes a clean-up fail while it is on. */
const cleanUps = vi.hoisted(() => ({ fail: false, failSessions: false }));
vi.mock("@receipt-ocr/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@receipt-ocr/core")>();
  const orFail = <A extends unknown[], R>(run: (...args: A) => R) =>
    ((...args: A) => (cleanUps.fail ? Effect.fail(new Error("down")) : run(...args))) as typeof run;
  return {
    ...core,
    forgetFactorProofs: orFail(core.forgetFactorProofs),
    forgetEmailProofs: orFail(core.forgetEmailProofs),
    forgetTrustedDevices: orFail(core.forgetTrustedDevices),
    endOtherSessions: (...args: Parameters<typeof core.endOtherSessions>) =>
      cleanUps.failSessions ? Effect.fail(new Error("down")) : core.endOtherSessions(...args),
  };
});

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
  let applyingEmailChange: typeof import("@/lib/email-change-link").applyingEmailChange;
  let loadAdminAccess: typeof import("@/lib/step-up-check").loadAdminAccess;

  beforeAll(async () => {
    // Read once when lib/env.ts loads, so it is set before the first import.
    vi.stubEnv("ADMIN_MFA_ENFORCE", "true");
    await cheapPasswords();
    ({ auth } = await import("@/lib/auth"));
    ({ applyingEmailChange } = await import("@/lib/email-change-link"));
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

  const sessionRow = async (headers: Headers) => {
    const { id } = (await sessionOf(headers))!;
    return (await db.select().from(session).where(eq(session.id, id)))[0]!;
  };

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
      .set({ authMethod: "password", stepUpAt: new Date(), stepUpMethod: "totp" })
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

        // Each admin still has another factor afterwards.
        const res = await removals[removed](admin.headers, name);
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
        // The replacement keeps how the session signed in (a password here), not its step-up.
        expect(await loadAdminAccess(current!.id)).toBe(
          removed === "authenticator" ? "verify" : "ok",
        );
        // Only a sign-in that proved a factor is relabelled.
        const labels = await Promise.all(
          others.map(async (headers) => (await sessionRow(headers)).authMethod),
        );
        expect(labels).toEqual(["unknown", "password"]);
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

  describe("signing out other devices", () => {
    /** Stores a trusted device and a pending link under the user's id. */
    async function storeTrust(userId: string, name: string) {
      const expiresAt = new Date(Date.now() + 3_600_000);
      await db.insert(verification).values(
        ["trust-device:", ""].map((prefix) => ({
          id: `${prefix}${tag}-${name}`,
          identifier: `${prefix}${tag}-${name}`,
          value: userId,
          expiresAt,
        })),
      );
      return async () =>
        (
          await db
            .select({ id: verification.id })
            .from(verification)
            .where(eq(verification.value, userId))
        ).map((row) => row.id);
    }

    /** Two browsers signed in, one of them trusted, and a pending link stored under the same id. */
    async function twoBrowsers(name: string) {
      const account = await newUser(name);
      const elsewhere = await signIn(account.email);
      return { ...account, elsewhere, stored: await storeTrust(account.id, name) };
    }

    const sessionsOf = async (userId: string) =>
      (await db.select({ id: session.id }).from(session).where(eq(session.userId, userId))).map(
        (row) => row.id,
      );

    /** As the browser calls it. */
    const revokeOthers = async (headers: Headers) =>
      (
        await auth.handler(
          new Request(`${origin}/api/auth/revoke-other-sessions`, {
            method: "POST",
            headers: {
              cookie: headers.get("cookie")!,
              origin,
              "content-type": "application/json",
              "x-forwarded-for": newIp(),
            },
            body: "{}",
          }),
        )
      ).status;

    it("ends every other session and all device trust, and nothing else", async () => {
      const account = await twoBrowsers("others");
      const bystander = await twoBrowsers("others-bystander");
      const current = (await sessionOf(account.headers))!.id;
      await db.insert(session).values(
        Array.from({ length: 150 }, (_, i) => ({
          id: `${tag}-others-${i}`,
          token: `${tag}-others-${i}`,
          userId: account.id,
          expiresAt: new Date(Date.now() + 3_600_000),
        })),
      );
      expect(await revokeOthers(account.headers)).toBe(200);
      expect(await sessionsOf(account.id)).toEqual([current]);
      expect(await sessionOf(account.headers)).toBeTruthy();
      expect(await account.stored()).toEqual([`${tag}-others`]);
      expect(await sessionsOf(bystander.id)).toHaveLength(2);
      expect(await bystander.stored()).toHaveLength(2);
    });

    it("sessions that can't be ended fail the request, and trying again works", async () => {
      const { logger } = await import("@/lib/log");
      const account = await twoBrowsers("others-stuck");
      const logged = vi.spyOn(logger, "error").mockImplementation(() => {});
      cleanUps.failSessions = true;
      try {
        expect(await revokeOthers(account.headers)).toBe(500);
        expect(logged.mock.calls.map(([event]) => [event.event, event.user_id])).toEqual([
          ["auth.other_sessions_end_failed", account.id],
        ]);
      } finally {
        cleanUps.failSessions = false;
        logged.mockRestore();
      }
      expect(await account.stored()).toHaveLength(2);
      expect(await revokeOthers(account.headers)).toBe(200);
      expect(await account.stored()).toHaveLength(1);
      expect(await sessionsOf(account.id)).toHaveLength(1);
    });

    // Better Auth runs `hooks.after` for an APIError and skips it for anything else.
    it.each([
      ["a refusal", new APIError("INTERNAL_SERVER_ERROR")],
      ["a database error", new Error("connection lost")],
    ])("%s from the endpoint leaves device trust alone", async (kind, failure) => {
      const account = await twoBrowsers(`others-${kind.replaceAll(" ", "-")}`);
      const { internalAdapter } = await auth.$context;
      const deleting = vi.spyOn(internalAdapter, "deleteSession").mockRejectedValue(failure);
      const printed = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        expect(await revokeOthers(account.headers)).toBe(500);
        expect(deleting).toHaveBeenCalledOnce();
      } finally {
        deleting.mockRestore();
        printed.mockRestore();
      }
      expect(await sessionOf(account.elsewhere)).toBeTruthy();
      expect(await account.stored()).toHaveLength(2);
    });

    it("device trust that can't be cleared is logged, and the sign-out stands", async () => {
      const { logger } = await import("@/lib/log");
      const account = await twoBrowsers("others-cleanup");
      const logged = vi.spyOn(logger, "error").mockImplementation(() => {});
      cleanUps.fail = true;
      try {
        expect(await auth.api.revokeOtherSessions({ headers: account.headers })).toEqual({
          status: true,
        });
        expect(logged.mock.calls.map(([event]) => [event.event, event.user_id])).toEqual([
          ["auth.trusted_devices_forget_failed", account.id],
        ]);
      } finally {
        cleanUps.fail = false;
        logged.mockRestore();
      }
      expect(await sessionOf(account.elsewhere)).toBeUndefined();
      expect(await sessionOf(account.headers)).toBeTruthy();
      expect(await account.stored()).toHaveLength(2);
    });

    describe("with a new password", () => {
      type Account = Awaited<ReturnType<typeof twoBrowsers>>;
      const newPassword = `${password}-2`;

      const changePassword = async (account: Account, body: object = {}) => {
        await db
          .update(session)
          .set({ stepUpAt: new Date(), stepUpMethod: "email" })
          .where(eq(session.userId, account.id));
        return status(
          auth.api.changePassword({
            headers: account.headers,
            body: { currentPassword: password, newPassword, ...body },
          }),
        );
      };
      const reset = (token: string, chosen = newPassword) =>
        status(auth.api.resetPassword({ body: { token, newPassword: chosen } }));

      const ways: Record<string, (account: Account) => Promise<number>> = {
        change: (account) => changePassword(account, { revokeOtherSessions: true }),
        reset: async (account) => reset(await requestReset(account.email)),
      };
      const signsInWith = (account: Account, attempt: string) =>
        status(auth.api.signInEmail({ body: { email: account.email, password: attempt } }));

      it.each([{ revokeOtherSessions: false }, {}])(
        "a change that keeps other devices signed in keeps their trust: %j",
        async (body) => {
          const account = await twoBrowsers(`password-keep-${Object.keys(body).length}`);
          expect(await changePassword(account, body)).toBe(200);
          expect(await sessionOf(account.elsewhere)).toBeTruthy();
          expect(await account.stored()).toHaveLength(2);
        },
      );

      it("a refused change or reset leaves trust and the password alone", async () => {
        const account = await twoBrowsers("password-refused");
        const wrong = { revokeOtherSessions: true, currentPassword: "wrong-one" };
        expect(await changePassword(account, wrong)).toBe(400);
        expect(await reset("made-up-token")).toBe(400);
        expect(await reset(await requestReset(account.email), "short")).toBe(400);
        expect(await account.stored()).toContain(`trust-device:${tag}-password-refused`);
        expect(await sessionOf(account.elsewhere)).toBeTruthy();
        expect(await signsInWith(account, password)).toBe(200);
      });

      it.each(Object.keys(ways))("trust a %s can't clear is logged, and it stands", async (way) => {
        const { logger } = await import("@/lib/log");
        const account = await twoBrowsers(`password-cleanup-${way}`);
        const logged = vi.spyOn(logger, "error").mockImplementation(() => {});
        cleanUps.fail = true;
        try {
          expect(await ways[way]!(account)).toBe(200);
          expect(logged.mock.calls.map(([event]) => [event.event, event.user_id])).toEqual([
            ["auth.trusted_devices_forget_failed", account.id],
          ]);
        } finally {
          cleanUps.fail = false;
          logged.mockRestore();
        }
        expect(await account.stored()).toHaveLength(2);
        expect(await sessionOf(account.elsewhere)).toBeUndefined();
        expect(await signsInWith(account, newPassword)).toBe(200);
      });
    });

    describe("by an admin", () => {
      const actions: Record<string, (userId: string, headers: Headers) => Promise<unknown>> = {
        "revoke-user-sessions": (userId, headers) =>
          auth.api.revokeUserSessions({ body: { userId }, headers }),
        "ban-user": (userId, headers) => auth.api.banUser({ body: { userId }, headers }),
        "set-user-password": (userId, headers) =>
          auth.api.setUserPassword({ body: { userId, newPassword: `${password}-2` }, headers }),
      };
      const names = Object.keys(actions);

      async function setUp(name: string) {
        const admin = await provedAdmin(`${name}-admin`);
        return {
          admin: { ...admin, stored: await storeTrust(admin.id, `${name}-admin`) },
          target: await twoBrowsers(`${name}-target`),
        };
      }

      it.each(names)("%s refused leaves everyone's trust alone", async (action) => {
        const { admin, target } = await setUp(`${action}-refused`);
        const member = await twoBrowsers(`${action}-refused-member`);
        // Past the step-up check, so the endpoint itself refuses.
        await db
          .update(session)
          .set({ stepUpAt: new Date(), stepUpMethod: "email" })
          .where(eq(session.userId, member.id));
        expect(await status(actions[action]!(target.id, member.headers))).toBe(403);
        const overHttp = await auth.handler(
          new Request(`${origin}/api/auth/admin/${action}`, {
            method: "POST",
            headers: {
              cookie: admin.headers.get("cookie")!,
              origin,
              "content-type": "application/json",
              "x-forwarded-for": newIp(),
            },
            body: JSON.stringify({ userId: target.id, newPassword: `${password}-2` }),
          }),
        );
        expect(overHttp.status).toBe(403);
        expect(await overHttp.json()).toMatchObject({ code: "ADMIN_PANEL_ONLY" });
        expect(await sessionsOf(target.id)).toHaveLength(2);
        for (const user of [admin, target, member]) expect(await user.stored()).toHaveLength(2);
      });

      it("ending one session keeps trust", async () => {
        const { admin, target } = await setUp("one-session");
        const { token: sessionToken } = (await sessionOf(target.elsewhere))!;
        await auth.api.revokeUserSession({ body: { sessionToken }, headers: admin.headers });
        expect(await sessionsOf(target.id)).toHaveLength(1);
        expect(await target.stored()).toHaveLength(2);
        expect(await admin.stored()).toHaveLength(2);
      });

      it.each(names)("%s stands when trust can't be cleared, and it is logged", async (action) => {
        const { logger } = await import("@/lib/log");
        const { admin, target } = await setUp(`${action}-cleanup`);
        const logged = vi.spyOn(logger, "error").mockImplementation(() => {});
        cleanUps.fail = true;
        try {
          expect(await status(actions[action]!(target.id, admin.headers))).toBe(200);
          expect(logged.mock.calls.map(([event]) => [event.event, event.user_id])).toEqual([
            ["auth.trusted_devices_forget_failed", target.id],
          ]);
        } finally {
          cleanUps.fail = false;
          logged.mockRestore();
        }
        expect(await target.stored()).toHaveLength(2);
        // The panel doesn't use set-user-password; Better Auth keeps the sessions.
        expect(await sessionsOf(target.id)).toHaveLength(action === "set-user-password" ? 2 : 0);
      });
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

    const billingEmailJobs = async (userId: string) =>
      (
        await db
          .select({ payload: jobs.payload })
          .from(jobs)
          .where(and(eq(jobs.kind, BILLING_CUSTOMER_EMAIL), eq(jobs.userId, userId)))
      ).map((job) => job.payload);

    let editors = 0;
    const changes: Record<
      string,
      (account: { id: string; email: string; headers: Headers }, newEmail: string) => Promise<void>
    > = {
      "from Settings": async (account, newEmail) => {
        await db
          .update(session)
          .set({ stepUpAt: new Date(), stepUpMethod: "email" })
          .where(eq(session.userId, account.id));
        await auth.api.changeEmail({ headers: account.headers, body: { newEmail } });
        for (const address of [account.email, newEmail]) {
          const link = mailsTo(address)
            .at(-1)!
            .text.match(/https?:\/\/\S+\/verify-email\?\S+/)![0];
          // Until the second link is opened the address, and what was sent to it, are unchanged.
          expect(await pending(account.id)).toHaveLength(3);
          const token = new URL(link).searchParams.get("token")!;
          // As the /change-email action runs it (email-change.int.test.ts covers the page).
          await applyingEmailChange.run(token, () =>
            auth.api.verifyEmail({ query: { token }, headers: account.headers }),
          );
        }
      },
      "by an admin": async (account, newEmail) => {
        const admin = await provedAdmin(`admin-editor-${++editors}`);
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

      // The payment provider's copy follows, by a job that names no address.
      expect(await billingEmailJobs(account.id)).toEqual([{ userId: account.id }]);
      expect(await pending(account.id)).toEqual([`${tag}-${name}-trust`]);
      const reset = (token: string) =>
        status(auth.api.resetPassword({ body: { token, newPassword: `${password}-2` } }));
      expect(await reset(account.token)).toBe(400);
      expect(await reset(await requestReset(newEmail))).toBe(200);
    });

    /** One session with a fresh emailed-code step-up and another with an unused code. */
    async function withEmailProofs(account: { id: string; email: string; headers: Headers }) {
      const waiting = await signIn(account.email);
      const factor = await signIn(account.email);
      const step = async (headers: Headers, method: "email" | "totp") =>
        db
          .update(session)
          .set({ stepUpAt: new Date(), stepUpMethod: method })
          .where(eq(session.id, (await sessionOf(headers))!.id));
      await step(account.headers, "email");
      await step(factor, "totp");
      const stepUp = await import("@/lib/step-up");
      const current = (await auth.api.getSession({ headers: waiting }))!;
      const caller = { session: current.session, user: current.user, ip: null, headers: waiting };
      expect(await stepUp.sendStepUpCode(caller, "account.delete")).toEqual({ ok: true });
      const code = mailsTo(account.email)
        .at(-1)!
        .text.match(/\b\d{6}\b/)![0];
      return {
        useCode: () =>
          stepUp.verifyStepUp(caller, { action: "account.delete", method: "email", code }),
        methods: async () => [
          (await sessionRow(account.headers)).stepUpMethod,
          (await sessionRow(factor)).stepUpMethod,
        ],
      };
    }

    it("codes and step-ups from the old address stop counting, a factor's don't", async () => {
      const account = await withPendingLinks("proofs");
      const proofs = await withEmailProofs(account);
      expect(await proofs.methods()).toEqual(["email", "totp"]);
      await changes["by an admin"]!(account, `${tag}-proofs-new@example.com`);
      expect(await proofs.methods()).toEqual([null, "totp"]);
      expect(await proofs.useCode()).toMatchObject({ ok: false });
      // Spent codes still count towards the send limit.
      const codes = await db.select().from(stepUpCodes).where(eq(stepUpCodes.userId, account.id));
      expect(codes).toHaveLength(1);
    });

    it("a write of the same address, or another profile change, keeps everything", async () => {
      const account = await withPendingLinks("same");
      const proofs = await withEmailProofs(account);
      await changes["by an admin"]!(account, account.email.toUpperCase());
      await auth.api.updateUser({ headers: account.headers, body: { name: "New Name" } });
      expect(await billingEmailJobs(account.id)).toEqual([]);
      expect(await pending(account.id)).toHaveLength(3);
      expect(await proofs.methods()).toEqual(["email", "totp"]);
      expect(await proofs.useCode()).toEqual({ ok: true });
    });

    it("a link or code asked for as the email changes isn't sent to the old address", async () => {
      const account = await newUser("racing");
      // What the request loaded before the change landed.
      const loaded = (await auth.api.getSession({ headers: account.headers }))!;
      const stepUp = await import("@/lib/step-up");
      const url = `${origin}/api/auth/reset-password/racing-token`;
      const link = { user: loaded.user, url, token: "racing-token" };
      const caller = {
        session: loaded.session,
        user: loaded.user,
        ip: null,
        headers: account.headers,
      };
      const sendAll = async () => {
        const before = mailsTo(account.email).length;
        await auth.options.emailAndPassword.sendResetPassword(link, new Request(origin));
        await auth.options.user.deleteUser.sendDeleteAccountVerification(link);
        const code = await stepUp.sendStepUpCode(caller, "account.delete");
        return { sent: mailsTo(account.email).length - before, code: code.ok };
      };
      expect(await sendAll()).toEqual({ sent: 3, code: true });
      await changes["by an admin"]!(account, `${tag}-racing-new@example.com`);
      expect(await sendAll()).toEqual({ sent: 0, code: false });
    });
  });

  it("a clean-up that fails is logged once and the change stands", async () => {
    const { logger } = await import("@/lib/log");
    const admin = await provedAdmin("admin-cleanup");
    const moved = await newUser("cleanup");
    const newEmail = `${tag}-cleanup-new@example.com`;
    const logged = vi.spyOn(logger, "error").mockImplementation(() => {});
    cleanUps.fail = true;
    try {
      await auth.api.adminUpdateUser({
        headers: admin.headers,
        body: { userId: moved.id, data: { email: newEmail } },
      });
      await auth.api.deletePasskey({
        headers: admin.headers,
        body: { id: `${tag}-admin-cleanup-old` },
      });
      expect(logged.mock.calls.map(([event]) => [event.event, event.user_id])).toEqual([
        ["auth.emailed_links_forget_failed", moved.id],
        ["auth.factor_proofs_forget_failed", admin.id],
      ]);
    } finally {
      cleanUps.fail = false;
      logged.mockRestore();
    }
    const [row] = await db.select().from(user).where(eq(user.id, moved.id));
    expect(row?.email).toBe(newEmail);
    const left = await db.select().from(passkey).where(eq(passkey.userId, admin.id));
    expect(left.map((key) => key.id)).toEqual([`${tag}-admin-cleanup-kept`]);
  });

  it("a reset link opens our reset page, whatever return page was asked for", async () => {
    const { email } = await newUser("return-page");
    const call = (path: string, body?: object) =>
      auth.handler(
        new Request(new URL(path, `${origin}/api/auth/`), {
          method: body ? "POST" : "GET",
          headers: { origin, "content-type": "application/json", "x-forwarded-for": newIp() },
          body: body && JSON.stringify(body),
        }),
      );
    for (const redirectTo of ["/reset-password", "/receipt-to-csv?x=1", undefined]) {
      const res = await call("request-password-reset", { email, redirectTo });
      expect(res.status).toBe(200);
      const link = new URL(
        mailsTo(email)
          .at(-1)!
          .text.match(/https?:\/\/\S+/)![0],
      );
      expect(link.searchParams.get("callbackURL")).toBe("/reset-password");
      const token = link.pathname.split("/").at(-1)!;
      link.searchParams.set("callbackURL", "/receipt-to-csv");
      const landed = async (href: string) => {
        const opened = await call(href);
        expect(opened.status).toBe(302);
        return new URL(opened.headers.get("location")!, origin).href;
      };
      expect(await landed(link.href)).toBe(`${origin}/reset-password?token=${token}`);
      expect(await landed(link.href.replace(token, "expired"))).toBe(
        `${origin}/reset-password?error=INVALID_TOKEN`,
      );
    }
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
