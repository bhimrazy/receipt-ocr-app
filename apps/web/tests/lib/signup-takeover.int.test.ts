/**
 * A first email confirmation hands the account to the inbox owner, through the HTTP handler against
 * real Postgres, with confirmation required as in production. Skipped unless INTEGRATION=1.
 */
import { account, createDb, eq, rateLimit, session, sql, user } from "@receipt-ocr/db";
import type { SendEmailInput } from "@receipt-ocr/email";
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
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

const tag = `int-takeover-${Date.now()}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const strangerPassword = "stranger-password-1";
const ownerPassword = "owner-password-123";
const adminAddress = `${tag}-admin@example.com`;
const adminAddressTwo = `${tag}-admin2@example.com`;
const resetAdminAddress = `${tag}-admin3@example.com`;
const stoppedAdminAddress = `${tag}-admin4@example.com`;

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

const hasSession = (jar: Jar) => Object.keys(jar).some((name) => name.includes("session_token"));

describe.skipIf(!enabled)("first confirmation hands the account to the inbox owner", () => {
  const db = createDb(process.env.DATABASE_URL ?? "");
  let auth: typeof import("@/lib/auth").auth;
  let proof: typeof import("@/lib/signup-proof");

  beforeAll(async () => {
    // Read once when lib/env.ts loads, so they are set before the first import.
    vi.stubEnv("AUTH_REQUIRE_EMAIL_VERIFICATION", "true");
    vi.stubEnv(
      "ADMIN_EMAILS",
      [adminAddress, adminAddressTwo, resetAdminAddress, stoppedAdminAddress].join(","),
    );
    vi.stubEnv("GOOGLE_CLIENT_ID", "test-client");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-secret");
    await cheapPasswords();
    ({ auth } = await import("@/lib/auth"));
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
      headers = {},
    }: { jar?: Jar | null; from?: string; site?: string; headers?: Record<string, string> } = {},
  ) =>
    auth.handler(
      new Request(`${origin}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: from,
          "sec-fetch-site": site,
          "x-forwarded-for": nextIp(),
          ...(jar ? { cookie: cookieHeader(jar) } : {}),
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );

  const open = (url: string, jar: Jar = {}) =>
    auth.handler(
      new Request(url, { headers: { cookie: cookieHeader(jar), "x-forwarded-for": nextIp() } }),
    );

  const signUp = async (
    email: string,
    password: string,
    name = "Someone",
    callbackURL = "/sign-in",
  ) => {
    const jar: Jar = {};
    const res = await post("/sign-up/email", { email, password, name, callbackURL });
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

  const providersOf = async (id: string) =>
    (
      await db
        .select({ providerId: account.providerId })
        .from(account)
        .where(eq(account.userId, id))
    )
      .map((a) => a.providerId)
      .sort();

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
    expect(hasSession(jar)).toBe(true);
    expect(jar[proof.SIGNUP_PROOF_COOKIE]).toBeUndefined();
    expect((await row(email))?.emailVerified).toBe(true);
    expect(await signInStatus(email, ownerPassword)).toBe(200);
  });

  it("an expired or damaged link keeps the sign-up: the next link needs no password here", async () => {
    const { createEmailVerificationToken } = await import("better-auth/api");
    const { secret } = await auth.$context;
    const callbackURL = "/sign-in?link=1";
    const back = encodeURIComponent(callbackURL);
    for (const [name, error] of [
      ["expired", "TOKEN_EXPIRED"],
      ["damaged", "INVALID_TOKEN"],
    ] as const) {
      const email = `${tag}-${name}@example.com`;
      const { jar } = await signUp(email, ownerPassword, "Someone", callbackURL);
      const { id } = (await row(email))!;
      const token =
        name === "expired"
          ? await createEmailVerificationToken(secret, email, undefined, -60, { userId: id })
          : tokenOf(linkFor(email)).slice(0, -6);
      const failed = await open(
        `${origin}/api/auth/verify-email?token=${token}&callbackURL=${back}`,
        jar,
      );
      expect(failed.headers.get("location")).toContain(`error=${error}`);
      jarFrom(failed, jar);
      expect(jar[proof.SIGNUP_PROOF_COOKIE], name).toBeTruthy();
      expect((await row(email))?.emailVerified).toBe(false);

      sent.length = 0;
      expect((await post("/send-verification-email", { email, callbackURL }, { jar })).status).toBe(
        200,
      );
      const link = linkFor(email);
      const res = await open(link, jar);
      expect(res.headers.get("location")).toBe(callbackURL);
      jarFrom(res, jar);
      expect(hasSession(jar)).toBe(true);
      expect(jar[proof.SIGNUP_PROOF_COOKIE]).toBeUndefined();
      expect(await signInStatus(email, ownerPassword)).toBe(200);

      // Opened once more without a session, it leads to /sign-in, which `link` lets explain it.
      const used = await open(link);
      expect(used.headers.get("location")).toBe(callbackURL);
      expect(hasSession(jarFrom(used))).toBe(false);
    }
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

  it("opens only a page of ours after a confirmation, whatever the request or the link asked for", async () => {
    const invitation = "/accept-invitation/aB3dE6gH9jK2mN5pQ8sT1vW4xY7zA0cD";
    const other = "/api/auth/sign-out";
    for (const [name, asked, carried, page] of [
      ["page", other, "/app", "/app"],
      [
        "signin",
        `/sign-in?link=1&redirect=${encodeURIComponent(other)}`,
        "/sign-in?link=1",
        "/app",
      ],
      [
        "invited",
        `/sign-in?link=1&redirect=${encodeURIComponent(invitation)}`,
        `/sign-in?link=1&redirect=${encodeURIComponent(invitation)}`,
        invitation,
      ],
    ] as const) {
      const email = `${tag}-return-${name}@example.com`;
      const { jar } = await signUp(email, ownerPassword, "Owner", asked);
      const callbackOf = (url: string) => new URL(url, origin).searchParams.get("callbackURL");
      expect(callbackOf(linkFor(email)), "sign-up email").toBe(carried);
      sent.length = 0;
      await post("/send-verification-email", { email, callbackURL: asked });
      expect(callbackOf(linkFor(email)), "resent email").toBe(carried);
      sent.length = 0;
      await post("/sign-in/email", { email, password: ownerPassword, callbackURL: asked });
      expect(callbackOf(linkFor(email)), "sign-in email").toBe(carried);

      // A link whose return page was changed after it was mailed.
      const link = new URL(linkFor(email));
      link.searchParams.set("callbackURL", asked);
      const elsewhere = await open(link.toString());
      expect(callbackOf(elsewhere.headers.get("location")!), "/confirm-email").toBe(carried);
      const { signInAfterVerification } = await import("@/lib/auth-verify-email");
      expect(new URL(signInAfterVerification(asked), origin).searchParams.get("redirect")).toBe(
        page,
      );
      const here = await open(link.toString(), jar);
      expect(here.headers.get("location"), "same browser").toBe(carried);
      expect(hasSession(jarFrom(here))).toBe(true);
    }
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
    // What a form on another site sends: a navigation, without this site's SameSite cookies.
    const noCookies = { ...crossSite, jar: null, headers: { "sec-fetch-mode": "navigate" } };
    // Better Auth skips its origin check under test by default; production runs it.
    const context = await auth.$context;
    const skipped = context.skipOriginCheck;
    context.skipOriginCheck = false;
    onTestFinished(() => {
      context.skipOriginCheck = skipped;
    });
    const body = { email, password: strangerPassword, name: "X", callbackURL: "/sign-in" };
    for (const request of [crossSite, noCookies]) {
      const up = await post("/sign-up/email", body, request);
      expect(up.status).toBe(403);
      expect(up.headers.getSetCookie().join()).not.toContain(proof.SIGNUP_PROOF_COOKIE);
      expect(await row(email)).toBeUndefined();
    }

    await signUp(email, strangerPassword);
    for (const request of [crossSite, noCookies]) {
      const inn = await post("/sign-in/email", { email, password: strangerPassword }, request);
      expect(inn.status).toBe(403);
      expect(inn.headers.getSetCookie().join()).not.toContain(proof.SIGNUP_PROOF_COOKIE);
    }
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

  it("counts unconfirmed sign-ups in one browser, and a repeat for the same address once", async () => {
    const { setProductEventSender } = await import("@/lib/telemetry/analytics");
    const counts: unknown[] = [];
    setProductEventSender((event) => counts.push(event.props?.device_accounts));
    onTestFinished(() => setProductEventSender(undefined));
    const jar: Jar = {};
    const signUpHere = async (name: string) => {
      const email = `${tag}-counts-${name}@example.com`;
      const body = { email, password: ownerPassword, name, callbackURL: "/sign-in" };
      const res = await post("/sign-up/email", body, { jar });
      expect(res.status).toBe(200);
      jarFrom(res, jar);
      expect(hasSession(jar)).toBe(false);
      return email;
    };
    await signUpHere("a");
    await signUpHere("a");
    const second = await signUpHere("b");
    jarFrom(await open(linkFor(second), jar), jar);
    expect(hasSession(jar)).toBe(true);
    delete jar[Object.keys(jar).find((name) => name.includes("session_token"))!];
    await signUpHere("c");
    expect(counts).toEqual([1, 2, 3]);
  });

  it("answers a repeat sign-up like a new one: same status, headers and body values", async () => {
    // The account counts cookie is set only while product events are on.
    const { setProductEventSender } = await import("@/lib/telemetry/analytics");
    setProductEventSender(() => {});
    onTestFinished(() => setProductEventSender(undefined));
    const confirmed = `${tag}-same-confirmed@example.com`;
    const owner = await signUp(confirmed, ownerPassword);
    await open(linkFor(confirmed), owner.jar);
    expect((await row(confirmed))?.emailVerified).toBe(true);
    const waiting = `${tag}-same-waiting@example.com`;
    await signUp(waiting, ownerPassword);

    /** The whole answer as text, so field order counts, without what differs between any two. */
    const answer = async (email: string, input: object) => {
      const res = await post("/sign-up/email", {
        email,
        password: ownerPassword,
        callbackURL: "/sign-in",
        ...input,
      });
      const body = (await res.json()) as { user: Record<string, unknown> };
      const { id, createdAt, updatedAt, name } = body.user;
      expect(id).toMatch(/^[A-Za-z0-9]{32}$/);
      for (const at of [createdAt, updatedAt]) {
        expect(new Date(at as string).toISOString()).toBe(at);
      }
      expect(body.user.email).toBe(email);
      const same = {
        id: "",
        email: "",
        createdAt: "",
        updatedAt: "",
        // An empty name falls back to the start of the address.
        name: name === email.split("@")[0] ? "from the address" : name,
      };
      const device = jarFrom(res)["__Host-device-accounts"];
      return {
        status: res.status,
        deviceCookieLength: device?.length,
        body: JSON.stringify({ ...body, user: { ...body.user, ...same } }),
        headers: [...res.headers.keys()].sort(),
        cookies: res.headers.getSetCookie().map((c) => c.replace(/=[^;]*/, "")),
      };
    };
    const inputs = [
      { name: "Alice" },
      { name: "Alice " },
      { name: `  ${"long name ".repeat(40)}` },
      { name: "" },
      { name: "Al\ud800ice" },
      { name: "Alice", image: "https://images.example.com/a.png" },
      { name: "Alice", image: "a\u0000b" },
      { name: "Alice", callbackURL: "/sign-in?redirect=\ud800" },
    ];
    for (const [i, input] of inputs.entries()) {
      const label = JSON.stringify(input).slice(0, 60);
      const fresh = await answer(`${tag}-same-new-${i}@example.com`, input);
      expect(fresh.status, label).toBe(200);
      expect(fresh.deviceCookieLength, label).toBeGreaterThan(0);
      for (const email of [waiting, confirmed]) {
        expect(await answer(email, input), label).toEqual(fresh);
      }
    }
  });

  it("emails a confirmed address that it already has an account, and changes nothing", async () => {
    const email = `${tag}-exists@example.com`;
    const owner = await signUp(email, ownerPassword);
    await open(linkFor(email), owner.jar);
    sent.length = 0;
    await signUp(email, strangerPassword, "X", "/sign-in?link=1&redirect=%2Fapp%2Fsettings");
    const mails = sent.filter((m) => m.to === email);
    expect(mails.map((m) => m.subject)).toEqual(["You already have a ReceiptOCR account"]);
    // Whoever filled in the form chose that return page, so the email doesn't carry it.
    expect(mails[0]!.text).toContain(`${origin}/sign-in`);
    expect(mails[0]!.text).not.toMatch(/\/sign-in\?/);
    expect(await signInStatus(email, ownerPassword)).toBe(200);
    expect(await signInStatus(email, strangerPassword)).toBe(401);
  });

  it("a repeat sign-up counts its confirmation link for the client that asked", async () => {
    const email = `${tag}-repeat@example.com`;
    const links = async (from: string, times: number) => {
      const before = sent.filter((m) => m.to === email).length;
      for (let i = 0; i < times; i++) {
        // Better Auth's own per-minute sign-up limit for the IP would answer first.
        await db.delete(rateLimit).where(eq(rateLimit.key, `${from}|/sign-up/email`));
        const res = await post(
          "/sign-up/email",
          { email, password: strangerPassword, name: "X" },
          { headers: { "x-forwarded-for": from } },
        );
        expect(res.status).toBe(200);
      }
      return sent.filter((m) => m.to === email).length - before;
    };
    expect(await links(nextIp(), 5)).toBe(3);
    expect(await links(nextIp(), 1)).toBe(1);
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
      const { id } = (await row(email))!;
      const customer = email.replace("@", "-customer@");
      await signUp(customer, ownerPassword);
      const other = (await row(customer))!;
      // A session this account started as someone else.
      await db.insert(session).values({
        id: `${id}-as`,
        token: `${id}-as`,
        userId: other.id,
        impersonatedBy: id,
        expiresAt: new Date(Date.now() + 3_600_000),
        updatedAt: new Date(),
      });
      await post("/request-password-reset", { email, redirectTo: "/reset-password" });
      const mail = sent.filter((m) => m.to === email && /reset/i.test(m.subject)).at(-1);
      const token = mail?.text?.match(/reset-password\/([^?\s]+)/)?.[1];
      expect(token).toBeTruthy();
      expect((await post("/reset-password", { newPassword: ownerPassword, token })).status).toBe(
        200,
      );
      expect(await row(email)).toMatchObject({ emailVerified: true, role });
      expect(await sessionsOf(other.id)).toBe(0);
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

  it("grants a listed address admin with the confirmation, even if nothing after it runs", async () => {
    const { internalAdapter } = await auth.$context;
    for (const [email, role] of [
      [stoppedAdminAddress, "admin"],
      [`${tag}-stopped@example.com`, "user"],
    ] as const) {
      const { jar } = await signUp(email, ownerPassword);
      // Better Auth's next step after the takeover commits.
      const stopped = vi
        .spyOn(internalAdapter, "updateUserByEmail")
        .mockRejectedValueOnce(new Error("stopped"));
      onTestFinished(() => stopped.mockRestore());
      await open(linkFor(email), jar).catch(() => undefined);
      expect(stopped).toHaveBeenCalledOnce();
      stopped.mockRestore();
      expect(await row(email)).toMatchObject({ emailVerified: true, role });
      expect(await signInStatus(email, ownerPassword)).toBe(200);
    }
  });

  it("an unconfirmed account keeps its address, and a reset confirms only that one", async () => {
    const email = `${tag}-stays@example.com`;
    await signUp(email, strangerPassword);
    const { id } = (await row(email))!;
    // A session from before confirmation was required.
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, id));
    const jar = jarFrom(await post("/sign-in/email", { email, password: strangerPassword }));
    await db.update(user).set({ emailVerified: false }).where(eq(user.id, id));
    await db
      .update(session)
      .set({ stepUpAt: new Date(), stepUpMethod: "email" })
      .where(eq(session.userId, id));
    await post("/request-password-reset", { email, redirectTo: "/reset-password" });
    const reset = sent.filter((m) => m.to === email && /reset/i.test(m.subject)).at(-1);
    const token = reset?.text?.match(/reset-password\/([^?\s]+)/)?.[1];
    expect(token).toBeTruthy();

    sent.length = 0;
    const change = await post("/change-email", { newEmail: adminAddressTwo }, { jar });
    expect(change.status).toBe(403);
    expect(await change.json()).toMatchObject({ code: "CONFIRM_EMAIL_FIRST" });
    expect(sent).toHaveLength(0);

    // A new-address link that was sent earlier.
    const { createEmailVerificationToken } = await import("better-auth/api");
    const link = await createEmailVerificationToken(
      (await auth.$context).secret,
      email,
      adminAddressTwo,
      3600,
      { requestType: "change-email-verification", userId: id },
    );
    const moved = await open(`${origin}/api/auth/verify-email?token=${link}`, jar);
    expect(moved.headers.get("location")).toBe("/change-email");
    const { inspectEmailChange } = await import("@/lib/change-email");
    expect(await inspectEmailChange(link, { id, email })).toEqual({ state: "broken" });
    expect(await row(adminAddressTwo)).toBeUndefined();

    expect((await post("/reset-password", { newPassword: ownerPassword, token })).status).toBe(200);
    expect(await row(email)).toMatchObject({ id, emailVerified: true, role: "user" });
    expect(await row(adminAddressTwo)).toBeUndefined();
  });

  it("confirming a listed admin address removes every earlier way into the account", async () => {
    // A row from before confirmation was required: password, GitHub link and a live session.
    await signUp(adminAddressTwo, strangerPassword);
    const { id } = (await row(adminAddressTwo))!;
    await (await auth.$context).internalAdapter.createSession(id);
    await db
      .insert(account)
      .values({ id: `${tag}-gh`, accountId: `${tag}-gh`, providerId: "github", userId: id });

    const link = linkFor(adminAddressTwo);
    const scanned = await open(link);
    expect(scanned.headers.get("location")).toMatch(/^\/confirm-email\?/);
    expect(await row(adminAddressTwo)).toMatchObject({ emailVerified: false, role: "user" });
    expect(await sessionsOf(id)).toBe(1);

    expect(await choosePassword(tokenOf(link), ownerPassword)).toBe(true);
    expect(await row(adminAddressTwo)).toMatchObject({ id, emailVerified: true, role: "admin" });
    expect(await providersOf(id)).toEqual(["credential"]);
    const sessions = await db.select().from(session).where(eq(session.userId, id));
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.authMethod).toBe("email_link");
    expect(await signInStatus(adminAddressTwo, strangerPassword)).toBe(401);
  });

  describe("Google", () => {
    interface Profile {
      sub: string;
      email: string;
      email_verified: boolean;
    }

    /** Google's answer to the code exchange. Only that request is replaced: the callback is real. */
    beforeAll(async () => {
      const { socialProviders } = await auth.$context;
      const google = socialProviders.find((provider) => provider.id === "google")!;
      google.validateAuthorizationCode = async ({ code }: { code: string }) => ({
        idToken: `h.${code}.s`,
      });
    });

    /** Runs a sign-in, or a connect from Settings, up to where the callback sends the browser. */
    async function google(profile: Profile, connectAs?: Jar, callbackURL = "/app") {
      const jar = { ...connectAs };
      const started = await post(
        connectAs ? "/link-social" : "/sign-in/social",
        {
          provider: "google",
          callbackURL,
          errorCallbackURL: "/sign-in",
          disableRedirect: true,
        },
        { jar },
      );
      expect(started.status).toBe(200);
      jarFrom(started, jar);
      const { url } = (await started.json()) as { url: string };
      const code = Buffer.from(JSON.stringify({ name: "Owner", ...profile })).toString("base64url");
      const state = encodeURIComponent(new URL(url).searchParams.get("state")!);
      const res = await open(`${origin}/api/auth/callback/google?code=${code}&state=${state}`, jar);
      const to = new URL(res.headers.get("location")!, origin);
      return {
        path: to.pathname,
        error: to.searchParams.get("error"),
        session: hasSession(jarFrom(res)),
      };
    }
    const signedIn = { path: "/app", error: null, session: true };
    const refused = (error: string) => ({ path: "/sign-in", error, session: false });

    it("creates nothing for an address Google hasn't confirmed, and leaves an unused account alone", async () => {
      const fresh = `${tag}-g-fresh@example.com`;
      const waiting = `${tag}-g-waiting@example.com`;
      await signUp(waiting, ownerPassword);
      const before = await row(waiting);
      sent.length = 0;
      for (const email of [fresh, waiting]) {
        expect(await google({ sub: `${email}-sub`, email, email_verified: false })).toEqual(
          refused("email_not_verified"),
        );
      }
      expect(await row(fresh)).toBeUndefined();
      expect(await row(waiting)).toEqual(before);
      expect(sent).toHaveLength(0);
    });

    it("signs in a confirmed user it is connected to, whatever Google says about the address", async () => {
      const email = `${tag}-g-linked@example.com`;
      const { jar } = await signUp(email, ownerPassword);
      await open(linkFor(email), jar);
      const owner = (await row(email))!;
      const sub = `${tag}-g-linked`;
      await db
        .insert(account)
        .values({ id: sub, accountId: sub, providerId: "google", userId: owner.id });
      // The Google address changed to one with an unused account here.
      const other = `${tag}-g-other@example.com`;
      await signUp(other, strangerPassword);
      const untouched = await row(other);
      for (const profile of [
        { sub, email, email_verified: false },
        { sub, email: other, email_verified: true },
      ]) {
        expect(await google(profile)).toEqual(signedIn);
      }
      expect(await row(email)).toEqual(owner);
      expect(await providersOf(owner.id)).toEqual(["credential", "google"]);
      expect(await row(other)).toEqual(untouched);
    });

    it("creates and replaces nothing on the way to /change-email, and signs in who it is connected to", async () => {
      const fresh = `${tag}-g-change@example.com`;
      const waiting = `${tag}-g-change-waiting@example.com`;
      await signUp(waiting, ownerPassword);
      const before = await row(waiting);
      const back = (profile: Profile) => google(profile, undefined, "/change-email");
      for (const email of [fresh, waiting]) {
        expect(await back({ sub: `${email}-sub`, email, email_verified: true })).toEqual(
          refused("provider_account_unknown"),
        );
      }
      expect(await row(fresh)).toBeUndefined();
      expect(await row(waiting)).toEqual(before);

      // Any other return page still signs up.
      const profile = { sub: `${tag}-g-change`, email: fresh, email_verified: true };
      expect(await google(profile)).toEqual(signedIn);
      expect(await back(profile)).toEqual({ ...signedIn, path: "/change-email" });
    });

    it("replaces an unused unconfirmed account, not one with a session", async () => {
      const email = `${tag}-g-replace@example.com`;
      await signUp(email, strangerPassword);
      const before = (await row(email))!;
      expect(await google({ sub: `${tag}-g1`, email, email_verified: true })).toEqual(signedIn);
      const now = (await row(email))!;
      expect(now.id).not.toBe(before.id);
      expect(now.emailVerified).toBe(true);
      expect(await providersOf(now.id)).toEqual(["google"]);

      const used = `${tag}-g-used@example.com`;
      await signUp(used, strangerPassword);
      const usedRow = (await row(used))!;
      await (await auth.$context).internalAdapter.createSession(usedRow.id);
      expect(await google({ sub: `${tag}-g2`, email: used, email_verified: true })).toEqual(
        refused("account_not_linked"),
      );
      expect(await row(used)).toEqual(usedRow);
    });

    it("connecting from Settings needs the account's own confirmed address and never replaces another", async () => {
      const email = `${tag}-g-settings@example.com`;
      const { jar } = await signUp(email, ownerPassword);
      jarFrom(await open(linkFor(email), jar), jar);
      const { id } = (await row(email))!;
      await db
        .update(session)
        .set({ stepUpAt: new Date(), stepUpMethod: "email" })
        .where(eq(session.userId, id));
      const other = `${tag}-g-settings-other@example.com`;
      await signUp(other, ownerPassword);
      const untouched = await row(other);
      const result = await google({ sub: `${tag}-g3`, email: other, email_verified: true }, jar);
      expect(result.error).toBeTruthy();
      expect(await row(other)).toEqual(untouched);

      // Its own address, but Google hasn't confirmed it.
      const unconfirmed = { sub: `${tag}-g3`, email, email_verified: false };
      expect((await google(unconfirmed, jar)).error).toBe("unable_to_link_account");
      expect(await providersOf(id)).toEqual(["credential"]);

      const own = await google({ sub: `${tag}-g3`, email, email_verified: true }, jar);
      expect(own).toMatchObject({ path: "/app", error: null });
      expect(await providersOf(id)).toEqual(["credential", "google"]);
    });
  });
});
