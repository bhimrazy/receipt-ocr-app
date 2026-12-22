/**
 * A first email confirmation hands the account to the inbox owner, through the HTTP handler against
 * real Postgres, with confirmation required as in production. Skipped unless INTEGRATION=1.
 */
import { account, and, createDb, eq, session, sql, user } from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

const enabled = process.env.INTEGRATION === "1";
const sent: SendEmailInput[] = [];

vi.mock("@receipt-ocr/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@receipt-ocr/email")>()),
  sendEmail: async (_config: unknown, input: SendEmailInput) => {
    sent.push(input);
    return { delivered: true };
  },
}));

const tag = `int-takeover-${Date.now()}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const strangerPassword = "stranger-password-1";
const ownerPassword = "owner-password-123";
const adminAddress = `${tag}-admin@example.com`;
const adminAddressTwo = `${tag}-admin2@example.com`;
const resetAdminAddress = `${tag}-admin3@example.com`;

let ip = 0;
const nextIp = () => `10.77.${Math.floor(++ip / 250)}.${ip % 250}`;

type Jar = Record<string, string>;
const jarFrom = (res: Response, into: Jar = {}): Jar => {
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const at = pair!.indexOf("=");
    const name = pair!.slice(0, at);
    const value = pair!.slice(at + 1);
    if (value === "" || /max-age=0/i.test(line)) delete into[name];
    else into[name] = value;
  }
  return into;
};
const cookieHeader = (jar: Jar) =>
  Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");

describe.skipIf(!enabled)("first confirmation hands the account to the inbox owner", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let proof: typeof import("@/lib/signup-proof");
  let replaceUnusedUnverified: typeof import("@/lib/auth").replaceUnusedUnverified;

  beforeAll(async () => {
    // Read once when lib/env.ts loads, so they are set before the first import.
    vi.stubEnv("AUTH_REQUIRE_EMAIL_VERIFICATION", "true");
    vi.stubEnv("ADMIN_EMAILS", [adminAddress, adminAddressTwo, resetAdminAddress].join(","));
    ({ auth, replaceUnusedUnverified } = await import("@/lib/auth"));
    proof = await import("@/lib/signup-proof");
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    const rows = await db
      .select({ id: user.id })
      .from(user)
      .where(sql`${user.email} like ${`${tag}%`}`);
    for (const { id } of rows) {
      await db.execute(
        sql`delete from organization where id in (select organization_id from member where user_id = ${id})`,
      );
      await db.delete(user).where(eq(user.id, id));
    }
  });

  const post = (
    path: string,
    body: unknown,
    {
      jar = {},
      from = origin,
      site = "same-origin",
    }: { jar?: Jar; from?: string; site?: string } = {},
  ) =>
    auth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: from,
          "sec-fetch-site": site,
          "x-forwarded-for": nextIp(),
          cookie: cookieHeader(jar),
        },
        body: JSON.stringify(body),
      }),
    );

  const open = (url: string, jar: Jar = {}) =>
    auth.handler(
      new Request(url, { headers: { cookie: cookieHeader(jar), "x-forwarded-for": nextIp() } }),
    );

  const signUp = async (email: string, password: string, name = "Someone") => {
    const jar: Jar = {};
    const res = await post("/sign-up/email", { email, password, name, callbackURL: "/sign-in" });
    jarFrom(res, jar);
    return { res, jar };
  };

  /** The newest confirmation link mailed to this address. */
  const linkFor = (email: string) => {
    const mail = sent.filter((m) => m.to === email).at(-1);
    const url = mail?.text?.match(/https?:\/\/\S+\/verify-email\?\S+/)?.[0];
    if (!url) throw new Error(`no link for ${email}`);
    return url;
  };

  const tokenOf = (url: string) => new URL(url).searchParams.get("token")!;

  const signInStatus = async (email: string, password: string) =>
    (await post("/sign-in/email", { email, password })).status;

  const row = async (email: string) =>
    (
      await db
        .select({
          id: user.id,
          emailVerified: user.emailVerified,
          role: user.role,
          name: user.name,
        })
        .from(user)
        .where(eq(user.email, email))
    )[0];

  const sessionsOf = async (id: string) =>
    (await db.select({ id: session.id }).from(session).where(eq(session.userId, id))).length;

  /** What /confirm-email's action does once its checks pass. */
  const choosePassword = async (token: string, password: string, name = "owner") => {
    const claim = { password, name, tookOver: false };
    await proof.confirmClaim
      .run(claim, () => auth.api.verifyEmail({ query: { token }, headers: new Headers() }))
      .catch(() => undefined);
    return claim.tookOver;
  };

  it("in the browser that signed up, the link confirms, signs in and keeps that password", async () => {
    const email = `${tag}-same@example.com`;
    const { jar } = await signUp(email, ownerPassword);
    expect(jar[proof.SIGNUP_PROOF_COOKIE]).toBeTruthy();
    const res = await open(linkFor(email), jar);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/sign-in");
    jarFrom(res, jar);
    expect(Object.keys(jar).some((name) => name.includes("session_token"))).toBe(true);
    expect(jar[proof.SIGNUP_PROOF_COOKIE]).toBeUndefined();
    expect((await row(email))?.emailVerified).toBe(true);
    expect(await signInStatus(email, ownerPassword)).toBe(200);
  });

  it("a stranger signs up, the owner only clicks elsewhere: GET writes nothing, saving hands it over", async () => {
    const email = `${tag}-squat@example.com`;
    const stranger = await signUp(email, strangerPassword, "Stranger");
    const before = await row(email);
    const link = linkFor(email);

    // A mail scanner, or the owner in a browser without the sign-up.
    const scanned = await open(link);
    expect(scanned.status).toBe(302);
    expect(scanned.headers.get("location")).toMatch(/^\/confirm-email\?token=/);
    expect(scanned.headers.getSetCookie().join()).not.toContain("session_token");
    expect(await row(email)).toEqual(before);
    expect(await signInStatus(email, strangerPassword)).toBe(403); // right password, unconfirmed

    expect(await choosePassword(tokenOf(link), ownerPassword)).toBe(true);
    const after = await row(email);
    expect(after).toMatchObject({ id: before!.id, emailVerified: true, name: "owner" });
    expect(await sessionsOf(after!.id)).toBe(1); // only the owner's new session
    expect(await signInStatus(email, strangerPassword)).toBe(401);
    expect(await signInStatus(email, ownerPassword)).toBe(200);

    // The stranger's sign-up browser holds a proof for this address; it no longer helps.
    const late = await open(link, stranger.jar);
    expect(late.headers.get("location")).toBe("/sign-in");
    expect(await signInStatus(email, strangerPassword)).toBe(401);
  });

  it("the owner signs up second: their browser's link uses their password, not the stranger's", async () => {
    const email = `${tag}-second@example.com`;
    await signUp(email, strangerPassword, "Stranger");
    const owner = await signUp(email, ownerPassword, "Owner");
    // The repeat sign-up mailed the link again.
    const res = await open(linkFor(email), owner.jar);
    expect(res.headers.get("location")).toBe("/sign-in");
    expect((await row(email))?.name).toBe("Owner");
    expect(await signInStatus(email, ownerPassword)).toBe(200);
    expect(await signInStatus(email, strangerPassword)).toBe(401);
  });

  it("a mail scanner's GET before the owner's own click changes nothing", async () => {
    const email = `${tag}-scanner@example.com`;
    const owner = await signUp(email, ownerPassword);
    const link = linkFor(email);
    await open(link);
    expect((await row(email))?.emailVerified).toBe(false);
    const res = await open(link, owner.jar);
    expect(res.headers.get("location")).toBe("/sign-in");
    expect(await signInStatus(email, ownerPassword)).toBe(200);
  });

  it("a proof for another address, a tampered one and an expired one count as none", async () => {
    const email = `${tag}-proofs@example.com`;
    await signUp(email, ownerPassword);
    const link = linkFor(email);
    const other = await signUp(`${tag}-proofs-other@example.com`, ownerPassword);
    const { secretConfig } = await auth.$context;
    const hash = (await import("@/lib/password")).hashPassword;
    const expired = await proof.sealSignUpProof(
      secretConfig,
      { email, name: "Late", passwordHash: await hash(ownerPassword) },
      Date.now() - (proof.SIGNUP_PROOF_SECONDS + 60) * 1000,
    );
    const real = await proof.sealSignUpProof(secretConfig, {
      email,
      name: "Real",
      passwordHash: await hash(ownerPassword),
    });
    const tampered = `${real.slice(0, -2)}${real.endsWith("00") ? "11" : "00"}`;
    for (const value of [other.jar[proof.SIGNUP_PROOF_COOKIE]!, expired, tampered]) {
      const res = await open(link, { [proof.SIGNUP_PROOF_COOKIE]: value });
      expect(res.headers.get("location")).toMatch(/^\/confirm-email\?/);
      expect((await row(email))?.emailVerified).toBe(false);
    }
  });

  it("refuses a cross-site sign-up and sign-in, so a hostile page can't plant a proof", async () => {
    const email = `${tag}-csrf@example.com`;
    const crossSite = { from: "https://evil.example", site: "cross-site" };
    // Better Auth skips its origin check under test by default; production runs it.
    const context = await auth.$context;
    const skipped = context.skipOriginCheck;
    context.skipOriginCheck = false;
    onTestFinished(() => {
      context.skipOriginCheck = skipped;
    });
    const up = await post(
      "/sign-up/email",
      { email, password: strangerPassword, name: "X", callbackURL: "/sign-in" },
      crossSite,
    );
    expect(up.status).toBe(403);
    expect(up.headers.getSetCookie().join()).not.toContain(proof.SIGNUP_PROOF_COOKIE);
    expect(await row(email)).toBeUndefined();

    await signUp(email, strangerPassword);
    const inn = await post("/sign-in/email", { email, password: strangerPassword }, crossSite);
    expect(inn.status).toBe(403);
    expect(inn.headers.getSetCookie().join()).not.toContain(proof.SIGNUP_PROOF_COOKIE);
  });

  it("the right password on an unconfirmed account also proves the browser", async () => {
    const email = `${tag}-signin@example.com`;
    await signUp(email, ownerPassword);
    const jar: Jar = {};
    const res = await post("/sign-in/email", {
      email,
      password: ownerPassword,
      callbackURL: "/sign-in",
    });
    expect(res.status).toBe(403);
    jarFrom(res, jar);
    expect(jar[proof.SIGNUP_PROOF_COOKIE]).toBeTruthy();
    const wrong = await post("/sign-in/email", { email, password: "not-the-password" });
    expect(wrong.headers.getSetCookie().join()).not.toContain(proof.SIGNUP_PROOF_COOKIE);
    const confirmed = await open(linkFor(email), jar);
    expect(confirmed.headers.get("location")).toBe("/sign-in");
    expect(await signInStatus(email, ownerPassword)).toBe(200);
  });

  it("answers a repeat sign-up like a new one: same status, body shape and headers", async () => {
    const email = `${tag}-same-answer@example.com`;
    const first = await signUp(email, ownerPassword, "A");
    const again = await signUp(email, ownerPassword, "A");
    expect(again.res.status).toBe(first.res.status);
    const shape = async (res: Response) => {
      const body = (await res.clone().json()) as { token: unknown; user: Record<string, unknown> };
      return { token: body.token, keys: Object.keys(body.user).sort() };
    };
    expect(await shape(again.res)).toEqual(await shape(first.res));
    const names = (res: Response) => [...res.headers.keys()].sort();
    expect(names(again.res)).toEqual(names(first.res));
    const cookieNames = (res: Response) =>
      res.headers
        .getSetCookie()
        .map((c) => c.split("=")[0])
        .sort();
    expect(cookieNames(again.res)).toEqual(cookieNames(first.res));
  });

  it("emails a confirmed address that it already has an account, and changes nothing", async () => {
    const email = `${tag}-exists@example.com`;
    const owner = await signUp(email, ownerPassword);
    await open(linkFor(email), owner.jar);
    sent.length = 0;
    await signUp(email, strangerPassword);
    expect(sent.filter((m) => m.to === email).map((m) => m.subject)).toEqual([
      "You already have a ReceiptOCR account",
    ]);
    expect(await signInStatus(email, ownerPassword)).toBe(200);
    expect(await signInStatus(email, strangerPassword)).toBe(401);
  });

  it("a used link changes nothing, and only one of two saves at once wins", async () => {
    const email = `${tag}-race@example.com`;
    await signUp(email, strangerPassword);
    const token = tokenOf(linkFor(email));
    const results = await Promise.all([
      choosePassword(token, "first-password-1"),
      choosePassword(token, "second-password-2"),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const winner = results[0] ? "first-password-1" : "second-password-2";
    expect(await choosePassword(token, "third-password-3")).toBe(false);
    expect(await signInStatus(email, winner)).toBe(200);
    expect(await signInStatus(email, "third-password-3")).toBe(401);
  });

  it("a password reset confirms an unconfirmed account, granting admin only to a listed address", async () => {
    for (const [email, role] of [
      [`${tag}-reset@example.com`, "user"],
      [resetAdminAddress, "admin"],
    ] as const) {
      await signUp(email, strangerPassword);
      await post("/request-password-reset", { email, redirectTo: "/reset-password" });
      const mail = sent.filter((m) => m.to === email && /reset/i.test(m.subject)).at(-1);
      const token = mail?.text?.match(/reset-password\/([^?\s]+)/)?.[1];
      expect(token).toBeTruthy();
      expect((await post("/reset-password", { newPassword: ownerPassword, token })).status).toBe(
        200,
      );
      expect(await row(email)).toMatchObject({ emailVerified: true, role });
      expect(await signInStatus(email, strangerPassword)).toBe(401);
      expect(await signInStatus(email, ownerPassword)).toBe(200);
    }
  });

  it("a direct sign-up with a listed admin address: only the owner's completed page gets admin", async () => {
    await signUp(adminAddress, strangerPassword, "Stranger");
    const link = linkFor(adminAddress);
    await open(link);
    expect(await row(adminAddress)).toMatchObject({ emailVerified: false, role: "user" });
    expect(await choosePassword(tokenOf(link), ownerPassword)).toBe(true);
    const after = await row(adminAddress);
    expect(after).toMatchObject({ emailVerified: true, role: "admin" });
    expect(await sessionsOf(after!.id)).toBe(1);
    expect(await signInStatus(adminAddress, strangerPassword)).toBe(401);
  });

  it("an unconfirmed account with a live session moved to a listed admin address keeps nothing", async () => {
    // A provider sign-in from before unconfirmed provider addresses were refused: password,
    // GitHub link and a session on a row whose address was never confirmed.
    await signUp(`${tag}-moved@example.com`, strangerPassword);
    const { id } = (await row(`${tag}-moved@example.com`))!;
    const ctx = await auth.$context;
    await ctx.internalAdapter.createSession(id);
    await db.insert(account).values({
      id: `${tag}-gh`,
      accountId: `${tag}-gh`,
      providerId: "github",
      userId: id,
    });
    // The new-address link of an email change moves the row but leaves it unconfirmed.
    const { createEmailVerificationToken } = await import("better-auth/api");
    const changeToken = await createEmailVerificationToken(
      ctx.secret,
      `${tag}-moved@example.com`,
      adminAddressTwo,
      3600,
      { requestType: "change-email-verification", userId: id },
    );
    await open(`${origin}/api/auth/verify-email?token=${changeToken}`);
    expect(await row(adminAddressTwo)).toMatchObject({ id, emailVerified: false, role: "user" });

    // The ordinary link, which anyone can have sent to the address.
    await post("/send-verification-email", { email: adminAddressTwo, callbackURL: "/sign-in" });
    const link = linkFor(adminAddressTwo);
    const scanned = await open(link);
    expect(scanned.headers.get("location")).toMatch(/^\/confirm-email\?/);
    expect(await row(adminAddressTwo)).toMatchObject({ emailVerified: false, role: "user" });
    expect(await sessionsOf(id)).toBe(1);

    expect(await choosePassword(tokenOf(link), ownerPassword)).toBe(true);
    expect(await row(adminAddressTwo)).toMatchObject({ id, emailVerified: true, role: "admin" });
    const accounts = await db
      .select({ providerId: account.providerId })
      .from(account)
      .where(eq(account.userId, id));
    expect(accounts).toEqual([{ providerId: "credential" }]);
    const sessions = await db.select().from(session).where(eq(session.userId, id));
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.authMethod).toBe("email_link");
    expect(await signInStatus(adminAddressTwo, strangerPassword)).toBe(401);
  });

  it("a provider-confirmed Google sign-in replaces an unused unconfirmed account, not a used one", async () => {
    const { handleOAuthUserInfo } = await import("better-auth/oauth2");
    const ctx = { context: await auth.$context } as never;
    const oauth = (email: string, accountId: string) =>
      handleOAuthUserInfo(ctx, {
        userInfo: { id: accountId, email, name: "Owner", emailVerified: true },
        account: { providerId: "google", accountId },
        callbackURL: "/app",
      });

    const fresh = `${tag}-google@example.com`;
    await signUp(fresh, strangerPassword);
    const squatted = await row(fresh);
    await replaceUnusedUnverified(fresh);
    const result = await oauth(fresh, `${tag}-g1`);
    expect(result.error).toBeNull();
    const now = await row(fresh);
    expect(now?.id).not.toBe(squatted!.id);
    expect(now?.emailVerified).toBe(true);
    expect(
      await db
        .select()
        .from(account)
        .where(and(eq(account.userId, now!.id), eq(account.providerId, "credential"))),
    ).toHaveLength(0);

    // A row with a session has been used: it stays, and the sign-in is refused.
    const used = `${tag}-google-used@example.com`;
    await signUp(used, strangerPassword);
    const usedRow = await row(used);
    await (await auth.$context).internalAdapter.createSession(usedRow!.id);
    await replaceUnusedUnverified(used);
    expect((await row(used))?.id).toBe(usedRow!.id);
    expect((await oauth(used, `${tag}-g2`)).error).toBe("account not linked");
  });
});
