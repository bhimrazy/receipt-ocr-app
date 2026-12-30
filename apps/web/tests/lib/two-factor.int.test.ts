/**
 * Two-factor sign-in and step-up against real Postgres. Skipped unless
 * INTEGRATION=1 (see auth.int.test.ts for the setup). Codes come from the
 * test's own RFC 6238 helper (lib/totp.ts), fed the key from the otpauth URI.
 */
import {
  adminAuditLog,
  and,
  createDb,
  eq,
  rateLimit,
  session,
  sql,
  stepUpCodes,
  stepUpEvents,
  twoFactor,
  user,
  verification,
} from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { APIError } from "better-auth/api";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { hotp, base32Decode, totpStep } from "@/lib/totp";

const enabled = process.env.INTEGRATION === "1";
const sent: SendEmailInput[] = [];

vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    sent.push(input);
    return { delivered: true };
  },
}));

const tag = `int-2fa-${Date.now()}`;
const password = "int-password-123";

const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const octet = () => 1 + Math.floor(Math.random() * 250);

const cookieFrom = (headers: Headers, name: string) =>
  headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .filter((c) => c.includes(`${name}=`) && !c.endsWith("="))
    .join("; ");

/** The code for a time step relative to now (0 = current, 1 = next). */
const codeAt = (key: string, offset = 0) => hotp(base32Decode(key), totpStep() + offset);

const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof APIError) {
      return { status: error.statusCode, code: (error.body as { code?: string })?.code };
    }
    throw error;
  }
};

describe.skipIf(!enabled)("two-factor sign-in and step-up against Postgres", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let stepUp: typeof import("@/lib/step-up");
  let check: typeof import("@/lib/step-up-check");

  beforeAll(async () => {
    ({ auth } = await import("@/lib/auth"));
    stepUp = await import("@/lib/step-up");
    check = await import("@/lib/step-up-check");
  });

  afterAll(async () => {
    await db.execute(
      sql`delete from organization where id in (select m.organization_id from member m join "user" u on u.id = m.user_id where u.email like ${`${tag}%`})`,
    );
    await db.delete(user).where(sql`${user.email} like ${`${tag}%`}`);
  });

  async function signUp(name: string) {
    const email = `${tag}-${name}@example.com`;
    const result = await auth.api.signUpEmail({
      body: { email, password, name },
      returnHeaders: true,
    });
    return {
      email,
      userId: result.response.user.id,
      headers: new Headers({ cookie: cookieFrom(result.headers, "session_token") }),
    };
  }

  async function caller(headers: Headers) {
    const current = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
    if (!current) throw new Error("no session");
    return { session: current.session, user: current.user, ip: null, headers };
  }

  /** Passes an emailed-code step-up (accounts with no factor yet), reading the code from the mail. */
  async function emailStepUp(
    headers: Headers,
    action: "two_factor.enable" | "account.delete" | "passkey.add" | "account.unlink",
  ) {
    const who = await caller(headers);
    expect(await stepUp.sendStepUpCode(who, action)).toEqual({ ok: true });
    const code = sent.at(-1)!.text.match(/\b\d{6}\b/)![0];
    expect(await stepUp.verifyStepUp(who, { action, method: "email", code })).toEqual({ ok: true });
  }

  /** Enrols an authenticator; returns the base32 key and the rotated session's headers. */
  async function enrol(headers: Headers) {
    // Enrolling needs a fresh check too.
    expect(await failure(auth.api.enableTwoFactor({ body: { password }, headers }))).toMatchObject({
      status: 403,
      code: "STEP_UP_REQUIRED",
    });
    await emailStepUp(headers, "two_factor.enable");
    const enabledResult = await auth.api.enableTwoFactor({ body: { password }, headers });
    if (enabledResult.method !== "totp") throw new Error("expected a TOTP enrolment");
    const key = new URL(enabledResult.totpURI).searchParams.get("secret")!;
    const verified = await auth.api.verifyTOTP({
      body: { code: codeAt(key) },
      headers,
      returnHeaders: true,
    });
    const rotated = new Headers({ cookie: cookieFrom(verified.headers, "session_token") });
    return { key, backupCodes: enabledResult.backupCodes, headers: rotated };
  }

  it("enrols, signs in with a code (auth_method mfa), and a backup code works once", async () => {
    const account = await signUp("enrol");
    sent.length = 0;
    const { key, backupCodes } = await enrol(account.headers);

    const [row] = await db.select().from(user).where(eq(user.id, account.userId));
    expect(row?.twoFactorEnabled).toBe(true);
    const [stored] = await db.select().from(twoFactor).where(eq(twoFactor.userId, account.userId));
    // Sealed at rest: neither the key nor a backup code appears in the row.
    expect(stored?.secret).not.toContain(key);
    expect(stored?.backupCodes).not.toContain(backupCodes[0]);
    expect(sent.at(-1)?.subject).toContain("Two-step sign-in is on");

    const { setProductEventSender } = await import("@/lib/telemetry/analytics");
    setProductEventSender(() => {});
    onTestFinished(() => setProductEventSender(undefined));

    // The password step answers with a challenge and no session, and isn't an account used here yet.
    const signIn = await auth.api.signInEmail({
      body: { email: account.email, password },
      headers: new Headers(),
      returnHeaders: true,
    });
    expect(cookieFrom(signIn.headers, "device-accounts")).toBe("");
    expect(signIn.response).toMatchObject({ twoFactorRedirect: true });
    expect(cookieFrom(signIn.headers, "session_token")).toBe("");
    const challenge = new Headers({ cookie: cookieFrom(signIn.headers, "two_factor") });

    expect(
      await failure(auth.api.verifyTOTP({ body: { code: "000000" }, headers: challenge })),
    ).toMatchObject({ code: "INVALID_CODE" });
    const done = await auth.api.verifyTOTP({
      body: { code: codeAt(key) },
      headers: challenge,
      returnHeaders: true,
    });
    expect(cookieFrom(done.headers, "device-accounts")).not.toBe("");
    const [created] = await db
      .select({ authMethod: session.authMethod })
      .from(session)
      .where(eq(session.token, done.response.token));
    expect(created?.authMethod).toBe("mfa");

    // A backup code signs in once, then no more.
    const again = await auth.api.signInEmail({
      body: { email: account.email, password },
      returnHeaders: true,
    });
    const challenge2 = new Headers({ cookie: cookieFrom(again.headers, "two_factor") });
    await auth.api.verifyBackupCode({ body: { code: backupCodes[0]! }, headers: challenge2 });
    const third = await auth.api.signInEmail({
      body: { email: account.email, password },
      returnHeaders: true,
    });
    const challenge3 = new Headers({ cookie: cookieFrom(third.headers, "two_factor") });
    expect(
      await failure(
        auth.api.verifyBackupCode({ body: { code: backupCodes[0]! }, headers: challenge3 }),
      ),
    ).toMatchObject({ code: "INVALID_BACKUP_CODE" });
  });

  it("requires a fresh TOTP step-up for a password change, and refuses a replayed code", async () => {
    const account = await signUp("stepup");
    const { key, headers } = await enrol(account.headers);
    const change = () =>
      auth.api.changePassword({
        body: { currentPassword: password, newPassword: password },
        headers,
      });
    expect(await failure(change())).toEqual({ status: 403, code: "STEP_UP_REQUIRED" });

    const who = await caller(headers);
    await expect(check.requireStepUp(who, "account.change_password")).rejects.toBeInstanceOf(
      check.StepUpRequiredError,
    );
    // Email isn't offered once a factor exists (refused before any attempt is recorded).
    expect(
      await stepUp.verifyStepUp(who, {
        action: "account.change_password",
        method: "email",
        code: "123456",
      }),
    ).toMatchObject({ ok: false });

    const code = codeAt(key, 1);
    expect(
      await stepUp.verifyStepUp(who, { action: "account.change_password", method: "totp", code }),
    ).toEqual({ ok: true });
    await check.requireStepUp(who, "account.change_password");
    expect(await failure(change())).toBeNull();

    // The same code again (still inside its window) is refused.
    expect(
      await stepUp.verifyStepUp(who, { action: "account.change_password", method: "totp", code }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/already used/) });

    const events = await db
      .select({ outcome: stepUpEvents.outcome, method: stepUpEvents.method })
      .from(stepUpEvents)
      .where(
        and(
          eq(stepUpEvents.userId, account.userId),
          eq(stepUpEvents.action, "account.change_password"),
        ),
      );
    expect(events.map((e) => `${e.method}:${e.outcome}`).sort()).toEqual([
      "totp:failed",
      "totp:verified",
    ]);
  });

  it("counts parallel wrong TOTP codes one at a time, so the lockout holds", async () => {
    const account = await signUp("race");
    const { key, headers } = await enrol(account.headers);
    const who = await caller(headers);
    const valid = new Set([-1, 0, 1, 2].map((offset) => codeAt(key, offset)));
    const wrong = Array.from({ length: 40 }, (_, i) => String(i).padStart(6, "0"))
      .filter((code) => !valid.has(code))
      .slice(0, 20);
    const results = await Promise.all(
      wrong.map((code) =>
        stepUp.verifyStepUp(who, { action: "account.change_password", method: "totp", code }),
      ),
    );
    const checked = results.filter((r) => !r.ok && !r.locked);
    expect(checked).toHaveLength(5);
    expect(results.filter((r) => !r.ok && r.locked)).toHaveLength(15);
    const failed = await db
      .select({ id: stepUpEvents.id })
      .from(stepUpEvents)
      .where(and(eq(stepUpEvents.userId, account.userId), eq(stepUpEvents.outcome, "failed")));
    expect(failed).toHaveLength(5);
    // Locked: even the right code is not checked.
    expect(
      await stepUp.verifyStepUp(who, {
        action: "account.change_password",
        method: "totp",
        code: codeAt(key),
      }),
    ).toMatchObject({ ok: false, locked: true });
  });

  it("passes one of two parallel requests with the same correct TOTP code", async () => {
    const account = await signUp("same-code");
    const { key, headers } = await enrol(account.headers);
    const who = await caller(headers);
    const code = codeAt(key, 1);
    const results = await Promise.all(
      [0, 1].map(() =>
        stepUp.verifyStepUp(who, { action: "account.change_password", method: "totp", code }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({
      error: expect.stringMatching(/already used/),
    });
    const verified = await db
      .select({ id: stepUpEvents.id })
      .from(stepUpEvents)
      .where(
        and(
          eq(stepUpEvents.userId, account.userId),
          eq(stepUpEvents.method, "totp"),
          eq(stepUpEvents.outcome, "verified"),
        ),
      );
    expect(verified).toHaveLength(1);

    // Both past the code check at once: recording the pass decides, so only one counts.
    const { claimStepUpAttempt, markStepUp } = await import("@receipt-ocr/core");
    const { runtime } = await import("@/lib/runtime");
    const event = {
      userId: account.userId,
      sessionId: who.session.id,
      action: "account.change_password",
      method: "totp" as const,
    };
    const attempts = await Promise.all(
      [0, 1].map(() => runtime.runPromise(claimStepUpAttempt(event))),
    );
    expect(attempts.every((attempt) => attempt.ok)).toBe(true);
    const marked = await Promise.all(
      attempts.map((attempt) =>
        runtime.runPromise(
          markStepUp({
            ...event,
            attemptId: attempt.ok ? attempt.attemptId : "",
            totpCounter: totpStep() + 5,
          }),
        ),
      ),
    );
    expect(marked.filter(Boolean)).toHaveLength(1);
  });

  it("counts a malformed code as a guess, but not an attempt that errored", async () => {
    const account = await signUp("errored");
    const { headers } = await enrol(account.headers);
    const who = await caller(headers);
    const failures = async () =>
      (
        await db
          .select({ id: stepUpEvents.id })
          .from(stepUpEvents)
          .where(and(eq(stepUpEvents.userId, account.userId), eq(stepUpEvents.outcome, "failed")))
      ).length;
    const attempt = (code: string) =>
      stepUp.verifyStepUp(who, { action: "account.change_password", method: "totp", code });

    expect(await attempt("abc")).toMatchObject({ ok: false });
    expect(await failures()).toBe(1);

    // A secret that can't be decrypted: the check errors before judging the code.
    await db
      .update(twoFactor)
      .set({ secret: "not-a-sealed-secret" })
      .where(eq(twoFactor.userId, account.userId));
    await expect(attempt("123456")).rejects.toThrow();
    expect(await failures()).toBe(1);
  });

  it("emails a hashed, session-bound code to a user without 2FA, and locks after 5 failures", async () => {
    const account = await signUp("email");
    const who = await caller(account.headers);
    sent.length = 0;
    expect(await stepUp.sendStepUpCode(who, "account.delete")).toEqual({ ok: true });
    const code = sent.at(-1)?.text.match(/\b\d{6}\b/)?.[0];
    expect(code).toBeTruthy();
    expect(sent.at(-1)?.subject).not.toContain(code!);
    const [stored] = await db
      .select({ hash: stepUpCodes.codeHash })
      .from(stepUpCodes)
      .where(eq(stepUpCodes.userId, account.userId));
    expect(stored?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored?.hash).not.toContain(code!);

    const wrong = code === "000000" ? "111111" : "000000";
    expect(
      await stepUp.verifyStepUp(who, { action: "account.delete", method: "email", code: wrong }),
    ).toMatchObject({ ok: false });
    expect(
      await stepUp.verifyStepUp(who, { action: "account.delete", method: "email", code: code! }),
    ).toEqual({ ok: true });
    // Single use.
    expect(
      await stepUp.verifyStepUp(who, { action: "account.delete", method: "email", code: code! }),
    ).toMatchObject({ ok: false });

    for (let i = 0; i < 4; i++) {
      await stepUp.verifyStepUp(who, { action: "account.delete", method: "email", code: wrong });
    }
    expect(
      await stepUp.verifyStepUp(who, { action: "account.delete", method: "email", code: wrong }),
    ).toMatchObject({ ok: false, locked: true });
  });

  it("disables only after step-up, forgetting every trusted device and nothing else", async () => {
    const account = await signUp("disable");
    const { key, headers } = await enrol(account.headers);
    // A real trusted device: Better Auth stores its row under our prefixed hash.
    const signIn = await auth.api.signInEmail({
      body: { email: account.email, password },
      returnHeaders: true,
    });
    await auth.api.verifyTOTP({
      body: { code: codeAt(key), trustDevice: true },
      headers: new Headers({ cookie: cookieFrom(signIn.headers, "two_factor") }),
    });
    const trustRows = () =>
      db
        .select({ identifier: verification.identifier })
        .from(verification)
        .where(
          and(
            eq(verification.value, account.userId),
            sql`${verification.identifier} like 'trust-device:%'`,
          ),
        );
    expect(await trustRows()).toHaveLength(1);
    // A second device, and a pending reset link (also keyed by the user id) that must survive.
    await db.insert(verification).values([
      {
        id: `${tag}-trust`,
        identifier: `trust-device:${tag}`,
        value: account.userId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
      {
        id: `${tag}-reset`,
        identifier: `${tag}-hashed-reset-token`,
        value: account.userId,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    ]);
    expect(await failure(auth.api.disableTwoFactor({ body: { password }, headers }))).toEqual({
      status: 403,
      code: "STEP_UP_REQUIRED",
    });
    const who = await caller(headers);
    await stepUp.verifyStepUp(who, {
      action: "two_factor.disable",
      method: "totp",
      code: codeAt(key),
    });
    sent.length = 0;
    await auth.api.disableTwoFactor({ body: { password }, headers });
    const [row] = await db.select().from(user).where(eq(user.id, account.userId));
    expect(row?.twoFactorEnabled).toBe(false);
    expect(await trustRows()).toEqual([]);
    const kept = await db
      .select({ id: verification.id })
      .from(verification)
      .where(eq(verification.value, account.userId));
    expect(kept.map((row) => row.id)).toEqual([`${tag}-reset`]);
    expect(sent.at(-1)?.subject).toContain("is off");
  });

  it("never lets a user with a factor fall back to an emailed code, even while fresh", async () => {
    const account = await signUp("downgrade");
    const { key, headers } = await enrol(account.headers);
    const who = await caller(headers);
    expect(
      await stepUp.verifyStepUp(who, {
        action: "account.change_password",
        method: "totp",
        code: codeAt(key),
      }),
    ).toEqual({ ok: true });
    sent.length = 0;
    expect(await stepUp.sendStepUpCode(who, "account.change_password")).toMatchObject({
      ok: false,
    });
    expect(sent).toEqual([]);
    expect(
      await stepUp.verifyStepUp(who, {
        action: "account.change_password",
        method: "email",
        code: "123456",
      }),
    ).toMatchObject({ ok: false });
    const [row] = await db
      .select({ method: session.stepUpMethod })
      .from(session)
      .where(eq(session.id, who.session.id));
    expect(row?.method).toBe("totp");
  });

  it("adds a passkey only after an emailed-code step-up, even right after sign-up", async () => {
    const account = await signUp("passkey-new");
    expect(
      await failure(auth.api.generatePasskeyRegistrationOptions({ headers: account.headers })),
    ).toMatchObject({ status: 403, code: "STEP_UP_REQUIRED" });
    await emailStepUp(account.headers, "passkey.add");
    const options = await auth.api.generatePasskeyRegistrationOptions({ headers: account.headers });
    expect(options.challenge).toBeTruthy();
  });

  it("refuses a passkey name over 60 characters, when adding and when renaming", async () => {
    const account = await signUp("passkey-name");
    await emailStepUp(account.headers, "passkey.add");
    const long = "x".repeat(61);
    expect(
      await failure(
        auth.api.generatePasskeyRegistrationOptions({
          headers: account.headers,
          query: { name: long },
        }),
      ),
    ).toMatchObject({ status: 400 });
    const ok = await auth.api.generatePasskeyRegistrationOptions({
      headers: account.headers,
      query: { name: "x".repeat(60) },
    });
    expect(ok.challenge).toBeTruthy();
    expect(
      await failure(
        auth.api.updatePasskey({ headers: account.headers, body: { id: "any", name: long } }),
      ),
    ).toMatchObject({ status: 400 });
  });

  it("needs a step-up to unlink a sign-in method, even right after sign-in", async () => {
    const account = await signUp("unlink");
    const [credential] = await db
      .execute<{ id: string }>(
        sql`select id from account where user_id = ${account.userId} and provider_id = 'credential'`,
      )
      .then((r) => r.rows);
    const unlink = () =>
      auth.api.unlinkAccount({ headers: account.headers, body: { accountId: credential!.id } });
    expect(await failure(unlink())).toEqual({ status: 403, code: "STEP_UP_REQUIRED" });
    await emailStepUp(account.headers, "account.unlink");
    // Past the gate, Better Auth itself refuses to remove the only sign-in method.
    expect((await failure(unlink()))?.code).not.toBe("STEP_UP_REQUIRED");
  });

  it("never hands out the TOTP secret again, even to its own session", async () => {
    const account = await signUp("uri");
    const { headers } = await enrol(account.headers);
    expect(await failure(auth.api.getTOTPURI({ body: { password }, headers }))).toMatchObject({
      status: 404,
    });
  });

  it("a session can't test TOTP, backup codes or the password over HTTP once enrolled", async () => {
    const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
    const post = (path: string, cookie: string, body: unknown) =>
      auth.handler(
        new Request(`${origin}/api/auth${path}`, {
          method: "POST",
          headers: { cookie, origin, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    // The plugin allows 3 calls per path per 10 s, and these share one client IP.
    await db.delete(rateLimit).where(sql`${rateLimit.key} like ${"%|/two-factor/%"}`);
    const account = await signUp("oracle");
    await emailStepUp(account.headers, "two_factor.enable");
    const enabled = await auth.api.enableTwoFactor({
      body: { password },
      headers: account.headers,
    });
    if (enabled.method !== "totp") throw new Error("expected a TOTP enrolment");
    const key = new URL(enabled.totpURI).searchParams.get("secret")!;

    // Finishing enrolment from the browser still works.
    const finished = await post("/two-factor/verify-totp", account.headers.get("cookie")!, {
      code: codeAt(key),
    });
    expect(finished.status).toBe(200);
    const cookie = cookieFrom(finished.headers, "session_token");

    for (const code of ["000000", codeAt(key)]) {
      expect((await post("/two-factor/verify-totp", cookie, { code })).status).toBe(404);
    }
    const backup = await post("/two-factor/verify-backup-code", cookie, {
      code: enabled.backupCodes[0],
    });
    expect(backup.status).toBe(404);
    expect((await post("/verify-password", cookie, { password })).status).toBe(404);
    expect((await post("/verify-password", cookie, { password: "wrong" })).status).toBe(404);

    // The refused request spent nothing: the backup code still passes step-up from the server.
    const who = await caller(new Headers({ cookie }));
    expect(
      await stepUp.verifyStepUp(who, {
        action: "account.delete",
        method: "backup_code",
        code: enabled.backupCodes[0]!,
      }),
    ).toEqual({ ok: true });
  });

  it("refuses factor changes from an impersonation session", async () => {
    const account = await signUp("impersonated");
    const who = await caller(account.headers);
    await db
      .update(session)
      .set({ impersonatedBy: account.userId })
      .where(eq(session.id, who.session.id));
    expect(
      await failure(auth.api.enableTwoFactor({ body: { password }, headers: account.headers })),
    ).toMatchObject({ status: 403, code: "IMPERSONATING" });
    expect(await stepUp.sendStepUpCode(who, "account.delete")).toMatchObject({ ok: false });
    expect(
      await failure(
        auth.api.getAccessToken({ body: { accountId: "any" }, headers: account.headers }),
      ),
    ).toMatchObject({ status: 403, code: "IMPERSONATING" });
  });

  describe("a sign-in waiting for its code", { timeout: 30_000 }, () => {
    const newPassword = `${password}-2`;

    /** As a browser calls it, each from its own address so the per-IP limits don't add up. */
    const post = (path: string, body: object, cookie = "") =>
      auth.handler(
        new Request(`${origin}/api/auth${path}`, {
          method: "POST",
          headers: {
            cookie,
            origin,
            "content-type": "application/json",
            "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}`,
          },
          body: JSON.stringify(body),
        }),
      );

    const verificationRows = (userId: string) =>
      db.select().from(verification).where(eq(verification.value, userId));
    const trusted = async (userId: string) =>
      (await verificationRows(userId)).filter((row) => row.identifier.startsWith("trust-device:"));
    const sessionIds = async (userId: string) =>
      (await db.select({ id: session.id }).from(session).where(eq(session.userId, userId))).map(
        (row) => row.id,
      );

    /** Enters the password in a new browser, which then waits for its code. */
    async function enterPassword(account: { email: string }, key: string, cookie = "") {
      const res = await post("/sign-in/email", { email: account.email, password }, cookie);
      expect(await res.json()).toMatchObject({ twoFactorRedirect: true });
      const challenge = cookieFrom(res.headers, "two_factor");
      return {
        submitCode: () =>
          post("/two-factor/verify-totp", { code: codeAt(key), trustDevice: true }, challenge),
      };
    }

    /**
     * Two-step sign-in on, one trusted browser, another waiting for its code, and an open link.
     * The signed-in session has just confirmed it's them.
     */
    async function setUp(name: string) {
      const account = await signUp(name);
      const { key, headers } = await enrol(account.headers);
      const trust = await (await enterPassword(account, key)).submitCode();
      expect(trust.status).toBe(200);
      const waiting = await enterPassword(account, key);
      await db.insert(verification).values({
        id: `${tag}-${name}-link`,
        identifier: `${tag}-${name}-link`,
        value: account.userId,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      await db
        .update(session)
        .set({ stepUpAt: new Date(), stepUpMethod: "totp" })
        .where(eq(session.userId, account.userId));
      expect(await trusted(account.userId)).toHaveLength(1);
      return {
        ...account,
        key,
        headers,
        cookie: headers.get("cookie")!,
        trustCookie: cookieFrom(trust.headers, "trust_device"),
        waiting,
      };
    }
    type Account = Awaited<ReturnType<typeof setUp>>;

    const changePassword = (account: Account, body: object) =>
      post("/change-password", { currentPassword: password, newPassword, ...body }, account.cookie);

    const ways: Record<string, (account: Account) => Promise<{ status: number }>> = {
      "a password reset": async ({ email }) => {
        await auth.api.requestPasswordReset({ body: { email } });
        const token = sent
          .filter((mail) => mail.to === email)
          .at(-1)!
          .text.match(/\/reset-password\/([^?\s]+)/)![1];
        return post("/reset-password", { token, newPassword });
      },
      "a change that signs out other devices": (account) =>
        changePassword(account, { revokeOtherSessions: true }),
      "signing out other devices": ({ cookie }) => post("/revoke-other-sessions", {}, cookie),
      "ending all sessions": ({ cookie }) => post("/revoke-sessions", {}, cookie),
      "turning two-step sign-in off": ({ cookie }) =>
        post("/two-factor/disable", { password }, cookie),
      "new backup codes": ({ cookie }) =>
        post("/two-factor/generate-backup-codes", { password }, cookie),
    };

    // The panel calls these in process; over HTTP they are refused.
    const byAdmin: Record<string, (userId: string, headers: Headers) => Promise<unknown>> = {
      "an admin signing them out": (userId, headers) =>
        auth.api.revokeUserSessions({ body: { userId }, headers }),
      "an admin ban": (userId, headers) => auth.api.banUser({ body: { userId }, headers }),
      "an admin setting the password": (userId, headers) =>
        auth.api.setUserPassword({ body: { userId, newPassword }, headers }),
    };
    for (const [name, act] of Object.entries(byAdmin)) {
      ways[name] = async ({ userId }) => {
        const admin = await setUp(`${name.replaceAll(" ", "-")}-by`);
        await db.update(user).set({ role: "admin" }).where(eq(user.id, admin.userId));
        await act(userId, admin.headers);
        const signedIn = await admin.waiting.submitCode();
        expect(await trusted(admin.userId)).toHaveLength(2);
        return signedIn;
      };
    }

    it.each(Object.keys(ways))("%s ends it, for that user only", async (way) => {
      const name = way.replaceAll(" ", "-");
      const account = await setUp(name);
      const bystander = await setUp(`${name}-bystander`);
      expect((await ways[way]!(account)).status).toBe(200);
      const before = await sessionIds(account.userId);

      const refused = await account.waiting.submitCode();
      expect(refused.status).toBe(401);
      expect(await refused.json()).toMatchObject({ code: "INVALID_TWO_FACTOR_COOKIE" });
      expect(cookieFrom(refused.headers, "session_token")).toBe("");
      expect(await sessionIds(account.userId)).toEqual(before);
      // The open link is all that is left, so no trust either.
      expect((await verificationRows(account.userId)).map((row) => row.id)).toEqual([
        `${tag}-${name}-link`,
      ]);

      const signedIn = await bystander.waiting.submitCode();
      expect(signedIn.status).toBe(200);
      expect(cookieFrom(signedIn.headers, "session_token")).not.toBe("");
      expect(await trusted(bystander.userId)).toHaveLength(2);
    });

    it("a change that keeps other devices signed in leaves it waiting", async () => {
      const account = await setUp("keep-waiting");
      expect((await changePassword(account, { revokeOtherSessions: false })).status).toBe(200);
      expect((await account.waiting.submitCode()).status).toBe(200);
      expect(await trusted(account.userId)).toHaveLength(2);
    });

    it("one stored under a bare hash asks for the password again", async () => {
      const account = await setUp("bare-hash");
      const waiting = (await verificationRows(account.userId)).filter((row) =>
        row.identifier.startsWith("two-step:"),
      );
      expect(waiting).toHaveLength(1);
      await db
        .update(verification)
        .set({ identifier: waiting[0]!.identifier.slice("two-step:".length) })
        .where(eq(verification.id, waiting[0]!.id));
      const refused = await account.waiting.submitCode();
      expect(refused.status).toBe(401);
      expect(await refused.json()).toMatchObject({ code: "INVALID_TWO_FACTOR_COOKIE" });
      expect((await (await enterPassword(account, account.key)).submitCode()).status).toBe(200);
    });

    it("a trusted browser is asked for a code after new backup codes", async () => {
      const account = await setUp("trust-backup-codes");
      expect((await ways["new backup codes"]!(account)).status).toBe(200);
      const again = await enterPassword(account, account.key, account.trustCookie);
      expect((await again.submitCode()).status).toBe(200);
    });

    it("a trusted browser is asked for a code after the authenticator is replaced", async () => {
      const account = await setUp("trust-replaced");
      const off = await post("/two-factor/disable", { password }, account.cookie);
      expect(off.status).toBe(200);
      const headers = new Headers({ cookie: cookieFrom(off.headers, "session_token") });
      const { key } = await enrol(headers);
      expect(key).not.toBe(account.key);
      const again = await enterPassword(account, key, account.trustCookie);
      expect((await again.submitCode()).status).toBe(200);
    });
  });

  it("an admin reset clears the authenticator, trust and sessions, with an audit row", async () => {
    const account = await signUp("reset");
    await enrol(account.headers);
    const { resetSecondFactor } = await import("@receipt-ocr/core");
    const { runtime } = await import("@/lib/runtime");
    const result = await runtime.runPromise(
      resetSecondFactor(
        { id: account.userId, email: account.email },
        {
          actor: { id: account.userId, email: "admin@example.com" },
          reason: "lost phone, ticket 1",
        },
      ),
    );
    expect(result.authenticator).toBe(true);
    expect(result.sessions).toBeGreaterThan(0);
    const [row] = await db.select().from(user).where(eq(user.id, account.userId));
    expect(row?.twoFactorEnabled).toBe(false);
    expect(await db.select().from(twoFactor).where(eq(twoFactor.userId, account.userId))).toEqual(
      [],
    );
    expect(await db.select().from(session).where(eq(session.userId, account.userId))).toEqual([]);
    const audit = await db
      .select()
      .from(adminAuditLog)
      .where(
        and(
          eq(adminAuditLog.targetId, account.userId),
          eq(adminAuditLog.action, "user.two_factor_reset"),
        ),
      );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.reason).toBe("lost phone, ticket 1");
  });
});
